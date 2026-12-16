const FLACORA_KEY = 'bitchord.flacora.enabled.v1';

export function getFlacoraEnabled(): boolean {
  try {
    const raw = localStorage.getItem(FLACORA_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setFlacoraEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(FLACORA_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
}

export interface FlacoraMatch {
  url: string;
  title: string;
  artist: string;
  durationSec: number;
  quality: 'HI_RES_LOSSLESS' | 'LOSSLESS';
}

const FLACORA_MIRRORS = [
  'https://tidal.kinoplus.online',
  'https://hifi.p1nk.io',
];

/**
 * Resolves a lossless FLAC stream using Flacora-style public Tidal/Qobuz mirrors
 * (no account required).
 */
export async function resolveFlacoraLossless(
  title: string,
  artist: string,
  signal?: AbortSignal,
): Promise<FlacoraMatch | null> {
  if (!getFlacoraEnabled()) return null;
  const query = encodeURIComponent(`${title} ${artist}`.trim());

  for (const base of FLACORA_MIRRORS) {
    try {
      const searchRes = await fetch(`${base}/search/?s=${query}`, {
        signal: signal ?? AbortSignal.timeout(4000),
      });
      if (!searchRes.ok) continue;
      const searchData = (await searchRes.json()) as {
        data?: { items?: Array<{ id: number; title?: string; artist?: { name?: string }; duration?: number }> };
      };
      const first = searchData?.data?.items?.[0];
      if (!first?.id) continue;

      const trackRes = await fetch(`${base}/track/?id=${first.id}&quality=LOSSLESS`, {
        signal: signal ?? AbortSignal.timeout(4000),
      });
      if (!trackRes.ok) continue;
      const trackData = (await trackRes.json()) as {
        data?: { OriginalTrackUrl?: string; url?: string; manifest?: string };
      };
      const url = trackData?.data?.OriginalTrackUrl ?? trackData?.data?.url;
      if (!url || !url.startsWith('http')) continue;

      return {
        url,
        title: first.title ?? title,
        artist: first.artist?.name ?? artist,
        durationSec: first.duration ?? 0,
        quality: 'LOSSLESS',
      };
    } catch {
      // try next mirror
    }
  }
  return null;
}
