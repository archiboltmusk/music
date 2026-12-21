import type { SpotifyPlaylist, SpotifyTrack } from '@music/shared/bridge';
import { best, ranked } from '@/data/match/trackMatcher';
import { searchSongs } from '@/data/music/api';
import type { Track } from '@/data/music/types';
import { getBridge } from '@/extension/bridge';
import { isProviderCoolingDown, trackedProviderCall } from '@/lib/providerHealth';
import { getCachedMatch, putCachedMatch } from './matchCache';
import { candidateOf, pickMatch, pickOf, targetOf, type SpotifyMatch } from './spotifyMatch';

/**
 * Spotify through the extension (prompt §7.1): the library, a playlist's
 * tracks, and matching each one to its YouTube Music song. Ports
 * SpotifyLibrary.kt's paging and SpotifyImporter.matchTrack.
 */

export const LIKED_ID = 'liked';

function bridge() {
  const b = getBridge();
  if (!b) throw new Error('The BitChord extension is not installed');
  return b;
}

/** Every playlist in the library, Liked Songs first, however many pages it takes. */
export async function fetchSpotifyPlaylists(): Promise<SpotifyPlaylist[]> {
  const out: SpotifyPlaylist[] = [];
  for (let offset = 0; ; ) {
    const page = await bridge().call('spotify.playlists', { offset }, { timeoutMs: 30_000 });
    out.push(...page.items);
    offset += page.raw;
    if (page.raw === 0 || offset >= page.total) break;
  }
  return out;
}

export function fetchSpotifyPlaylistInfo(playlistId: string) {
  return bridge().call('spotify.playlist', { playlistId }, { timeoutMs: 30_000 });
}

/** Every track of a playlist; [onPage] gets the running list after each page, so a long one fills in. */
export async function fetchSpotifyTracks(playlistId: string, onPage: (soFar: SpotifyTrack[], total: number) => void): Promise<SpotifyTrack[]> {
  const out: SpotifyTrack[] = [];
  for (let offset = 0; ; ) {
    const page = await bridge().call('spotify.tracks', { playlistId, offset }, { timeoutMs: 30_000 });
    out.push(...page.items);
    offset += page.raw;
    onPage([...out], page.total);
    if (page.raw === 0 || offset >= page.total) break;
  }
  return out;
}

export { candidateOf, pendingTrack } from './spotifyMatch';

/** The search that stands for [track]: its title and artists. */
export function searchQuery(track: Pick<SpotifyTrack, 'title' | 'artist'>): string {
  return [track.title, track.artist].filter((s) => s.trim()).join(' ');
}

const matched = new Map<string, SpotifyMatch>();

/**
 * The YouTube Music song that is [track] (confident when the matcher accepts
 * one, guessed when it takes the search's first hit, missing when there are
 * none, or the user's own earlier review pick).
 */
export async function matchToYouTube(track: SpotifyTrack): Promise<SpotifyMatch> {
  const savedPick = pickOf(track.id);
  if (savedPick) return savedPick;
  if (matched.has(track.id)) return matched.get(track.id)!;
  const cached = await getCachedMatch(track.id);
  if (cached.hit) {
    const out: SpotifyMatch = cached.track ? { kind: 'confident', track: cached.track } : { kind: 'missing' };
    matched.set(track.id, out);
    return out;
  }
  if (isProviderCoolingDown('spotify:yt-match')) return { kind: 'missing' };
  const query = searchQuery(track);
  const candidates = await trackedProviderCall('spotify:yt-match', () => searchSongs(query));
  const out = pickMatch(candidates, targetOf(track));
  matched.set(track.id, out);
  if (out.kind === 'confident') {
    void putCachedMatch(track.id, { ...out.track, thumbnail: out.track.thumbnail ?? track.imageUrl });
  } else if (out.kind === 'missing') {
    void putCachedMatch(track.id, null);
  }
  return out;
}

/**
 * Songs to offer when reviewing [track]: ranked matches first, then the rest
 * of the search results in order (deduplicated by videoId).
 */
export async function reviewCandidates(query: string, track: SpotifyTrack): Promise<Track[]> {
  const hits = await searchSongs(query);
  const target = targetOf(track);
  const accepted = ranked(hits.map((t) => ({ ...candidateOf(t), track: t })), target).map((c) => c.track);
  const seen = new Set(accepted.map((t) => t.videoId));
  return [...accepted, ...hits.filter((t) => !seen.has(t.videoId))];
}

// ---- Canvas (SpotifyCanvas / DesktopSpotifyCanvas) ---------------------------------

const canvases = new Map<string, string | null>();

/**
 * The looping clip Spotify shows behind [track], or null. The Spotify
 * counterpart is found with the same matcher, so a cover or a remix never
 * lends its canvas to the original.
 */
export async function fetchCanvas(track: { videoId: string; title: string; artist: string; durationSec: number }): Promise<string | null> {
  if (canvases.has(track.videoId)) return canvases.get(track.videoId)!;
  const hits = await bridge().call('spotify.searchTracks', { query: `${track.title} ${track.artist}` }, { timeoutMs: 20_000 });
  const pick = best(
    hits.map((h) => ({
      title: h.title,
      artist: h.artist,
      durationSec: h.durationMs > 0 ? Math.round(h.durationMs / 1000) : null,
      album: h.album,
      id: h.id,
    })),
    { title: track.title, artist: track.artist, durationSec: track.durationSec > 0 ? Math.round(track.durationSec) : null },
  );
  const url = pick ? (await bridge().call('spotify.canvas', { trackId: pick.id }, { timeoutMs: 20_000 })).url : null;
  canvases.set(track.videoId, url);
  if (canvases.size > 200) canvases.delete(canvases.keys().next().value!);
  return url;
}

export type SpotifyFriendActivityStatus =
  | 'ready'
  | 'no_extension'
  | 'signed_out'
  | 'disconnected'
  | 'unsupported'
  | 'error';

export interface SpotifyFriendActivityResult {
  friends: import('@music/shared/bridge').SpotifyFriendActivity[];
  status: SpotifyFriendActivityStatus;
  problem: string | null;
}

let lastFriendActivityCache: {
  friends: import('@music/shared/bridge').SpotifyFriendActivity[];
  fetchedAt: number;
} | null = null;

/**
 * Live Spotify Friend Activity via the browser extension / desktop bridge.
 */
export async function fetchSpotifyFriendActivity(): Promise<SpotifyFriendActivityResult> {
  const b = getBridge();
  if (!b) return { friends: [], status: 'no_extension', problem: null };
  if (isProviderCoolingDown('spotify:buddylist')) {
    if (lastFriendActivityCache && Date.now() - lastFriendActivityCache.fetchedAt < 5 * 60_000) {
      return { friends: lastFriendActivityCache.friends, status: 'ready', problem: null };
    }
    return {
      friends: [],
      status: 'error',
      problem: 'Spotify friend activity is temporarily cooling down after repeated errors.',
    };
  }
  try {
    const friends = await trackedProviderCall('spotify:buddylist', () =>
      b.call('spotify.friendActivity', {}, { timeoutMs: 12_000 }),
    );
    lastFriendActivityCache = { friends, fetchedAt: Date.now() };
    return { friends, status: 'ready', problem: null };
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    const message = err instanceof Error ? err.message : String(err);
    if (/429|rate.?limit/i.test(message) && lastFriendActivityCache && Date.now() - lastFriendActivityCache.fetchedAt < 5 * 60_000) {
      return { friends: lastFriendActivityCache.friends, status: 'ready', problem: null };
    }
    if (code === 'unsupported') return { friends: [], status: 'unsupported', problem: message };
    if (code === 'unauthenticated') {
      if (/disconnected/i.test(message)) return { friends: [], status: 'disconnected', problem: message };
      return { friends: [], status: 'signed_out', problem: message };
    }
    return { friends: [], status: 'error', problem: message };
  }
}

export async function searchSpotifyUsers(query: string) {
  return trackedProviderCall('spotify:search-users', () =>
    bridge().call('spotify.searchUsers', { query }, { timeoutMs: 20_000 }),
  );
}

export async function fetchSpotifyUserProfile(userId: string) {
  return trackedProviderCall('spotify:user-profile', () =>
    bridge().call('spotify.userProfile', { userId }, { timeoutMs: 20_000 }),
  );
}

export async function fetchSpotifyUserConnections(userId: string, kind: 'followers' | 'following') {
  return trackedProviderCall(`spotify:user-${kind}`, () =>
    bridge().call('spotify.userConnections', { userId, kind }, { timeoutMs: 20_000 }),
  );
}

export async function setSpotifyFollowUser(userId: string, follow: boolean) {
  try {
    return await trackedProviderCall('spotify:follow-user', () =>
      bridge().call('spotify.setFollowUser', { userId, follow }, { timeoutMs: 15_000 }),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/429|rate.?limit/i.test(msg)) {
      throw new Error('Spotify is rate-limiting follow requests — wait a moment and try again.');
    }
    throw err;
  }
}

export function openInSpotifyUrl(kind: 'track' | 'user' | 'playlist', id: string): string {
  return `https://open.spotify.com/${kind}/${encodeURIComponent(id)}`;
}
