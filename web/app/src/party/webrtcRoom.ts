import { create } from 'zustand';
import type { Track } from '@/data/music/types';
import { getPlayhead, partyPlayer, usePlayer } from '@/state/player';
import { ServerClock } from './clock';

export type P2PSyncMessage =
  | {
      type: 'play';
      videoId: string;
      title?: string;
      artist?: string;
      artworkUrl?: string | null;
      durationSec?: number | null;
      positionSec: number;
      sentAt: number;
      seq?: number;
    }
  | { type: 'pause'; positionSec: number; sentAt: number; seq?: number }
  | { type: 'seek'; positionSec: number; sentAt: number; seq?: number }
  | { type: 'ping'; t0: number }
  | { type: 'pong'; t0: number; hostNow: number }
  | { type: 'lock'; locked: boolean };

export interface P2PRoomHandle {
  send: (msg: P2PSyncMessage) => void;
  close: () => void;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const ICE_GATHER_TIMEOUT_MS = 4_000;
const DRIFT_SEEK_THRESHOLD_SEC = 1.2;

export function encodeSignal(desc: RTCSessionDescriptionInit | null): string {
  if (!desc) return '';
  const json = JSON.stringify(desc);
  if (typeof btoa === 'function') {
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return json;
}

export function decodeSignal(raw: string): RTCSessionDescriptionInit {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed) as RTCSessionDescriptionInit;
  }
  const b64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  if (typeof atob === 'function') {
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes)) as RTCSessionDescriptionInit;
  }
  return JSON.parse(trimmed) as RTCSessionDescriptionInit;
}

export function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = ICE_GATHER_TIMEOUT_MS): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pc.removeEventListener?.('icegatheringstatechange', onState);
      pc.removeEventListener?.('icecandidate', onCandidate);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const onCandidate = (ev: RTCPeerConnectionIceEvent) => {
      if (ev.candidate === null) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener?.('icegatheringstatechange', onState);
    pc.addEventListener?.('icecandidate', onCandidate);
  });
}

export function compensatedPositionSec(
  positionSec: number,
  sentAt: number,
  nowMs: number,
  clockOffsetMs: number,
): number {
  const elapsedSec = Math.max(0, (nowMs + clockOffsetMs - sentAt) / 1000);
  return Math.max(0, positionSec + Math.min(elapsedSec, 15));
}

export function shouldSeekForDrift(localSec: number, targetSec: number): boolean {
  return Math.abs(localSec - targetSec) > DRIFT_SEEK_THRESHOLD_SEC;
}

/**
 * Creates a peer-to-peer WebRTC host room, waits for ICE gathering,
 * and returns a compact offer code plus `completeHandshake(answerCode)`.
 */
export async function createHostRoom(
  onMessage: (msg: P2PSyncMessage) => void,
  onStateChange?: (state: RTCDataChannelState) => void,
): Promise<{
  offerSdp: string;
  completeHandshake: (answerSdp: string) => Promise<void>;
  handle: P2PRoomHandle;
}> {
  const pc = new RTCPeerConnection(ICE_SERVERS);
  const channel = pc.createDataChannel('music-sync', { ordered: true });

  channel.onopen = () => onStateChange?.(channel.readyState);
  channel.onclose = () => onStateChange?.(channel.readyState);
  channel.onmessage = (ev) => {
    try {
      onMessage(JSON.parse(String(ev.data)) as P2PSyncMessage);
    } catch {
      // Ignore malformed peer payloads.
    }
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await waitForIceGathering(pc);

  return {
    offerSdp: encodeSignal(pc.localDescription),
    completeHandshake: async (answerSdp: string) => {
      const desc = decodeSignal(answerSdp);
      await pc.setRemoteDescription(desc);
    },
    handle: {
      send: (msg) => {
        if (channel.readyState === 'open') {
          channel.send(JSON.stringify(msg));
        }
      },
      close: () => {
        channel.close();
        pc.close();
      },
    },
  };
}

/**
 * Joins a peer-to-peer WebRTC room from a host's offer code, waits for
 * ICE gathering, and returns the compact answer code to send back to the host.
 */
export async function joinGuestRoom(
  offerSdp: string,
  onMessage: (msg: P2PSyncMessage) => void,
  onStateChange?: (state: RTCDataChannelState) => void,
): Promise<{ answerSdp: string; handle: P2PRoomHandle }> {
  const pc = new RTCPeerConnection(ICE_SERVERS);
  let channel: RTCDataChannel | null = null;

  pc.ondatachannel = (ev) => {
    channel = ev.channel;
    channel.onopen = () => onStateChange?.(channel!.readyState);
    channel.onclose = () => onStateChange?.(channel!.readyState);
    channel.onmessage = (msgEv) => {
      try {
        onMessage(JSON.parse(String(msgEv.data)) as P2PSyncMessage);
      } catch {
        // Ignore malformed peer payloads.
      }
    };
  };

  await pc.setRemoteDescription(decodeSignal(offerSdp));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await waitForIceGathering(pc);

  return {
    answerSdp: encodeSignal(pc.localDescription),
    handle: {
      send: (msg) => {
        if (channel?.readyState === 'open') {
          channel.send(JSON.stringify(msg));
        }
      },
      close: () => {
        channel?.close();
        pc.close();
      },
    },
  };
}

// ---- Live P2P Room Store & Player Wiring -------------------------------------------

export interface P2PRoomState {
  role: 'idle' | 'host' | 'guest';
  status: 'idle' | 'creating' | 'awaiting-answer' | 'awaiting-host' | 'connected';
  offerCode: string;
  answerCode: string;
  locked: boolean;
  hasPin: boolean;
  roundTripMs: number;
  error: string | null;
}

const INITIAL_P2P: P2PRoomState = {
  role: 'idle',
  status: 'idle',
  offerCode: '',
  answerCode: '',
  locked: false,
  hasPin: false,
  roundTripMs: 0,
  error: null,
};

export const useP2PRoom = create<P2PRoomState>()(() => INITIAL_P2P);

let activeHandle: P2PRoomHandle | null = null;
let completeHostFn: ((answer: string) => Promise<void>) | null = null;
let unsubPlayer: (() => void) | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let applyingRemote = false;
let seqCounter = 0;
let eventPin: string | null = null;
const p2pClock = new ServerClock();

function handleIncomingP2P(msg: P2PSyncMessage): void {
  const room = useP2PRoom.getState();
  if (msg.type === 'ping') {
    activeHandle?.send({ type: 'pong', t0: msg.t0, hostNow: Date.now() });
    return;
  }
  if (msg.type === 'pong') {
    p2pClock.record(msg.t0, msg.hostNow, Date.now());
    useP2PRoom.setState({ roundTripMs: p2pClock.roundTripMs });
    return;
  }
  if (msg.type === 'lock') {
    useP2PRoom.setState({ locked: msg.locked });
    return;
  }
  if (room.role === 'host' && room.locked) return;

  const offset = room.role === 'guest' && p2pClock.offsetMs !== null ? p2pClock.offsetMs : 0;
  applyingRemote = true;
  try {
    const player = usePlayer.getState();
    const localSec = getPlayhead()?.sec ?? 0;
    if (msg.type === 'play') {
      const targetSec = compensatedPositionSec(msg.positionSec, msg.sentAt, Date.now(), offset);
      if (player.nowPlaying?.videoId !== msg.videoId) {
        const track: Track = {
          videoId: msg.videoId,
          title: msg.title || msg.videoId,
          artists: msg.artist ? [{ name: msg.artist, id: null }] : [],
          album: null,
          durationSec: msg.durationSec ?? null,
          explicit: false,
          thumbnail: msg.artworkUrl ?? null,
          index: null,
          plays: null,
        };
        void partyPlayer.load([track], ['user'], 0, targetSec, true);
      } else {
        if (shouldSeekForDrift(localSec, targetSec)) partyPlayer.seekTo(targetSec);
        partyPlayer.play();
      }
    } else if (msg.type === 'pause') {
      if (shouldSeekForDrift(localSec, msg.positionSec)) partyPlayer.seekTo(msg.positionSec);
      partyPlayer.pause();
    } else if (msg.type === 'seek') {
      const targetSec = compensatedPositionSec(msg.positionSec, msg.sentAt, Date.now(), offset);
      partyPlayer.seekTo(targetSec);
    }
  } finally {
    setTimeout(() => {
      applyingRemote = false;
    }, 50);
  }
}

function attachPlayerBroadcast(): void {
  unsubPlayer?.();
  let lastVideoId = usePlayer.getState().nowPlaying?.videoId ?? null;
  let lastStatus = usePlayer.getState().status;
  let lastDeck = usePlayer.getState().deck;

  unsubPlayer = usePlayer.subscribe((s) => {
    if (applyingRemote || !activeHandle) return;
    const room = useP2PRoom.getState();
    if (room.status !== 'connected') return;
    if (room.role === 'guest' && room.locked) return;

    const vid = s.nowPlaying?.videoId ?? null;
    const pos = getPlayhead()?.sec ?? 0;
    const playing = s.status === 'playing' || s.status === 'buffering';
    const wasPlaying = lastStatus === 'playing' || lastStatus === 'buffering';

    if (vid && (vid !== lastVideoId || (playing && !wasPlaying))) {
      activeHandle.send({
        type: 'play',
        videoId: vid,
        title: s.nowPlaying?.title,
        artist: s.nowPlaying?.artist,
        artworkUrl: s.nowPlaying?.artworkUrl ?? null,
        durationSec: s.nowPlaying?.durationSec ?? null,
        positionSec: pos,
        sentAt: Date.now(),
        seq: ++seqCounter,
      });
    } else if (!playing && wasPlaying) {
      activeHandle.send({
        type: 'pause',
        positionSec: pos,
        sentAt: Date.now(),
        seq: ++seqCounter,
      });
    } else if (s.deck !== lastDeck && vid === lastVideoId) {
      activeHandle.send({
        type: 'seek',
        positionSec: pos,
        sentAt: Date.now(),
        seq: ++seqCounter,
      });
    }

    lastVideoId = vid;
    lastStatus = s.status;
    lastDeck = s.deck;
  });
}

function broadcastCurrentState(): void {
  const s = usePlayer.getState();
  const vid = s.nowPlaying?.videoId;
  if (!vid || !activeHandle) return;
  const pos = getPlayhead()?.sec ?? 0;
  if (s.status === 'playing' || s.status === 'buffering') {
    activeHandle.send({
      type: 'play',
      videoId: vid,
      title: s.nowPlaying?.title,
      artist: s.nowPlaying?.artist,
      artworkUrl: s.nowPlaying?.artworkUrl ?? null,
      durationSec: s.nowPlaying?.durationSec ?? null,
      positionSec: pos,
      sentAt: Date.now(),
      seq: ++seqCounter,
    });
  }
}

export async function startP2PHost(): Promise<void> {
  leaveP2PRoom();
  useP2PRoom.setState({ ...INITIAL_P2P, role: 'host', status: 'creating' });
  try {
    const room = await createHostRoom(handleIncomingP2P, (state) => {
      if (state === 'open') {
        useP2PRoom.setState({ status: 'connected', error: null });
        attachPlayerBroadcast();
        broadcastCurrentState();
        if (useP2PRoom.getState().locked) activeHandle?.send({ type: 'lock', locked: true });
      } else if (state === 'closed') {
        leaveP2PRoom();
      }
    });
    activeHandle = room.handle;
    completeHostFn = room.completeHandshake;
    useP2PRoom.setState({ status: 'awaiting-answer', offerCode: room.offerSdp });
  } catch (err) {
    useP2PRoom.setState({ ...INITIAL_P2P, error: err instanceof Error ? err.message : String(err) });
  }
}

export async function completeP2PHost(answerCode: string): Promise<void> {
  if (!completeHostFn) return;
  try {
    await completeHostFn(answerCode);
  } catch (err) {
    useP2PRoom.setState({ error: err instanceof Error ? err.message : 'Invalid answer code' });
  }
}

export async function joinP2PRoom(offerCode: string): Promise<void> {
  leaveP2PRoom();
  p2pClock.reset();
  useP2PRoom.setState({ ...INITIAL_P2P, role: 'guest', status: 'creating' });
  try {
    const room = await joinGuestRoom(offerCode, handleIncomingP2P, (state) => {
      if (state === 'open') {
        useP2PRoom.setState({ status: 'connected', error: null });
        attachPlayerBroadcast();
        activeHandle?.send({ type: 'ping', t0: Date.now() });
        pingTimer = setInterval(() => activeHandle?.send({ type: 'ping', t0: Date.now() }), 5_000);
      } else if (state === 'closed') {
        leaveP2PRoom();
      }
    });
    activeHandle = room.handle;
    useP2PRoom.setState({ status: 'awaiting-host', answerCode: room.answerSdp });
  } catch (err) {
    useP2PRoom.setState({ ...INITIAL_P2P, error: err instanceof Error ? err.message : 'Invalid offer code' });
  }
}

export function setP2PLocked(locked: boolean, pin?: string): boolean {
  const normalizedPin = pin?.trim() ?? '';
  if (locked) {
    eventPin = normalizedPin.length > 0 ? normalizedPin : null;
    const player = usePlayer.getState();
    player.setAutomix(true);
    player.setLoudnessNormalization(true);
    useP2PRoom.setState({ locked: true, hasPin: eventPin !== null, error: null });
    if (useP2PRoom.getState().role === 'host') {
      activeHandle?.send({ type: 'lock', locked: true });
    }
    return true;
  }

  if (eventPin !== null && normalizedPin !== eventPin) {
    useP2PRoom.setState({ error: 'Incorrect Event Lock PIN' });
    return false;
  }
  eventPin = null;
  useP2PRoom.setState({ locked: false, hasPin: false, error: null });
  if (useP2PRoom.getState().role === 'host') {
    activeHandle?.send({ type: 'lock', locked: false });
  }
  return true;
}

export function leaveP2PRoom(): void {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  unsubPlayer?.();
  unsubPlayer = null;
  activeHandle?.close();
  activeHandle = null;
  completeHostFn = null;
  eventPin = null;
  p2pClock.reset();
  useP2PRoom.setState(INITIAL_P2P);
}
