import { describe, expect, it } from 'vitest';
import { buildPlaylistM3u8 } from './playlistExport';

describe('buildPlaylistM3u8', () => {
  it('exports standard Extended M3U8 playlist entries', () => {
    const out = buildPlaylistM3u8('Late Night Indie', [
      {
        videoId: 'abc123',
        title: 'Tistaan 3',
        artists: [{ name: 'Anupam Roy', id: null }],
        album: null,
        durationSec: 273,
        thumbnail: null,
        explicit: false,
        plays: null,
        index: 0,
      },
    ]);
    expect(out).toContain('#EXTM3U');
    expect(out).toContain('#PLAYLIST:Late Night Indie');
    expect(out).toContain('#EXTINF:273,Anupam Roy - Tistaan 3');
    expect(out).toContain('https://music.youtube.com/watch?v=abc123');
  });
});
