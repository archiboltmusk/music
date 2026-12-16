import { lyricsGet, urlWith } from '@/lyrics/http';
import { queries, ranked, sharesArtist, withinSeconds, type MatchTarget } from '@/data/match/trackMatcher';

export interface FreeSourceAudioCandidate {
  id: string;
  sourceName: 'SoundCloud' | 'Internet Archive';
  configId: 'soundcloud' | 'internet-archive';
  title: string;
  artist: string;
  durationSec: number;
  url: string;
  codec: 'mp3' | 'flac' | 'aac';
  kbps: number | null;
  sampleRateHz: number | null;
  bitDepth: number | null;
}

const ARCHIVE_SEARCH = 'https://archive.org/advancedsearch.php';

function parseJsonSafe(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

interface ArchiveDoc {
  identifier?: string;
  title?: string;
  creator?: string | string[];
}

interface ArchiveFile {
  name?: string;
  format?: string;
  length?: string;
}

/**
 * Searches Internet Archive's open audio & live-music catalog for matching
 * FLAC or high-bitrate MP3 recordings.
 */
export async function findInternetArchiveAudioCandidates(
  target: MatchTarget,
  slackSec: number,
): Promise<FreeSourceAudioCandidate[]> {
  const q = queries(target)[0];
  if (!q) return [];
  const searchUrl = urlWith(ARCHIVE_SEARCH, {
    q: `mediatype:(audio) AND (${q})`,
    'fl[]': 'identifier,title,creator',
    rows: '6',
    page: '1',
    output: 'json',
  });
  const body = await lyricsGet(searchUrl, { route: 'extension' }).catch(() => null);
  const root = parseJsonSafe(body);
  const docs = ((root?.response as { docs?: ArchiveDoc[] } | undefined)?.docs ?? []).filter(
    (d): d is ArchiveDoc & { identifier: string; title: string } => Boolean(d.identifier && d.title),
  );
  if (!docs.length) return [];

  const mapped = docs.map((d) => ({
    id: d.identifier,
    title: d.title,
    artist: Array.isArray(d.creator) ? d.creator.join(', ') : (d.creator ?? ''),
    album: null as string | null,
    durationSec: 0,
  }));
  const ordered = ranked(mapped, target);
  const out: FreeSourceAudioCandidate[] = [];

  for (const candidate of ordered.slice(0, 2)) {
    const item = mapped.find((m) => m.title === candidate.title && m.artist === candidate.artist);
    if (!item) continue;
    if (target.artist?.trim() && item.artist && !sharesArtist(target.artist, item.artist)) continue;
    const metaBody = await lyricsGet(`https://archive.org/metadata/${encodeURIComponent(item.id)}/files`, {
      route: 'extension',
    }).catch(() => null);
    const meta = parseJsonSafe(metaBody);
    const files = Array.isArray(meta?.result) ? (meta.result as ArchiveFile[]) : [];
    const bestFile =
      files.find((f) => f.name && /\.flac$/i.test(f.name)) ??
      files.find((f) => f.name && /\.(mp3|m4a)$/i.test(f.name));
    if (!bestFile?.name) continue;
    const dur = Number(bestFile.length ?? 0) || 0;
    if (target.durationSec && dur > 0 && !withinSeconds({ ...item, durationSec: dur }, target, slackSec)) continue;

    const isFlac = /\.flac$/i.test(bestFile.name);
    out.push({
      id: item.id,
      sourceName: 'Internet Archive',
      configId: 'internet-archive',
      title: item.title,
      artist: item.artist,
      durationSec: dur,
      url: `https://archive.org/download/${encodeURIComponent(item.id)}/${encodeURIComponent(bestFile.name)}`,
      codec: isFlac ? 'flac' : /\.m4a$/i.test(bestFile.name) ? 'aac' : 'mp3',
      kbps: isFlac ? null : 320,
      sampleRateHz: 44100,
      bitDepth: isFlac ? 16 : null,
    });
    if (out.length >= 2) break;
  }

  return out;
}

/**
 * Resolves SoundCloud tracks via public SoundCloud search & progressive/HLS stream endpoints
 * (especially useful for remixes, DJ edits, and indie tracks).
 */
export async function findSoundCloudAudioCandidates(
  target: MatchTarget,
  slackSec: number,
): Promise<FreeSourceAudioCandidate[]> {
  const q = queries(target)[0];
  if (!q) return [];
  const searchUrl = `https://soundcloud.com/search/sounds?q=${encodeURIComponent(q)}`;
  const html = await lyricsGet(searchUrl, { route: 'extension' }).catch(() => null);
  if (!html) return [];

  // Extract hydration JSON from SoundCloud's SSR payload when present.
  const hydrationMatch = /window\.__sc_hydration\s*=\s*(\[[\s\S]*?\]);/.exec(html);
  if (!hydrationMatch?.[1]) return [];
  let hydration: Array<{ hydratable?: string; data?: unknown }> = [];
  try {
    hydration = JSON.parse(hydrationMatch[1]) as typeof hydration;
  } catch {
    return [];
  }

  const clientIdEntry = hydration.find((h) => h.hydratable === 'apiClientId');
  const clientId = typeof (clientIdEntry?.data as { id?: unknown } | undefined)?.id === 'string'
    ? ((clientIdEntry?.data as { id: string }).id)
    : null;
  if (!clientId) return [];

  const apiUrl = urlWith('https://api-v2.soundcloud.com/search/tracks', {
    q,
    client_id: clientId,
    limit: '8',
  });
  const body = await lyricsGet(apiUrl, { route: 'extension' }).catch(() => null);
  const root = parseJsonSafe(body);
  const collection = Array.isArray(root?.collection)
    ? (root.collection as Array<{
        id?: number;
        title?: string;
        duration?: number;
        user?: { username?: string };
        media?: { transcodings?: Array<{ url?: string; format?: { protocol?: string } }> };
      }>)
    : [];
  if (!collection.length) return [];

  const mapped = collection
    .filter((t) => t.id && t.title)
    .map((t) => ({
      id: String(t.id),
      title: String(t.title),
      artist: String(t.user?.username ?? ''),
      album: null as string | null,
      durationSec: Math.round((t.duration ?? 0) / 1000),
      transcodings: t.media?.transcodings ?? [],
    }));
  const ordered = ranked(mapped, target);
  const out: FreeSourceAudioCandidate[] = [];

  for (const candidate of ordered) {
    const hit = mapped.find((m) => m.title === candidate.title && m.artist === candidate.artist);
    if (!hit) continue;
    if (target.durationSec && hit.durationSec > 0 && !withinSeconds(hit, target, slackSec)) continue;
    if (target.artist?.trim() && hit.artist && !sharesArtist(target.artist, hit.artist)) continue;

    const prog =
      hit.transcodings.find((tr) => tr.format?.protocol === 'progressive' && tr.url) ??
      hit.transcodings.find((tr) => tr.url);
    if (!prog?.url) continue;

    const resolveBody = await lyricsGet(urlWith(prog.url, { client_id: clientId }), { route: 'extension' }).catch(() => null);
    const resolved = parseJsonSafe(resolveBody);
    const streamUrl = typeof resolved?.url === 'string' ? resolved.url : null;
    if (!streamUrl) continue;

    out.push({
      id: hit.id,
      sourceName: 'SoundCloud',
      configId: 'soundcloud',
      title: hit.title,
      artist: hit.artist,
      durationSec: hit.durationSec,
      url: streamUrl,
      codec: 'mp3',
      kbps: 128,
      sampleRateHz: 44100,
      bitDepth: null,
    });
    if (out.length >= 2) break;
  }

  return out;
}
