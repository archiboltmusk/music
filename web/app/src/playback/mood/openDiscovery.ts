import type { Track } from '@/data/music/types';
import { artistLine, isSameRecording, type Candidate } from '@/playback/queue/builder';
import { useScrobbling } from '@/playback/scrobbling';

const DISCOVERY_CACHE_TTL_MS = 15 * 60_000;
const NETWORK_TIMEOUT_MS = 2500;
const LASTFM_ENDPOINT = 'https://ws.audioscrobbler.com/2.0/';
const MUSICBRAINZ_ENDPOINT = 'https://musicbrainz.org/ws/2';

interface CachedDiscovery {
  candidates: Candidate[];
  expiresAt: number;
}

const discoveryCache = new Map<string, CachedDiscovery>();

interface SimilarPair {
  title: string;
  artist: string;
}

async function fetchJsonWithTimeout<T>(url: string, headers?: Record<string, string>): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLastfmSimilar(title: string, artist: string, apiKey: string, limit: number): Promise<SimilarPair[]> {
  const trackUrl =
    `${LASTFM_ENDPOINT}?method=track.getSimilar&artist=${encodeURIComponent(artist)}` +
    `&track=${encodeURIComponent(title)}&limit=${limit * 2}&autocorrect=1&api_key=${encodeURIComponent(apiKey)}&format=json`;
  const trackData = await fetchJsonWithTimeout<{
    similartracks?: { track?: Array<{ name?: string; artist?: { name?: string } }> };
  }>(trackUrl);

  const pairs: SimilarPair[] = [];
  for (const item of trackData?.similartracks?.track ?? []) {
    if (item.name && item.artist?.name) pairs.push({ title: item.name, artist: item.artist.name });
  }
  if (pairs.length >= limit) return pairs.slice(0, limit);

  const artistUrl =
    `${LASTFM_ENDPOINT}?method=artist.getSimilar&artist=${encodeURIComponent(artist)}` +
    `&limit=4&autocorrect=1&api_key=${encodeURIComponent(apiKey)}&format=json`;
  const artistData = await fetchJsonWithTimeout<{
    similarartists?: { artist?: Array<{ name?: string }> };
  }>(artistUrl);

  const similarArtists = (artistData?.similarartists?.artist ?? [])
    .map((a) => a.name)
    .filter((name): name is string => Boolean(name))
    .slice(0, 3);
  if (!similarArtists.length) return pairs;

  const topTracksResponses = await Promise.all(
    similarArtists.map((simArtist) =>
      fetchJsonWithTimeout<{
        toptracks?: { track?: Array<{ name?: string; artist?: { name?: string } }> };
      }>(
        `${LASTFM_ENDPOINT}?method=artist.getTopTracks&artist=${encodeURIComponent(simArtist)}` +
          `&limit=2&autocorrect=1&api_key=${encodeURIComponent(apiKey)}&format=json`,
      ),
    ),
  );

  for (const res of topTracksResponses) {
    for (const item of res?.toptracks?.track ?? []) {
      if (item.name && item.artist?.name) pairs.push({ title: item.name, artist: item.artist.name });
    }
  }
  return pairs.slice(0, limit);
}

async function fetchMusicBrainzTagDiscovery(artist: string, limit: number): Promise<SimilarPair[]> {
  const mbHeaders = { Accept: 'application/json' };
  const artistQuery = `artist:"${artist.replace(/"/g, '')}"`;
  const artistData = await fetchJsonWithTimeout<{
    artists?: Array<{ tags?: Array<{ name?: string; count?: number }> }>;
  }>(`${MUSICBRAINZ_ENDPOINT}/artist/?query=${encodeURIComponent(artistQuery)}&limit=1&fmt=json`, mbHeaders);

  const tags = (artistData?.artists?.[0]?.tags ?? [])
    .filter((t) => t.name && (t.count ?? 0) > 0)
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
    .slice(0, 2)
    .map((t) => t.name!);
  if (!tags.length) return [];

  const tagQuery = tags.map((t) => `tag:"${t.replace(/"/g, '')}"`).join(' AND ');
  const recData = await fetchJsonWithTimeout<{
    recordings?: Array<{ title?: string; 'artist-credit'?: Array<{ name?: string }> }>;
  }>(`${MUSICBRAINZ_ENDPOINT}/recording/?query=${encodeURIComponent(tagQuery)}&limit=${limit * 2}&fmt=json`, mbHeaders);

  const lowerSeedArtist = artist.trim().toLowerCase();
  const pairs: SimilarPair[] = [];
  for (const rec of recData?.recordings ?? []) {
    const recArtist = rec['artist-credit']?.[0]?.name;
    if (!rec.title || !recArtist || recArtist.trim().toLowerCase() === lowerSeedArtist) continue;
    pairs.push({ title: rec.title, artist: recArtist });
    if (pairs.length >= limit) break;
  }
  return pairs;
}

async function fetchListenBrainzSimilar(artist: string, limit: number): Promise<SimilarPair[]> {
  const mbHeaders = { Accept: 'application/json' };
  const artistQuery = `artist:"${artist.replace(/"/g, '')}"`;
  const artistData = await fetchJsonWithTimeout<{
    artists?: Array<{ id?: string; name?: string }>;
  }>(`${MUSICBRAINZ_ENDPOINT}/artist/?query=${encodeURIComponent(artistQuery)}&limit=1&fmt=json`, mbHeaders);

  const mbid = artistData?.artists?.[0]?.id;
  if (!mbid) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  let similar: Array<{ artist_mbid?: string; name?: string }> = [];
  try {
    const res = await fetch('https://labs.api.listenbrainz.org/similar-artists/json', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify([
        {
          artist_mbids: [mbid],
          algorithm: 'session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30',
        },
      ]),
    });
    if (res.ok) {
      const json = (await res.json()) as Array<{ artist_mbid?: string; name?: string }>;
      if (Array.isArray(json)) similar = json;
    }
  } catch {
    similar = [];
  } finally {
    clearTimeout(timer);
  }

  const lowerSeed = artist.trim().toLowerCase();
  const pickedArtists = similar
    .filter((a) => a.name && a.name.trim().toLowerCase() !== lowerSeed)
    .slice(0, 3);
  if (!pickedArtists.length) return [];

  const recBatches = await Promise.all(
    pickedArtists.map((sim) =>
      fetchJsonWithTimeout<{
        recordings?: Array<{ title?: string; 'artist-credit'?: Array<{ name?: string }> }>;
      }>(
        `${MUSICBRAINZ_ENDPOINT}/recording/?query=${encodeURIComponent(
          sim.artist_mbid ? `arid:${sim.artist_mbid}` : `artist:"${(sim.name ?? '').replace(/"/g, '')}"`,
        )}&limit=2&fmt=json`,
        mbHeaders,
      ),
    ),
  );

  const pairs: SimilarPair[] = [];
  for (let i = 0; i < recBatches.length; i++) {
    const fallbackArtist = pickedArtists[i]!.name!;
    for (const rec of recBatches[i]?.recordings ?? []) {
      if (!rec.title) continue;
      pairs.push({
        title: rec.title,
        artist: rec['artist-credit']?.[0]?.name || fallbackArtist,
      });
      if (pairs.length >= limit) return pairs;
    }
  }
  return pairs;
}

export async function fetchOpenDiscoveryCandidates(seed: Track, limit = 6): Promise<Candidate[]> {
  if (!seed.videoId || !seed.title || limit <= 0) return [];
  const cached = discoveryCache.get(seed.videoId);
  if (cached && cached.expiresAt > Date.now()) return cached.candidates.slice(0, limit);

  const primaryArtist = seed.artists[0]?.name || artistLine(seed);
  if (!primaryArtist) return [];

  const apiKey = useScrobbling.getState().lastfmApiKey?.trim();
  let pairs: SimilarPair[] = apiKey ? await fetchLastfmSimilar(seed.title, primaryArtist, apiKey, limit) : [];
  if (!pairs.length) pairs = await fetchListenBrainzSimilar(primaryArtist, limit);
  if (!pairs.length) pairs = await fetchMusicBrainzTagDiscovery(primaryArtist, limit);
  if (!pairs.length) {
    discoveryCache.set(seed.videoId, { candidates: [], expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS });
    return [];
  }

  const { searchSongs } = await import('@/data/music/api');
  const resolved = await Promise.all(
    pairs.slice(0, limit).map(async (pair) => {
      try {
        const results = await Promise.race([
          searchSongs(`${pair.title} ${pair.artist}`),
          new Promise<Track[]>((resolve) => setTimeout(() => resolve([]), NETWORK_TIMEOUT_MS)),
        ]);
        return results[0] ?? null;
      } catch {
        return null;
      }
    }),
  );

  const unique: Candidate[] = [];
  for (const track of resolved) {
    if (!track || isSameRecording(seed, track)) continue;
    if (unique.some((c) => isSameRecording(c.track, track))) continue;
    unique.push({ track, isVideo: false });
  }

  discoveryCache.set(seed.videoId, { candidates: unique, expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS });
  return unique.slice(0, limit);
}

export function clearOpenDiscoveryCacheForTests(): void {
  discoveryCache.clear();
}


