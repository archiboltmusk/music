import type { Track } from './types';

function safeSlug(title: string): string {
  return (
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'playlist'
  );
}

/**
 * Exports a playlist in standard Extended M3U8 format for zero platform lock-in.
 */
export function buildPlaylistM3u8(title: string, tracks: readonly Track[]): string {
  const lines = ['#EXTM3U', `#PLAYLIST:${title.replace(/\r?\n/g, ' ')}`];
  for (const t of tracks) {
    const dur = t.durationSec && t.durationSec > 0 ? Math.round(t.durationSec) : -1;
    const artist = t.artists.map((a) => a.name).join(', ') || 'Unknown Artist';
    lines.push(`#EXTINF:${dur},${artist} - ${t.title}`);
    lines.push(`https://music.youtube.com/watch?v=${encodeURIComponent(t.videoId)}`);
  }
  return `${lines.join('\n')}\n`;
}

export function downloadPlaylistM3u8(title: string, tracks: readonly Track[]): void {
  const m3u8 = buildPlaylistM3u8(title, tracks);
  const blob = new Blob([m3u8], { type: 'audio/x-mpegurl;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeSlug(title)}.m3u8`;
  a.click();
  URL.revokeObjectURL(url);
}

export interface ImportedPlaylistItem {
  title: string;
  artist: string;
  videoId: string | null;
}

export interface ImportedPlaylist {
  title: string | null;
  items: ImportedPlaylistItem[];
}

function extractVideoId(line: string): string | null {
  const m = line.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m?.[1] ?? null;
}

/**
 * Parses Extended `.m3u8`, `.json`, or Spotify-style `.csv` playlists into
 * portable track items.
 */
export function parsePlaylistImport(text: string): ImportedPlaylist {
  const trimmed = text.trim();
  if (!trimmed) return { title: null, items: [] };

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { tracks?: unknown[] }).tracks)
          ? (parsed as { tracks: unknown[] }).tracks
          : [];
      const title =
        !Array.isArray(parsed) && parsed && typeof parsed === 'object'
          ? String((parsed as { title?: unknown; name?: unknown }).title ?? (parsed as { name?: unknown }).name ?? '') || null
          : null;
      const items: ImportedPlaylistItem[] = [];
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const row = entry as Record<string, unknown>;
        const t = String(row.title ?? row.name ?? '').trim();
        const artist = String(row.artist ?? row.artists ?? '').trim();
        const videoId = typeof row.videoId === 'string' && row.videoId.length === 11 ? row.videoId : null;
        if (t || videoId) items.push({ title: t || 'Unknown Track', artist, videoId });
      }
      return { title, items };
    } catch {
      return { title: null, items: [] };
    }
  }

  const lines = trimmed.split(/\r?\n/);
  if (lines[0]?.toUpperCase().startsWith('#EXTM3U') || lines.some((l) => l.startsWith('#EXTINF:'))) {
    let title: string | null = null;
    let pendingMeta: { title: string; artist: string } | null = null;
    const items: ImportedPlaylistItem[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('#PLAYLIST:')) {
        title = line.slice('#PLAYLIST:'.length).trim() || null;
      } else if (line.startsWith('#EXTINF:')) {
        const comma = line.indexOf(',');
        const label = comma >= 0 ? line.slice(comma + 1).trim() : '';
        const sep = label.indexOf(' - ');
        pendingMeta =
          sep >= 0
            ? { artist: label.slice(0, sep).trim(), title: label.slice(sep + 3).trim() }
            : { artist: '', title: label };
      } else if (!line.startsWith('#')) {
        const videoId = extractVideoId(line);
        if (pendingMeta || videoId) {
          items.push({
            title: pendingMeta?.title || 'Imported Track',
            artist: pendingMeta?.artist || '',
            videoId,
          });
        }
        pendingMeta = null;
      }
    }
    return { title, items };
  }

  // Fallback: simple CSV ("Title,Artist" or Spotify CSV header).
  const items: ImportedPlaylistItem[] = [];
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i]!.trim();
    if (!row) continue;
    const cols = row.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    if (i === 0 && /track\s*name|title/i.test(cols[0] ?? '')) continue;
    if (cols[0]) items.push({ title: cols[0], artist: cols[1] ?? '', videoId: extractVideoId(row) });
  }
  return { title: null, items };
}
