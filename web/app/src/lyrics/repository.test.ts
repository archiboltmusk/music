// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { line } from './model';
import { lookupLyrics, realignWithVocalBounds } from './repository';
import { useLyricsSettings } from './settings';

vi.mock('./http', () => ({ lyricsGet: async () => null }));
vi.mock('./providers', () => ({
  lrclib: async () => ({ lines: [line(1000, 'line timed')], ttml: '<tt/>' }),
  // QQ's stand-in for an instrumental: "this song has no lyrics, please enjoy".
  betterLyricsPortato: async () => ({
    lines: [line(0, '此歌曲为没有填词的纯音乐，请您欣赏', { words: [{ startMs: 0, endMs: 5000, text: '此歌曲为没有填词的纯音乐，请您欣赏', syllables: [] }] })],
    ttml: '<tt/>',
  }),
  lyricsPlus: async () => ({
    lines: [line(1000, 'word', { words: [{ startMs: 1000, endMs: 1500, text: 'word', syllables: [] }] })],
    ttml: '<tt/>',
  }),
}));

describe('lookupLyrics', () => {
  it('asks again when "prefer syllable timing" changes', async () => {
    useLyricsSettings.setState({ order: ['lrclib', 'lyrics-plus'], disabled: [], preferSyllables: false });
    const track = { videoId: 'abcdefghijk', title: 'Song', artist: 'Artist', durationMs: 180_000, album: null };

    expect((await lookupLyrics(track))?.source).toBe('lrclib');
    useLyricsSettings.setState({ preferSyllables: true });
    expect((await lookupLyrics(track))?.source).toBe('lyrics-plus');
  });

  it("passes over a source that answers an instrumental with QQ's no-lyrics notice", async () => {
    useLyricsSettings.setState({ order: ['better-lyrics-portato', 'lrclib'], disabled: [], preferSyllables: false });
    const track = { videoId: 'instrumenta', title: 'Instrumental', artist: 'Artist', durationMs: 180_000, album: null };

    expect((await lookupLyrics(track))?.source).toBe('lrclib');
  });

  it('realigns plain lyrics cleanly onto late-arriving vocal regions with intro and break gaps', () => {
    const raw = [
      line(0, 'দেখো এখনো তোমার কথা'),
      line(0, 'রাখা চাঁদ ভাঙ্গা জোছনায়'),
      line(0, ''),
      line(0, 'তুমি বারণ করলে আমার'),
      line(0, 'তোমাকে ছাড়ার শক্তি হোক'),
    ];
    const initial = {
      source: 'lrclib' as const,
      label: 'LRCLIB',
      lines: raw,
      ttml: '<tt/>',
      wordSynced: false,
      synced: false,
      syncMode: 'plain' as const,
      rawLines: raw,
    };
    const updated = realignWithVocalBounds(initial, 180_000, {
      firstVocalMs: 18_000,
      lastVocalMs: 160_000,
      voicedRegions: [
        { startMs: 18_000, endMs: 55_000 },
        { startMs: 95_000, endMs: 160_000 },
      ],
      vocalOnsetsMs: [18_000, 26_000, 95_000, 112_000],
    });
    expect(updated.synced).toBe(true);
    expect(updated.syncMode).toBe('aligned-plain');
    expect(updated.lines[0]!.timeMs).toBe(18_000);
    const secondStanza = updated.lines.find((l) => l.text === 'তুমি বারণ করলে আমার');
    expect(secondStanza?.timeMs).toBeGreaterThanOrEqual(95_000);
  });

  it('auto-corrects global intro offset drift on line-synced lyrics', () => {
    const synced = [
      line(3_000, 'First line early'),
      line(8_000, 'Second line early'),
      line(13_000, 'Third line early'),
    ];
    const initial = {
      source: 'lrclib' as const,
      label: 'LRCLIB',
      lines: synced,
      ttml: '<tt/>',
      wordSynced: false,
      synced: true,
      syncMode: 'provider-line' as const,
    };
    const updated = realignWithVocalBounds(initial, 60_000, {
      firstVocalMs: 9_000,
      lastVocalMs: 25_000,
      voicedRegions: [{ startMs: 9_000, endMs: 22_000 }],
    });
    expect(updated.syncMode).toBe('synthesized-word');
    expect(updated.lines[0]!.timeMs).toBe(9_000);
    expect(updated.lines[1]!.timeMs).toBe(14_000);
  });
});
