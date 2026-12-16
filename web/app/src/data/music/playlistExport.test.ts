import { describe, expect, it } from 'vitest';
import { buildPlaylistM3u8, parsePlaylistImport } from './playlistExport';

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

  it('imports .m3u8 and .json playlists back into portable items', () => {
    const m3u8 = '#EXTM3U\n#PLAYLIST:Mix\n#EXTINF:200,Anupam Roy - Tistaan 3\nhttps://music.youtube.com/watch?v=abcdefghijk\n';
    const parsed = parsePlaylistImport(m3u8);
    expect(parsed.title).toBe('Mix');
    expect(parsed.items).toEqual([{ title: 'Tistaan 3', artist: 'Anupam Roy', videoId: 'abcdefghijk' }]);

    const jsonParsed = parsePlaylistImport(JSON.stringify({ title: 'JSON Mix', tracks: [{ title: 'Song', artist: 'Artist' }] }));
    expect(jsonParsed.title).toBe('JSON Mix');
    expect(jsonParsed.items[0]).toEqual({ title: 'Song', artist: 'Artist', videoId: null });
  });
});
