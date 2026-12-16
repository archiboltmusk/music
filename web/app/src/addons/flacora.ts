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
  'https://api.monochrome.tf',
  'https://tidal.kinoplus.online',
  'https://hifi.p1nk.io',
];

const mirrorCooldownUntil = new Map<string, number>();

async function queryMirror(
  base: string,
  query: string,
  title: string,
  artist: string,
  signal?: AbortSignal,
): Promise<FlacoraMatch | null> {
  if ((mirrorCooldownUntil.get(base) ?? 0) > Date.now()) return null;
  try {
    const searchRes = await fetch(`${base}/search/?s=${query}`, {
      signal: signal ?? AbortSignal.timeout(3500),
    });
    if (!searchRes.ok) {
      if (searchRes.status === 429 || searchRes.status === 403) {
        mirrorCooldownUntil.set(base, Date.now() + 60_000);
      }
      return null;
    }
    const searchData = (await searchRes.json()) as {
      data?: { items?: Array<{ id: number; title?: string; artist?: { name?: string }; duration?: number }> };
    };
    const first = searchData?.data?.items?.[0];
    if (!first?.id) return null;

    const trackRes = await fetch(`${base}/track/?id=${first.id}&quality=LOSSLESS`, {
      signal: signal ?? AbortSignal.timeout(3500),
    });
    if (!trackRes.ok) return null;
    const trackData = (await trackRes.json()) as {
      data?: { OriginalTrackUrl?: string; url?: string };
    };
    const url = trackData?.data?.OriginalTrackUrl ?? trackData?.data?.url;
    if (!url || !url.startsWith('http')) return null;

    return {
      url,
      title: first.title ?? title,
      artist: first.artist?.name ?? artist,
      durationSec: first.duration ?? 0,
      quality: 'LOSSLESS',
    };
  } catch {
    return null;
  }
}

/**
 * Races Flacora-style public Tidal/Qobuz mirrors in parallel with automatic
 * 60s cooldown on rate-limited mirrors.
 */
export async function resolveFlacoraLossless(
  title: string,
  artist: string,
  signal?: AbortSignal,
): Promise<FlacoraMatch | null> {
  if (!getFlacoraEnabled()) return null;
  const query = encodeURIComponent(`${title} ${artist}`.trim());
  try {
    return await Promise.any(
      FLACORA_MIRRORS.map(async (base) => {
        const match = await queryMirror(base, query, title, artist, signal);
        if (!match) throw new Error('no match');
        return match;
      }),
    );
  } catch {
    return null;
  }
}
