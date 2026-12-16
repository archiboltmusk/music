import { useEffect, useRef } from 'react';
import { fetchLastPlayedFromYouTube } from '@/data/music/api';
import type { Track } from '@/data/music/types';
import { desktop, type SavedPlayback } from '@/desktop';
import { useYtAuth, ytAuthSnapshot } from '@/extension/useYtAuth';
import { queryClient } from '@/lib/queryClient';
import { useLyricsOverrides } from '@/lyrics/localOverrides';
import { isGap, line } from '@/lyrics/model';
type Line = ReturnType<typeof line>;
import type { LyricsResult } from '@/lyrics/repository';
import { applyOffsetToLines } from '@/lyrics/syncSynthesis';
import { downloadTrackOffline } from '@/playback/download';
import { initOfflineCache, isTrackOffline, useOfflineCache } from '@/playback/offlineCache';
import type { QueueSource } from '@/playback/queue/timeline';
import { trackLog } from '@/playback/trackLog';
import { getAudio, getAudioPipelineRuntime, getPlayhead, isApplyingPrefetch, prefetchRestoredTrack, refreshHardwareAudioStatus, restoreLastPlayback, usePlayer } from '@/state/player';
import { toast } from '@/state/toast';

const SAVE_INTERVAL_MS = 5_000;
const RESYNC_MIN_INTERVAL_MS = 5_000;
const RECENT_SOURCE: QueueSource = { title: 'Recently Played', type: 'other' };

export interface ResumeChoice {
  track: Track;
  positionSec: number;
  source?: QueueSource | null;
}

/**
 * Chooses the track to display on the miniplayer when signed in to YouTube:
 * - Uses YouTube's latest played track on that account.
 * - Keeps the local saved position if it matches the exact same track/account.
 * - Falls back to local config/playback.json if YouTube history has no track.
 */
export function chooseSignedInResume(
  ytTrack: Track | null,
  localSaved: SavedPlayback | null,
  activeAccountId: string | null,
): ResumeChoice | null {
  const localMatchesAccount =
    localSaved !== null && (localSaved.accountId === activeAccountId || localSaved.accountId === null);

  if (ytTrack) {
    const sameTrack = localMatchesAccount && localSaved.track.videoId === ytTrack.videoId;
    return {
      track: {
        ...ytTrack,
        durationSec: ytTrack.durationSec ?? (sameTrack ? localSaved.track.durationSec : null),
        thumbnail: ytTrack.thumbnail ?? (sameTrack ? localSaved.track.thumbnail : null),
      },
      positionSec: sameTrack ? localSaved.positionSec : 0,
      source: sameTrack ? localSaved.source : RECENT_SOURCE,
    };
  }

  if (localMatchesAccount) {
    return {
      track: localSaved.track,
      positionSec: localSaved.positionSec,
      source: localSaved.source,
    };
  }

  return null;
}

function capturePlaybackSnapshot(): SavedPlayback | null {
  const { queue, index, nowPlaying } = usePlayer.getState();
  if (!nowPlaying) return null;
  const entry = queue[index];
  const baseTrack = entry?.track.videoId === nowPlaying.videoId ? entry.track : null;
  const track: Track = baseTrack
    ? {
        ...baseTrack,
        title: baseTrack.title || nowPlaying.title,
        thumbnail: baseTrack.thumbnail ?? nowPlaying.artworkUrl,
        durationSec: baseTrack.durationSec ?? (nowPlaying.durationSec > 0 ? nowPlaying.durationSec : null),
      }
    : {
        videoId: nowPlaying.videoId,
        title: nowPlaying.title,
        artists: nowPlaying.artist ? [{ name: nowPlaying.artist, id: null }] : [],
        album: null,
        durationSec: nowPlaying.durationSec > 0 ? nowPlaying.durationSec : null,
        explicit: false,
        thumbnail: nowPlaying.artworkUrl,
        index: null,
        plays: null,
      };
  const playhead = getPlayhead();
  const positionSec = playhead ? Math.max(0, playhead.sec) : 0;
  const durationSec = nowPlaying.durationSec > 0 ? nowPlaying.durationSec : (track.durationSec ?? 0);
  const auth = ytAuthSnapshot();
  const accountId = auth.signedIn && auth.active ? auth.active.id : 'anonymous';
  return {
    accountId,
    track,
    positionSec,
    durationSec,
    source: entry?.source ?? null,
    savedAt: Date.now(),
  };
}

/**
 * Desktop-only track sync & persistence:
 * 1. Immediately shows the last song from config/playback.json on the miniplayer
 *    so startup never waits on the network.
 * 2. Saves the playing/paused track to config/playback.json during playback and
 *    before close.
 * 3. When signed in, fetches the latest track from YouTube Music history on
 *    launch and when returning from tray/background, updating the miniplayer
 *    and config/playback.json if a newer track was played on another device.
 */
function getCachedLyricsLines(videoId: string): Line[] {
  const overrides = useLyricsOverrides.getState();
  const tapped = overrides.tapped[videoId];
  const custom = overrides.custom[videoId];
  let lines: Line[] = [];
  let synced = false;

  if (tapped && tapped.lines.length > 0) {
    lines = tapped.lines.map((t) => line(t.timeMs, t.text));
    synced = true;
  } else if (custom) {
    lines = custom.lines;
    synced = custom.synced;
  } else {
    const cached = queryClient.getQueriesData<LyricsResult | null>({ queryKey: ['lyrics', videoId] });
    for (const [, data] of cached) {
      if (data && data.lines.length > 0) {
        lines = data.lines;
        synced = data.synced;
        break;
      }
    }
  }

  const offsetMs = overrides.offsets[videoId] ?? 0;
  if (offsetMs !== 0 && synced) {
    lines = applyOffsetToLines(lines, offsetMs);
  }
  return lines;
}

export function useDesktopPlaybackSync(): void {
  const authStatus = useYtAuth();
  const authReady = authStatus.state !== 'checking';
  const signedIn = authStatus.state === 'ready' && authStatus.auth.signedIn;
  const activeId = signedIn ? (authStatus.auth.active?.id ?? null) : null;
  const autoCachedIdsRef = useRef<Set<string>>(new Set());

  const syncedKeyRef = useRef<string | null>(null);
  const restoredVideoRef = useRef<string | null>(null);
  const restoringRef = useRef(false);
  const lastYtVideoRef = useRef<string | null>(null);
  const lastYtSyncAtRef = useRef<number>(0);
  const userInteractedRef = useRef(false);
  const localSavedRef = useRef<SavedPlayback | null>(null);
  const lastTrayLyricRef = useRef<string | null>(null);

  const applyRestore = (choice: ResumeChoice, replace: boolean): boolean => {
    const previousRestored = restoredVideoRef.current;
    restoredVideoRef.current = choice.track.videoId;
    restoringRef.current = true;
    try {
      if (!restoreLastPlayback({ ...choice, replace })) {
        restoredVideoRef.current = previousRestored;
        return false;
      }
      return true;
    } finally {
      restoringRef.current = false;
    }
  };

  // Immediate local restore + playback persistence (runs at mount without waiting for auth/network).
  useEffect(() => {
    const playbackApi = desktop?.playback;
    if (!playbackApi) return;

    let cancelled = false;
    void playbackApi
      .get()
      .then((localSaved) => {
        localSavedRef.current = localSaved;
        if (cancelled || !localSaved || userInteractedRef.current || usePlayer.getState().nowPlaying !== null) return;
        applyRestore(
          {
            track: localSaved.track,
            positionSec: localSaved.positionSec,
            source: localSaved.source,
          },
          false,
        );
      })
      .catch(() => {});

    const push = () => {
      if (!userInteractedRef.current) return;
      const snapshot = capturePlaybackSnapshot();
      if (snapshot) void playbackApi.set(snapshot);
    };
    const saveNow = () => {
      if (!userInteractedRef.current) return;
      const snapshot = capturePlaybackSnapshot();
      if (snapshot) playbackApi.saveNow(snapshot);
    };

    let boundAudio: HTMLAudioElement | null = null;
    const bindAudioSeek = () => {
      const audio = getAudio();
      if (audio === boundAudio) return;
      boundAudio?.removeEventListener('seeked', push);
      boundAudio = audio;
      boundAudio?.addEventListener('seeked', push);
    };
    bindAudioSeek();

    const unsub = usePlayer.subscribe((state, prev) => {
      bindAudioSeek();
      if (isApplyingPrefetch()) {
        if (state.nowPlaying && !userInteractedRef.current) restoredVideoRef.current = state.nowPlaying.videoId;
        return;
      }
      if (restoringRef.current) return;
      if (
        state.status === 'playing' ||
        state.status === 'loading' ||
        state.deck !== prev.deck ||
        (state.nowPlaying && state.nowPlaying.videoId !== restoredVideoRef.current)
      ) {
        userInteractedRef.current = true;
      }
      if (
        state.nowPlaying?.videoId !== prev.nowPlaying?.videoId ||
        state.status !== prev.status ||
        state.deck !== prev.deck
      ) {
        push();
      }
    });

    const timer = setInterval(() => {
      const playerState = usePlayer.getState();
      if (playerState.status === 'playing') {
        push();
        const np = playerState.nowPlaying;
        const playhead = getPlayhead();
        const cacheState = useOfflineCache.getState();
        if (
          np &&
          playhead &&
          playhead.sec >= 12 &&
          cacheState.autoCacheEnabled &&
          cacheState.cacheLimitMb > 0 &&
          !np.videoId.startsWith('local:') &&
          !isTrackOffline(np.videoId) &&
          !autoCachedIdsRef.current.has(np.videoId)
        ) {
          const entry = playerState.queue[playerState.index]?.track;
          if (entry && entry.videoId === np.videoId) {
            autoCachedIdsRef.current.add(np.videoId);
            void downloadTrackOffline(entry);
          }
        }
      }
    }, SAVE_INTERVAL_MS);

    void initOfflineCache();

    const onHide = () => {
      if (document.visibilityState === 'hidden') saveNow();
    };
    window.addEventListener('beforeunload', saveNow);
    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', onHide);

    return () => {
      cancelled = true;
      saveNow();
      unsub();
      boundAudio?.removeEventListener('seeked', push);
      clearInterval(timer);
      window.removeEventListener('beforeunload', saveNow);
      window.removeEventListener('pagehide', saveNow);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);

  // Windows taskbar thumbnail preview controls, macOS MediaPlayer Now Playing, deep links, and power saver.
  useEffect(() => {
    const playbackApi = desktop?.playback;
    if (!playbackApi?.updateThumbar || !playbackApi?.onThumbarAction) return;

    const pushThumbar = () => {
      const s = usePlayer.getState();
      const playing = s.status === 'playing' || s.status === 'buffering';
      playbackApi.updateThumbar?.({
        hasTrack: s.nowPlaying !== null,
        playing,
        hasNext: s.index + 1 < s.queue.length || s.repeat !== 'off' || (s.autoplay && s.index >= 0),
        shuffle: s.shuffle,
        repeat: s.repeat,
      });
      const playhead = getPlayhead();
      const rt = getAudioPipelineRuntime();
      playbackApi.updateNowPlaying?.({
        title: s.nowPlaying?.title ?? null,
        artist: s.nowPlaying?.artist ?? null,
        artworkUrl: s.nowPlaying?.artworkUrl ?? null,
        durationSec: s.nowPlaying?.durationSec ?? 0,
        positionSec: playhead?.sec ?? 0,
        playing,
        playbackRate: s.playbackSpeed,
        format: s.nowPlaying?.format ?? null,
        outputDevice: rt.hardwareDeviceName,
        sampleRateHz: rt.hardwareSampleRateHz,
        mood: s.mood,
        automix: s.automix,
        lyricLine: lastTrayLyricRef.current,
      });
    };

    pushThumbar();
    const unsubPlayer = usePlayer.subscribe((s, prev) => {
      if (
        (s.nowPlaying !== null) !== (prev.nowPlaying !== null) ||
        s.nowPlaying?.videoId !== prev.nowPlaying?.videoId ||
        s.nowPlaying?.format !== prev.nowPlaying?.format ||
        s.nowPlaying?.streamInfo !== prev.nowPlaying?.streamInfo ||
        s.status !== prev.status ||
        s.index !== prev.index ||
        s.queue.length !== prev.queue.length ||
        s.repeat !== prev.repeat ||
        s.shuffle !== prev.shuffle ||
        s.autoplay !== prev.autoplay ||
        s.mood !== prev.mood ||
        s.automix !== prev.automix
      ) {
        pushThumbar();
      }
    });

    const unsubAction = playbackApi.onThumbarAction((action) => {
      const { toggleShuffle, previous, togglePlay, next, cycleRepeat } = usePlayer.getState();
      if (action === 'toggleShuffle') toggleShuffle();
      else if (action === 'previous') previous();
      else if (action === 'togglePlay') togglePlay();
      else if (action === 'next') next();
      else if (action === 'cycleRepeat') cycleRepeat();
    });

    const unsubSeek = playbackApi.onRemoteSeek?.((positionSec) => {
      usePlayer.getState().seek(positionSec);
    });

    const unsubDeepLink = desktop?.deepLinks?.onAction((action) => {
      const player = usePlayer.getState();
      if (action.type === 'togglePlay') player.togglePlay();
      else if (action.type === 'next') player.next();
      else if (action.type === 'previous') player.previous();
      else if (action.type === 'toggleAutomix') player.setAutomix(!player.automix);
      else if (action.type === 'toggleBitPerfect') {
        const nextVal = !player.bitPerfectMode;
        player.setBitPerfectMode(nextVal);
        toast(nextVal ? 'Bit-Perfect Direct Mode: On' : 'Bit-Perfect Direct Mode: Off');
      } else if (action.type === 'toggleLike') {
        const likeBtn = document.querySelector<HTMLButtonElement>(
          'button[aria-label*="Like" i], button[aria-label*="Unlike" i], button[aria-label*="Favorite" i]',
        );
        likeBtn?.click();
      } else if (action.type === 'refreshAudioDevice') {
        void player.setOutputDeviceId('default');
        void refreshHardwareAudioStatus();
      }
      else if (action.type === 'lastfmAuthToken' && action.value) {
        void import('@/playback/scrobbling').then(async ({ lastfmGetWebSession, useScrobbling }) => {
          const sc = useScrobbling.getState();
          if (!sc.lastfmApiKey || !sc.lastfmApiSecret) {
            toast('Enter your Last.fm API Key and Secret in Settings first');
            return;
          }
          try {
            const session = await lastfmGetWebSession(sc.lastfmApiKey, sc.lastfmApiSecret, action.value!);
            sc.setLastfmCredentials({ lastfmSessionKey: session.key, lastfmUsername: session.name });
            sc.setLastfmEnabled(true);
            toast(`Connected Last.fm as ${session.name}`);
          } catch (err) {
            toast(err instanceof Error ? err.message : 'Last.fm web sign-in failed');
          }
        });
      } else if (action.type === 'setMood' && action.value) {
        player.setMood(action.value as typeof player.mood);
      } else if (action.type === 'search' && action.value) {
        window.history.pushState({}, '', `/search?q=${encodeURIComponent(action.value)}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      } else if (action.type === 'quickSearch') {
        if (window.location.pathname !== '/search') {
          window.history.pushState({}, '', '/search');
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
        window.setTimeout(() => {
          const input = document.querySelector<HTMLInputElement>(
            'input[type="search"], input[placeholder*="Search" i], input[aria-label*="Search" i]',
          );
          input?.focus();
          input?.select();
        }, 60);
      }
    });

    const pushOverlay = () => {
      const updateOverlay = desktop?.lyrics?.updateOverlay;
      if (!updateOverlay) return;
      const s = usePlayer.getState();
      const np = s.nowPlaying;
      const playing = s.status === 'playing' || s.status === 'buffering';
      if (!np) {
        updateOverlay({ title: null, artist: null, currentLine: null, nextLine: null, playing: false });
        return;
      }
      const lines = getCachedLyricsLines(np.videoId).filter((l) => !isGap(l) && l.text.trim());
      const posMs = Math.max(0, (getPlayhead()?.sec ?? 0) * 1000);
      let activeIdx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]!.timeMs <= posMs) activeIdx = i;
        else break;
      }
      const currentLine = activeIdx >= 0 ? lines[activeIdx]!.text : (lines[0]?.text ?? null);
      const nextLine = activeIdx >= 0 && activeIdx + 1 < lines.length ? lines[activeIdx + 1]!.text : (activeIdx < 0 && lines.length > 1 ? lines[1]!.text : null);
      if (currentLine !== lastTrayLyricRef.current) {
        lastTrayLyricRef.current = currentLine;
        pushThumbar();
      }
      updateOverlay({
        title: np.title,
        artist: np.artist,
        currentLine,
        nextLine,
        playing,
      });
    };
    pushOverlay();
    const overlayTimer = setInterval(pushOverlay, 300);

    const applyPowerState = (state: { onBattery: boolean; hidden: boolean } | null | undefined) => {
      if (!state) return;
      document.documentElement.dataset.powerSaver = state.onBattery && state.hidden ? '1' : '0';
    };
    void desktop?.power?.state().then(applyPowerState).catch(() => {});
    const unsubPower = desktop?.power?.onChange(applyPowerState);

    return () => {
      clearInterval(overlayTimer);
      unsubPlayer();
      unsubAction();
      unsubSeek?.();
      unsubDeepLink?.();
      unsubPower?.();
    };
  }, []);

  // Fast YouTube track sync + background audio prefetch when auth/extension is ready.
  useEffect(() => {
    const playbackApi = desktop?.playback;
    if (!playbackApi || !authReady) return;

    if (!signedIn) {
      if (!userInteractedRef.current && usePlayer.getState().nowPlaying !== null) {
        void prefetchRestoredTrack();
      }
      return;
    }

    const key = `yt:${activeId ?? 'unknown'}`;
    let cancelled = false;

    const cacheSyncedTrack = (track: Track) => {
      const next: SavedPlayback = {
        accountId: activeId,
        track,
        positionSec: 0,
        durationSec: track.durationSec ?? 0,
        source: RECENT_SOURCE,
        savedAt: Date.now(),
      };
      localSavedRef.current = next;
      void playbackApi.set(next);
    };

    const syncFromYouTube = async (isInitial: boolean) => {
      const now = Date.now();
      if (!isInitial && now - lastYtSyncAtRef.current < RESYNC_MIN_INTERVAL_MS) return;
      lastYtSyncAtRef.current = now;

      const [localSaved, ytTrack] = await Promise.all([
        localSavedRef.current !== null ? Promise.resolve(localSavedRef.current) : playbackApi.get().catch(() => null),
        fetchLastPlayedFromYouTube().catch((error: unknown) => {
          trackLog.w(`sync: failed reading YouTube history: ${String(error)}`);
          return null;
        }),
      ]);
      if (cancelled) return;
      if (localSaved) localSavedRef.current = localSaved;

      const player = usePlayer.getState();
      if (player.status === 'playing' || player.status === 'loading') return;

      if (isInitial) {
        syncedKeyRef.current = key;
        const currentVideoId = player.nowPlaying?.videoId ?? null;
        if (!ytTrack) {
          if (currentVideoId !== null && !userInteractedRef.current) void prefetchRestoredTrack();
          return;
        }
        lastYtVideoRef.current = ytTrack.videoId;
        if (currentVideoId === ytTrack.videoId) {
          void prefetchRestoredTrack();
          return;
        }
        if (userInteractedRef.current || (currentVideoId !== null && restoredVideoRef.current === null)) return;

        const choice = chooseSignedInResume(ytTrack, localSaved, activeId);
        if (choice && applyRestore(choice, currentVideoId !== null)) {
          cacheSyncedTrack(choice.track);
          void prefetchRestoredTrack();
        }
        return;
      }

      if (!ytTrack) return;
      const previousYtVideo = lastYtVideoRef.current;
      lastYtVideoRef.current = ytTrack.videoId;

      const currentVideoId = player.nowPlaying?.videoId ?? null;
      const ytChanged = previousYtVideo !== null && ytTrack.videoId !== previousYtVideo;
      if (currentVideoId === null || (ytChanged && ytTrack.videoId !== currentVideoId)) {
        if (applyRestore({ track: ytTrack, positionSec: 0, source: RECENT_SOURCE }, currentVideoId !== null)) {
          cacheSyncedTrack(ytTrack);
          void prefetchRestoredTrack();
        }
      }
    };

    if (syncedKeyRef.current !== key) {
      void syncFromYouTube(true);
    }

    const onReturn = () => {
      if (document.visibilityState === 'visible') void syncFromYouTube(false);
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [authReady, signedIn, activeId]);
}
