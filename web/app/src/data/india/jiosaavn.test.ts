import { describe, expect, it, vi } from 'vitest';
import { decryptDesEcbBase64, encryptDesEcbBase64 } from './desEcb';
import { decryptJioSaavnMediaUrl, findJioSaavnAudioCandidates } from './jiosaavn';

function encryptSaavnUrl(plain: string): string {
  return encryptDesEcbBase64(plain, '38346591');
}

vi.mock('@/lyrics/http', () => ({
  urlWith: (base: string, params: Record<string, string>) =>
    `${base}?${new URLSearchParams(params).toString()}`,
  lyricsGet: vi.fn(async () =>
    JSON.stringify({
      results: [
        {
          id: 'remix-1',
          title: 'Kesariya (DJ Remix)',
          duration: '268',
          more_info: {
            duration: '268',
            primary_artists: 'Arijit Singh, Pritam',
            encrypted_media_url: encryptSaavnUrl('https://aac.saavncdn.com/111/remix_96.mp4'),
            '320kbps': 'true',
          },
        },
        {
          id: 'orig-1',
          title: 'Kesariya',
          duration: '268',
          more_info: {
            duration: '268',
            primary_artists: 'Arijit Singh, Pritam',
            encrypted_media_url: encryptSaavnUrl('https://aac.saavncdn.com/222/orig_96.mp4'),
            '320kbps': 'true',
          },
        },
      ],
    }),
  ),
}));

describe('JioSaavn DES-ECB & 320 kbps audio', () => {
  it('decrypts DES-ECB Base64 payloads identically to OpenSSL/Node crypto', () => {
    const rawUrl = 'https://aac.saavncdn.com/999/test_track_96.mp4';
    const encrypted = encryptSaavnUrl(rawUrl);
    expect(decryptDesEcbBase64(encrypted, '38346591')).toBe(rawUrl);
    expect(decryptJioSaavnMediaUrl(encrypted, true)).toBe('https://aac.saavncdn.com/999/test_track_320.mp4');
    expect(decryptJioSaavnMediaUrl(encrypted, false)).toBe(rawUrl);
  });

  it('rejects invalid padding or non-http decrypted payloads', () => {
    expect(decryptDesEcbBase64('not-valid-base64!!!', '38346591')).toBeNull();
    const nonHttp = encryptSaavnUrl('ftp://example.com/file.mp4');
    expect(decryptJioSaavnMediaUrl(nonHttp, true)).toBeNull();
  });

  it('strictly matches original recording and returns 320 kbps with 160 kbps fallback', async () => {
    const candidates = await findJioSaavnAudioCandidates(
      { title: 'Kesariya', artist: 'Arijit Singh', durationSec: 268 },
      5,
    );
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    expect(candidates[0]!.id).toBe('orig-1');
    expect(candidates[0]!.kbps).toBe(320);
    expect(candidates[0]!.url).toBe('https://aac.saavncdn.com/222/orig_320.mp4');
    expect(candidates[0]!.fallbackUrl).toBe('https://aac.saavncdn.com/222/orig_160.mp4');
  });
});
