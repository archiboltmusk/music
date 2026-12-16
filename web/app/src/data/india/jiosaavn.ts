import { lyricsGet, urlWith } from '@/lyrics/http';
import { decodeEntities, plainLines, type Parsed } from '@/lyrics/parse';
import { queries, ranked, sharesArtist, withinSeconds, type MatchTarget } from '@/data/match/trackMatcher';
import { decryptDesEcbBase64 } from './desEcb';

const SAAVN_API = 'https://www.jiosaavn.com/api.php';
const SAAVN_DES_KEY = '38346591';

export interface JioSaavnSongHit {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  year: string | null;
  language: string | null;
  durationSec: number;
  hasLyrics: boolean;
  artworkUrl: string | null;
  encryptedMediaUrl: string | null;
  has320kbps: boolean;
}

interface RawSaavnSong {
  id?: string;
  title?: string;
  song?: string;
  album?: string;
  subtitle?: string;
  year?: string;
  language?: string;
  image?: string;
  more_info?: {
    duration?: string;
    has_lyrics?: string;
    album?: string;
    primary_artists?: string;
    singers?: string;
    music?: string;
    encrypted_media_url?: string;
    '320kbps'?: string;
    artistMap?: {
      primary_artists?: { name?: string }[];
      featured_artists?: { name?: string }[];
      artists?: { name?: string }[];
    };
  };
  primary_artists?: string;
  singers?: string;
  has_lyrics?: string;
  duration?: string;
}

function norm(s: string): string {
  return decodeEntities(s)
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function upgradeArtwork(url: string | undefined): string | null {
  if (!url) return null;
  return url.replace(/-\d+x\d+\.(jpg|jpeg|png|webp)$/i, '-500x500.$1');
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

export async function searchJioSaavnSongs(query: string, limit = 8): Promise<JioSaavnSongHit[]> {
  const clean = query.trim();
  if (!clean) return [];
  const url = urlWith(SAAVN_API, {
    __call: 'search.getResults',
    _format: 'json',
    _marker: '0',
    api_version: '4',
    ctx: 'web6dot0',
    n: String(limit),
    p: '1',
    q: clean,
  });
  const body = await lyricsGet(url, { route: 'extension' });
  const root = parseJsonSafe(body);
  const results = Array.isArray(root?.results) ? (root.results as RawSaavnSong[]) : [];

  return results
    .filter((r): r is RawSaavnSong & { id: string } => typeof r.id === 'string' && r.id.length > 0)
    .map((r) => {
      const info = r.more_info;
      const mapNames = [
        ...(info?.artistMap?.primary_artists ?? []),
        ...(info?.artistMap?.featured_artists ?? []),
        ...(info?.artistMap?.artists ?? []),
      ]
        .map((a) => a.name?.trim())
        .filter((n): n is string => Boolean(n));
      const rawArtistFields = [
        ...mapNames,
        info?.primary_artists,
        r.primary_artists,
        info?.singers,
        r.singers,
        info?.music,
      ]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => decodeEntities(v));
      const artist = [...new Set(rawArtistFields.flatMap((s) => s.split(',').map((p) => p.trim()).filter(Boolean)))].join(', ');
      const durationSec = Number(info?.duration ?? r.duration ?? 0) || 0;
      const hasLyrics = (info?.has_lyrics ?? r.has_lyrics) === 'true';
      return {
        id: r.id,
        title: decodeEntities(r.title || r.song || ''),
        artist,
        album: decodeEntities(info?.album || r.album || '') || null,
        year: r.year ?? null,
        language: r.language ?? null,
        durationSec,
        hasLyrics,
        artworkUrl: upgradeArtwork(r.image),
        encryptedMediaUrl: info?.encrypted_media_url?.trim() || null,
        has320kbps: info?.['320kbps'] === 'true',
      };
    });
}

async function fetchJioSaavnSongDetails(songId: string): Promise<{ encryptedMediaUrl: string | null; has320kbps: boolean } | null> {
  if (!songId) return null;
  const url = urlWith(SAAVN_API, {
    __call: 'song.getDetails',
    _format: 'json',
    _marker: '0',
    api_version: '4',
    ctx: 'web6dot0',
    pids: songId,
  });
  const body = await lyricsGet(url, { route: 'extension' });
  const root = parseJsonSafe(body);
  const songs = Array.isArray(root?.songs) ? (root.songs as RawSaavnSong[]) : [];
  const raw = songs[0] ?? (root?.[songId] as RawSaavnSong | undefined);
  const info = raw?.more_info;
  const enc = info?.encrypted_media_url?.trim() || null;
  if (!enc) return null;
  return { encryptedMediaUrl: enc, has320kbps: info?.['320kbps'] === 'true' };
}

export async function fetchJioSaavnLyricsById(songId: string): Promise<Parsed | null> {
  if (!songId) return null;
  const url = urlWith(SAAVN_API, {
    __call: 'lyrics.getLyrics',
    _format: 'json',
    _marker: '0',
    api_version: '4',
    ctx: 'web6dot0',
    lyrics_id: songId,
  });
  const body = await lyricsGet(url, { route: 'extension' });
  const root = parseJsonSafe(body);
  const rawLyrics = typeof root?.lyrics === 'string' ? root.lyrics : null;
  if (!rawLyrics) return null;

  const text = decodeEntities(rawLyrics.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim();
  if (!text) return null;
  const lines = plainLines(text);
  return lines.length > 0 ? { lines, ttml: null } : null;
}

export async function findJioSaavnLyrics(title: string, artist: string, durationMs: number): Promise<Parsed | null> {
  const q = [title, artist].filter(Boolean).join(' ').trim();
  if (!q) return null;
  const hits = await searchJioSaavnSongs(q, 8);
  if (!hits.length) return null;

  const targetTitle = norm(title);
  const targetArtist = norm(artist);
  const durationSec = durationMs > 0 ? durationMs / 1000 : 0;

  let bestHit: JioSaavnSongHit | null = null;
  let bestScore = -1;

  for (const hit of hits) {
    if (!hit.hasLyrics) continue;
    const hTitle = norm(hit.title);
    const hArtist = norm(hit.artist);
    let score = 0;

    if (hTitle === targetTitle) score += 5;
    else if (hTitle.includes(targetTitle) || targetTitle.includes(hTitle)) score += 3;
    else continue;

    if (targetArtist && hArtist) {
      if (hArtist.includes(targetArtist) || targetArtist.includes(hArtist)) score += 3;
    }

    if (durationSec > 0 && hit.durationSec > 0) {
      const diff = Math.abs(durationSec - hit.durationSec);
      if (diff <= 4) score += 3;
      else if (diff <= 10) score += 1;
      else if (diff > 25) score -= 3;
    }

    if (score > bestScore) {
      bestScore = score;
      bestHit = hit;
    }
  }

  if (!bestHit || bestScore < 3) return null;
  return fetchJioSaavnLyricsById(bestHit.id);
}

/**
 * Decrypts JioSaavn's DES-ECB Base64 `encrypted_media_url` and optionally
 * upgrades the stream suffix to `_320.mp4` (320 kbps AAC).
 */
export function decryptJioSaavnMediaUrl(encryptedMediaUrl: string, prefer320 = true): string | null {
  if (!encryptedMediaUrl.trim()) return null;
  const decrypted = decryptDesEcbBase64(encryptedMediaUrl, SAAVN_DES_KEY);
  if (!decrypted || !/^https?:\/\//i.test(decrypted)) return null;
  if (prefer320) {
    return decrypted.replace(/_(96|160)\.mp4(\?.*)?$/i, '_320.mp4$2');
  }
  return decrypted;
}

export interface JioSaavnAudioCandidate {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  url: string;
  fallbackUrl: string | null;
  fallback96Url: string | null;
  kbps: 320 | 160;
}

/**
 * Finds strict-matched JioSaavn audio stream candidates (320 kbps AAC when available)
 * using TrackMatcher's version-aware ranking and duration tolerance.
 */
export async function findJioSaavnAudioCandidates(
  target: MatchTarget,
  slackSec: number,
): Promise<JioSaavnAudioCandidate[]> {
  const bareTitle = norm(target.title);
  const leadArtist = (target.artist ?? '').split(/[,&/]|\b(?:feat\.?|ft\.?|featuring)\b/i)[0]?.trim() ?? '';
  const searchQueries = [
    ...new Set([
      ...queries(target),
      ...(leadArtist && bareTitle ? [`${bareTitle} ${leadArtist}`] : []),
      ...(bareTitle ? [bareTitle] : []),
    ]),
  ].slice(0, 3);
  if (!searchQueries.length) return [];

  const seen = new Map<string, JioSaavnSongHit>();
  for (const q of searchQueries) {
    const hits = await searchJioSaavnSongs(q, 10).catch(() => []);
    for (const h of hits) {
      if (!seen.has(h.id)) seen.set(h.id, h);
    }
    if ([...seen.values()].some((h) => h.encryptedMediaUrl && (!target.artist?.trim() || sharesArtist(target.artist, h.artist)))) {
      break;
    }
  }
  if (!seen.size) return [];

  const ordered = ranked([...seen.values()], target);
  const out: JioSaavnAudioCandidate[] = [];

  for (const hit of ordered) {
    if (target.durationSec && hit.durationSec > 0 && !withinSeconds(hit, target, slackSec)) continue;
    if (target.artist?.trim() && hit.artist && !sharesArtist(target.artist, hit.artist)) continue;

    let enc = hit.encryptedMediaUrl;
    let has320 = hit.has320kbps;
    if (!enc) {
      const details = await fetchJioSaavnSongDetails(hit.id).catch(() => null);
      if (details) {
        enc = details.encryptedMediaUrl;
        has320 = details.has320kbps;
      }
    }
    if (!enc) continue;

    const decrypted = decryptJioSaavnMediaUrl(enc, has320);
    if (!decrypted) continue;

    const upgraded320 = has320 ? decrypted : null;
    const fallback160 = decrypted.replace(/_(96|320)\.mp4(\?.*)?$/i, '_160.mp4$2');
    const fallback96 = decrypted.replace(/_(160|320)\.mp4(\?.*)?$/i, '_96.mp4$2');
    out.push({
      id: hit.id,
      title: hit.title,
      artist: hit.artist,
      durationSec: hit.durationSec,
      url: upgraded320 ?? fallback160,
      fallbackUrl: upgraded320 && fallback160 !== upgraded320 ? fallback160 : null,
      fallback96Url: fallback96 !== (upgraded320 ?? fallback160) && fallback96 !== fallback160 ? fallback96 : null,
      kbps: upgraded320 ? 320 : 160,
    });
    if (out.length >= 3) break;
  }

  return out;
}
