import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildWhisperCacheKey,
  readCachedWhisperSegments,
  sanitizeWhisperSegments,
  writeCachedWhisperSegments,
} from './whisper';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bitchord-whisper-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('whisper cache & sanitizer', () => {
  it('builds deterministic SHA-256 cache keys scoped to trackId, rounded durationSec, and language', () => {
    const k1 = buildWhisperCacheKey({ trackId: 'abc123', durationSec: 215.4, language: 'en' });
    const k2 = buildWhisperCacheKey({ trackId: 'abc123', durationSec: 215.2, language: 'EN' });
    const k3 = buildWhisperCacheKey({ trackId: 'abc123', durationSec: 240, language: 'en' });
    expect(k1).toMatch(/^[0-9a-f]{32}$/);
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(buildWhisperCacheKey({ trackId: '   ' })).toBeNull();
  });

  it('round-trips sanitized transcript segments and ignores corrupted cache files', () => {
    const dir = makeTempDir();
    const keyInput = { trackId: 'vid-xyz', durationSec: 180, language: 'auto' };
    expect(readCachedWhisperSegments(keyInput, dir)).toBeNull();

    const ok = writeCachedWhisperSegments(
      keyInput,
      [
        { startMs: 1000, endMs: 3200, text: 'Hello night sky' },
        { startMs: 3200, endMs: 5000, text: 'Thanks for watching please subscribe' },
      ],
      true,
      dir,
    );
    expect(ok).toBe(true);

    const hit = readCachedWhisperSegments(keyInput, dir);
    expect(hit).toEqual({
      stemIsolated: true,
      segments: [{ startMs: 1000, endMs: 3200, text: 'Hello night sky' }],
    });

    const corruptKey = buildWhisperCacheKey({ trackId: 'corrupt', durationSec: 90 });
    writeFileSync(join(dir, `${corruptKey}.json`), '{broken json', 'utf8');
    expect(readCachedWhisperSegments({ trackId: 'corrupt', durationSec: 90 }, dir)).toBeNull();
  });

  it('strips noise brackets and collapses Whisper hallucination loops', () => {
    const cleaned = sanitizeWhisperSegments([
      { startMs: 0, endMs: 1000, text: '[music] (applause) ♪' },
      { startMs: 1000, endMs: 2000, text: 'Keep walking on' },
      { startMs: 2000, endMs: 3000, text: 'Keep walking on' },
      { startMs: 3000, endMs: 4000, text: 'Keep walking on' },
      { startMs: 4000, endMs: 5000, text: 'Keep walking on' },
    ]);
    expect(cleaned).toHaveLength(2);
    expect(cleaned[0]?.text).toBe('Keep walking on');
  });
});
