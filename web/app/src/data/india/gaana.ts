import { lyricsGet, urlWith } from '@/lyrics/http';
import { decodeEntities } from '@/lyrics/parse';
import { queries, ranked, sharesArtist, withinSeconds, type MatchTarget } from '@/data/match/trackMatcher';

const GAANA_API = 'https://gaana.com/apiv2';

export interface GaanaAudioCandidate {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  url: string;
  transport: 'hls' | null;
  kbps: number;
}

interface RawGaanaTrack {
  track_id?: string | number;
  seokey?: string;
  track_title?: string;
  duration?: string | number;
  artist?: Array<{ name?: string }>;
  gener?: Array<{ genre?: string }>;
  stream_url?: string;
  urls?: {
    high?: { message?: string };
    medium?: { message?: string };
    normal?: { message?: string };
  };
}

function parseJsonSafe(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractGaanaUrl(track: RawGaanaTrack): { url: string; kbps: number } | null {
  const candidates: Array<{ raw?: string; kbps: number }> = [
    { raw: track.urls?.high?.message, kbps: 320 },
    { raw: track.urls?.medium?.message, kbps: 128 },
    { raw: track.urls?.normal?.message, kbps: 64 },
    { raw: track.stream_url, kbps: 128 },
  ];
  for (const c of candidates) {
    if (!c.raw) continue;
    const trimmed = c.raw.trim();
    if (/^https?:\/\//i.test(trimmed)) return { url: trimmed, kbps: c.kbps };
    // Some Gaana responses base64-encode the HLS/MP4 URL directly.
    try {
      const decoded = atob(trimmed);
      if (/^https?:\/\//i.test(decoded)) return { url: decoded, kbps: c.kbps };
    } catch {
      // Encrypted/non-base64 payload: skip safely.
    }
  }
  return null;
}

/**
 * Searches Gaana's public catalog and returns strict-matched audio candidates
 * for Indian film, indie, and regional tracks.
 */
export async function findGaanaAudioCandidates(
  target: MatchTarget,
  slackSec: number,
): Promise<GaanaAudioCandidate[]> {
  const searchQueries = queries(target).slice(0, 2);
  if (!searchQueries.length) return [];

  const seen = new Map<string, { id: string; title: string; artist: string; album: string | null; durationSec: number; raw: RawGaanaTrack }>();
  for (const q of searchQueries) {
    const url = urlWith(GAANA_API, {
      type: 'search',
      subtype: 'search_song',
      key: q,
    });
    const body = await lyricsGet(url, { route: 'extension' }).catch(() => null);
    const root = parseJsonSafe(body);
    const tracks = Array.isArray(root?.tracks)
      ? (root.tracks as RawGaanaTrack[])
      : Array.isArray((root?.gr as Array<{ gd?: RawGaanaTrack[] }> | undefined)?.[0]?.gd)
        ? ((root?.gr as Array<{ gd?: RawGaanaTrack[] }>)[0]?.gd ?? [])
        : [];
    for (const r of tracks) {
      const id = String(r.track_id ?? '').trim();
      const title = decodeEntities(String(r.track_title ?? '')).trim();
      if (!id || !title || seen.has(id)) continue;
      const artist = (r.artist ?? [])
        .map((a) => decodeEntities(a.name ?? '').trim())
        .filter(Boolean)
        .join(', ');
      const durationSec = Number(r.duration ?? 0) || 0;
      seen.set(id, { id, title, artist, album: null, durationSec, raw: r });
    }
    if (seen.size >= 8) break;
  }
  if (!seen.size) return [];

  const allEntries = [...seen.values()];
  const ordered = ranked(allEntries, target);
  const out: GaanaAudioCandidate[] = [];
  for (const candidate of ordered) {
    const hit = allEntries.find((e) => e.title === candidate.title && e.artist === candidate.artist);
    if (!hit) continue;
    if (target.durationSec && hit.durationSec > 0 && !withinSeconds(hit, target, slackSec)) continue;
    if (target.artist?.trim() && hit.artist && !sharesArtist(target.artist, hit.artist)) continue;

    let stream = extractGaanaUrl(hit.raw);
    if (!stream) {
      const detailUrl = urlWith(GAANA_API, { type: 'song', subtype: 'song_detail', track_id: hit.id });
      const detailBody = await lyricsGet(detailUrl, { route: 'extension' }).catch(() => null);
      const detailRoot = parseJsonSafe(detailBody);
      const detailTracks = Array.isArray(detailRoot?.tracks) ? (detailRoot.tracks as RawGaanaTrack[]) : [];
      if (detailTracks[0]) stream = extractGaanaUrl(detailTracks[0]);
    }
    if (!stream) continue;

    out.push({
      id: hit.id,
      title: hit.title,
      artist: hit.artist,
      durationSec: hit.durationSec,
      url: stream.url,
      transport: /\.m3u8(\?|$)/i.test(stream.url) ? 'hls' : null,
      kbps: stream.kbps,
    });
    if (out.length >= 2) break;
  }

  return out;
}
