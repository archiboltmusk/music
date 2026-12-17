import { getBridge } from '@/extension/bridge';
import { ranked, sharesArtist, withinSeconds, type MatchTarget } from '@/data/match/trackMatcher';
import { findInternetArchiveAudioCandidates } from '@/data/sources/freeSources';
import { proxied } from './media';
import { lengthSlackSec } from './store';

const FLACORA_KEY = 'bitchord.flacora.enabled.v1';
const FLACORA_SERVERS_KEY = 'bitchord.flacora.servers.v1';
const REQUEST_TIMEOUT_MS = 4_000;
const COOLDOWN_MS = 60_000;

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

export function getFlacoraServers(): string[] {
  try {
    const raw = localStorage.getItem(FLACORA_SERVERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return normalizeServers(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return [];
  }
}

export function setFlacoraServers(urls: string[]): void {
  try {
    const normalized = normalizeServers(urls);
    localStorage.setItem(FLACORA_SERVERS_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage errors
  }
}

function normalizeServers(urls: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      const canonical = `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      out.push(canonical);
    } catch {
      // ignore invalid URLs
    }
  }
  return out;
}

export interface FlacoraMatch {
  url: string;
  title: string;
  artist: string;
  durationSec: number;
  quality: 'HI_RES_LOSSLESS' | 'LOSSLESS';
}

const serverCooldownUntil = new Map<string, number>();

function combineSignal(signal: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; cleanup: () => void } {
  const anyFn = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  if (signal && typeof anyFn === 'function') {
    return { signal: anyFn([signal, AbortSignal.timeout(timeoutMs)]), cleanup: () => {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('TimeoutError', 'TimeoutError')), timeoutMs);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      controller.abort(signal.reason);
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

async function fetchJson(
  url: string,
  signal?: AbortSignal,
): Promise<{ status: number; data: unknown } | null> {
  if (signal?.aborted) return null;
  const bridge = getBridge();
  if (bridge) {
    let onAbort: (() => void) | undefined;
    try {
      const abortPromise = signal
        ? new Promise<never>((_, reject) => {
            onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
            signal.addEventListener('abort', onAbort, { once: true });
          })
        : null;
      const callPromise = bridge.call('addon.fetch', { url, auth: false }, { timeoutMs: REQUEST_TIMEOUT_MS });
      const res = abortPromise ? await Promise.race([callPromise, abortPromise]) : await callPromise;
      if (res.status < 200 || res.status >= 300) {
        return { status: res.status, data: null };
      }
      const data = res.body.trim() ? (JSON.parse(res.body) as unknown) : null;
      return { status: res.status, data };
    } catch {
      return null;
    } finally {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  const combined = combineSignal(signal, REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: combined.signal });
    if (!res.ok) return { status: res.status, data: null };
    const data = (await res.json()) as unknown;
    return { status: res.status, data };
  } catch {
    return null;
  } finally {
    combined.cleanup();
  }
}

interface ServerSearchItem {
  id: number | string;
  title?: string;
  artist?: { name?: string };
  duration?: number;
  audioQuality?: string;
}

async function queryConfiguredServer(
  base: string,
  query: string,
  target: MatchTarget,
  signal?: AbortSignal,
): Promise<FlacoraMatch | null> {
  if ((serverCooldownUntil.get(base) ?? 0) > Date.now()) return null;
  const searchResp = await fetchJson(`${base}/search/?s=${query}`, signal);
  if (!searchResp) return null;
  if (searchResp.status === 429 || searchResp.status === 403) {
    serverCooldownUntil.set(base, Date.now() + COOLDOWN_MS);
    return null;
  }
  if (searchResp.status < 200 || searchResp.status >= 300) return null;

  const items = ((searchResp.data as { data?: { items?: ServerSearchItem[] } } | null)?.data?.items ?? []).filter(
    (item): item is ServerSearchItem & { title: string } => Boolean(item?.id && item?.title),
  );
  if (!items.length) return null;

  const slack = lengthSlackSec();
  const candidates = items.map((item) => ({
    id: String(item.id),
    title: item.title,
    artist: item.artist?.name ?? '',
    album: null as string | null,
    durationSec: typeof item.duration === 'number' && Number.isFinite(item.duration) ? item.duration : 0,
    audioQuality: item.audioQuality ?? '',
  }));

  let ordered = ranked(candidates, target);
  if (target.artist?.trim()) {
    ordered = ordered.filter((c) => !c.artist || sharesArtist(target.artist!, c.artist));
  }
  if (target.durationSec != null && target.durationSec > 0) {
    ordered = ordered.filter((c) => c.durationSec <= 0 || withinSeconds(c, target, slack));
  }
  if (!ordered.length) return null;

  for (const candidate of ordered.slice(0, 2)) {
    if (signal?.aborted) return null;
    const trackResp = await fetchJson(
      `${base}/track/?id=${encodeURIComponent(candidate.id)}&quality=LOSSLESS`,
      signal,
    );
    if (!trackResp || trackResp.status < 200 || trackResp.status >= 300) continue;
    const trackData = trackResp.data as { data?: { OriginalTrackUrl?: string; url?: string; audioQuality?: string } } | null;
    const rawUrl = trackData?.data?.OriginalTrackUrl ?? trackData?.data?.url;
    if (!rawUrl || (!rawUrl.startsWith('https://') && !rawUrl.startsWith('http://'))) continue;

    const qualityTag = `${trackData?.data?.audioQuality ?? candidate.audioQuality}`.toUpperCase();
    const quality: FlacoraMatch['quality'] = qualityTag.includes('HI_RES') ? 'HI_RES_LOSSLESS' : 'LOSSLESS';

    return {
      url: proxied(rawUrl),
      title: candidate.title,
      artist: candidate.artist || target.artist || '',
      durationSec: candidate.durationSec,
      quality,
    };
  }

  return null;
}

async function queryInternetArchiveFlac(
  target: MatchTarget,
  signal?: AbortSignal,
): Promise<FlacoraMatch | null> {
  if (signal?.aborted) return null;
  try {
    const candidates = await findInternetArchiveAudioCandidates(target, Math.max(lengthSlackSec(), 15));
    if (signal?.aborted) return null;
    const flac = candidates.find((c) => c.codec === 'flac' && c.url.startsWith('http'));
    if (!flac) return null;
    return {
      url: proxied(flac.url),
      title: flac.title,
      artist: flac.artist,
      durationSec: flac.durationSec,
      quality: (flac.bitDepth ?? 16) >= 24 || (flac.sampleRateHz ?? 44100) > 48_000 ? 'HI_RES_LOSSLESS' : 'LOSSLESS',
    };
  } catch {
    return null;
  }
}

/**
 * Races user-configured lossless servers in parallel (with 60s cooldown on
 * rate-limited/forbidden endpoints, strict artist/title/duration matching, and
 * Electron bridge + media proxy routing), falling back to open-access
 * Internet Archive FLAC recordings when no configured server matches.
 */
export async function resolveFlacoraLossless(
  title: string,
  artist: string,
  signal?: AbortSignal,
): Promise<FlacoraMatch | null> {
  if (!getFlacoraEnabled()) return null;
  const trimmedTitle = title.trim();
  if (!trimmedTitle) return null;

  const target: MatchTarget = {
    title: trimmedTitle,
    artist: artist.trim() || undefined,
    album: null,
    durationSec: null,
  };
  const query = encodeURIComponent(`${trimmedTitle} ${artist}`.trim());
  const servers = getFlacoraServers();

  if (servers.length > 0) {
    try {
      return await Promise.any(
        servers.map(async (base) => {
          const match = await queryConfiguredServer(base, query, target, signal);
          if (!match) throw new Error('no match');
          return match;
        }),
      );
    } catch {
      // Fall through to open-access Internet Archive FLAC
    }
  }

  return queryInternetArchiveFlac(target, signal);
}
