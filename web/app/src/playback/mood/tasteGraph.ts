import type { Track } from '@/data/music/types';
import { recordMoodFeedback } from './moodEngine';
import { useScrobbling } from '@/playback/scrobbling';

const WARMUP_STORAGE_KEY = 'bitchord:taste-warmup-at';
const WARMUP_TTL_MS = 6 * 60 * 60_000;
const NETWORK_TIMEOUT_MS = 3500;

async function fetchJson<T>(url: string, headers?: Record<string, string>): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function importListenBrainzHistory(): Promise<number> {
  const { listenbrainzEnabled, listenbrainzToken } = useScrobbling.getState();
  const token = listenbrainzToken.trim();
  if (!listenbrainzEnabled || !token) return 0;

  const valid = await fetchJson<{ valid?: boolean; user_name?: string }>(
    'https://api.listenbrainz.org/1/validate-token',
    { Authorization: `Token ${token}` },
  );
  const username = valid?.valid ? valid.user_name : null;
  if (!username) return 0;

  const listens = await fetchJson<{
    payload?: {
      listens?: Array<{
        listened_at?: number;
        track_metadata?: {
          track_name?: string;
          artist_name?: string;
          release_name?: string;
          additional_info?: { duration_ms?: number };
        };
      }>;
    };
  }>(`https://api.listenbrainz.org/1/user/${encodeURIComponent(username)}/listens?count=25`);

  let count = 0;
  for (const item of listens?.payload?.listens ?? []) {
    const meta = item.track_metadata;
    if (!meta?.track_name || !meta?.artist_name) continue;
    const track: Track = {
      videoId: `lb:${meta.artist_name.toLowerCase()}:${meta.track_name.toLowerCase()}`,
      title: meta.track_name,
      artists: [{ name: meta.artist_name, id: null }],
      album: meta.release_name ? { name: meta.release_name, id: null } : null,
      durationSec: meta.additional_info?.duration_ms ? Math.round(meta.additional_info.duration_ms / 1000) : null,
      explicit: false,
      thumbnail: null,
      index: null,
      plays: null,
    };
    const at = item.listened_at ? new Date(item.listened_at * 1000) : new Date();
    recordMoodFeedback(track, 'complete', at);
    count++;
  }
  return count;
}

async function importYouTubeHistory(): Promise<number> {
  try {
    const api = (await import('@/data/music/api')) as {
      fetchHistory?: () => Promise<{ sections?: Array<{ tracks?: Array<Parameters<typeof recordMoodFeedback>[0]> }> }>;
    };
    if (!api.fetchHistory) return 0;
    const history = await Promise.race([
      api.fetchHistory(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS)),
    ]);
    if (!history) return 0;
    let count = 0;
    for (const section of history.sections ?? []) {
      for (const track of section.tracks ?? []) {
        if (!track.videoId || !track.title) continue;
        recordMoodFeedback(track, 'complete');
        count++;
        if (count >= 25) return count;
      }
    }
    return count;
  } catch {
    return 0;
  }
}

export async function warmTasteGraph(): Promise<number> {
  if (typeof localStorage === 'undefined') return 0;
  const last = Number(localStorage.getItem(WARMUP_STORAGE_KEY) ?? '0');
  if (Number.isFinite(last) && Date.now() - last < WARMUP_TTL_MS) return 0;
  localStorage.setItem(WARMUP_STORAGE_KEY, String(Date.now()));
  const [lbCount, ytCount] = await Promise.all([importListenBrainzHistory(), importYouTubeHistory()]);
  return lbCount + ytCount;
}

export function startTasteGraphWarmup(): () => void {
  if (typeof window === 'undefined') return () => {};
  const timer = window.setTimeout(() => {
    void warmTasteGraph();
  }, 4_000);
  return () => window.clearTimeout(timer);
}
