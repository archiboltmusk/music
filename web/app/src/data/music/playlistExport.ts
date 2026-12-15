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
