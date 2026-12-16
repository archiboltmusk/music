import { app } from 'electron';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  errorResponse,
  okResponse,
  type AudioHardwareStatus,
  type AudioOutputDeviceInfo,
  type AudioTransportType,
  type BridgeRequest,
  type BridgeResponse,
  type NativePlaybackState,
} from '@music/shared/bridge';

interface HelperStatus {
  supported: boolean;
  deviceId: number;
  deviceName: string;
  transportType?: AudioTransportType;
  isBluetooth?: boolean;
  isAirPods?: boolean;
  nominalSampleRateHz: number;
  supportedSampleRates: number[];
  hogPid: number;
  isExclusiveByUs: boolean;
  volume: number | null;
  error?: string | null;
}

interface HelperResponse {
  id?: number | null;
  ok: boolean;
  status: HelperStatus;
  devices?: AudioOutputDeviceInfo[];
  playback?: NativePlaybackState | null;
}

interface HelperRemoteEvent {
  event: 'remoteCommand';
  action: 'play' | 'pause' | 'togglePlay' | 'next' | 'previous' | 'seek';
  positionSec?: number;
}

interface HelperPlaybackStateEvent {
  event: 'playbackState';
  state: NativePlaybackState;
}

interface HelperPlaybackEndedEvent {
  event: 'playbackEnded';
  url: string;
}

interface HelperDeviceChangedEvent {
  event: 'deviceChanged';
  status: HelperStatus;
}

type HelperAsyncEvent =
  | HelperRemoteEvent
  | HelperPlaybackStateEvent
  | HelperPlaybackEndedEvent
  | HelperDeviceChangedEvent;

export interface NativeNowPlayingPayload {
  title: string;
  artist?: string;
  album?: string;
  artworkUrl?: string | null;
  durationSec?: number;
  positionSec?: number;
  playing: boolean;
  playbackRate?: number;
}

const UNSUPPORTED_STATUS: AudioHardwareStatus = {
  supported: false,
  platform: process.platform,
  deviceId: 0,
  deviceName: 'System Default',
  transportType: 'unknown',
  isBluetooth: false,
  isAirPods: false,
  nominalSampleRateHz: 0,
  supportedSampleRates: [],
  exclusiveMode: false,
  hardwareVolume: null,
  error: process.platform === 'darwin' ? 'CoreAudio helper unavailable' : 'Only supported on macOS',
};

const DEFAULT_PLAYBACK_STATE: NativePlaybackState = {
  active: false,
  playing: false,
  positionSec: 0,
  durationSec: 0,
  sampleRateHz: 0,
  channels: 2,
  bitExact: false,
  eqEnabled: false,
  decoder: 'none',
  error: null,
};

let remoteCommandHandler: ((event: HelperRemoteEvent) => void) | null = null;
export function setNativeRemoteCommandHandler(handler: ((event: HelperRemoteEvent) => void) | null): void {
  remoteCommandHandler = handler;
}

let playbackEventHandler: ((event: HelperPlaybackStateEvent | HelperPlaybackEndedEvent) => void) | null = null;
export function setNativePlaybackEventHandler(
  handler: ((event: HelperPlaybackStateEvent | HelperPlaybackEndedEvent) => void) | null,
): void {
  playbackEventHandler = handler;
}

let deviceChangeHandler: ((status: AudioHardwareStatus) => void) | null = null;
export function setNativeDeviceChangeHandler(handler: ((status: AudioHardwareStatus) => void) | null): void {
  deviceChangeHandler = handler;
}

function helperBinaryPath(): string | null {
  if (process.platform !== 'darwin') return null;
  const local = join(__dirname, 'MusicAudioHelper');
  const unpacked = local.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  if (unpacked !== local && existsSync(unpacked)) return unpacked;
  if (existsSync(local)) return local;
  return null;
}

function mapStatus(raw: HelperStatus): AudioHardwareStatus {
  return {
    supported: Boolean(raw.supported),
    platform: process.platform,
    deviceId: raw.deviceId ?? 0,
    deviceName: raw.deviceName || 'System Default',
    transportType: raw.transportType ?? 'unknown',
    isBluetooth: Boolean(raw.isBluetooth),
    isAirPods: Boolean(raw.isAirPods),
    nominalSampleRateHz: raw.nominalSampleRateHz ?? 0,
    supportedSampleRates: Array.isArray(raw.supportedSampleRates) ? raw.supportedSampleRates : [],
    exclusiveMode: Boolean(raw.isExclusiveByUs),
    hardwareVolume: typeof raw.volume === 'number' ? raw.volume : null,
    error: raw.error ?? null,
  };
}

type HelperDaemon = ChildProcessByStdio<Writable, Readable, null>;

let daemon: HelperDaemon | null = null;
let stdoutBuffer = '';
let nextCmdId = 1;
const pending = new Map<
  number,
  { resolve: (res: HelperResponse) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
>();

function ensureDaemon(): HelperDaemon | null {
  if (daemon && !daemon.killed && daemon.exitCode === null) return daemon;
  const bin = helperBinaryPath();
  if (!bin) return null;

  const child = spawn(bin, ['--daemon'], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  stdoutBuffer = '';

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdoutBuffer += chunk;
    let idx: number;
    while ((idx = stdoutBuffer.indexOf('\n')) >= 0) {
      const line = stdoutBuffer.slice(0, idx).trim();
      stdoutBuffer = stdoutBuffer.slice(idx + 1);
      if (!line) continue;
      try {
        const parsed = JSON.parse(line) as HelperResponse | HelperAsyncEvent;
        if ('event' in parsed) {
          if (parsed.event === 'remoteCommand') {
            remoteCommandHandler?.(parsed);
          } else if (parsed.event === 'playbackState' || parsed.event === 'playbackEnded') {
            playbackEventHandler?.(parsed);
          } else if (parsed.event === 'deviceChanged') {
            deviceChangeHandler?.(mapStatus(parsed.status));
          }
          continue;
        }
        const resp = parsed as HelperResponse;
        if (typeof resp.id === 'number') {
          const entry = pending.get(resp.id);
          if (entry) {
            clearTimeout(entry.timer);
            pending.delete(resp.id);
            entry.resolve(resp);
          }
        }
      } catch {
        // Ignore malformed helper output.
      }
    }
  });

  child.on('exit', () => {
    if (daemon === child) daemon = null;
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('MusicAudioHelper exited'));
      pending.delete(id);
    }
  });

  child.on('error', (err) => {
    if (daemon === child) daemon = null;
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      pending.delete(id);
    }
  });

  daemon = child;
  return child;
}

async function sendRawCommand(payload: Record<string, unknown>): Promise<HelperResponse | null> {
  const child = ensureDaemon();
  if (!child) return null;

  const id = nextCmdId++;
  return new Promise<HelperResponse>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('CoreAudio helper timed out'));
    }, 4000);
    pending.set(id, { resolve, reject, timer });
    try {
      child.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
    } catch (err) {
      clearTimeout(timer);
      pending.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function sendCommand(payload: Record<string, unknown>): Promise<AudioHardwareStatus> {
  const resp = await sendRawCommand(payload);
  if (!resp) return UNSUPPORTED_STATUS;
  return mapStatus(resp.status);
}

export function updateNativeNowPlaying(payload: NativeNowPlayingPayload | null): void {
  if (process.platform !== 'darwin') return;
  const body = payload
    ? {
        cmd: 'nowPlaying',
        title: payload.title,
        artist: payload.artist ?? '',
        album: payload.album ?? '',
        artworkUrl: payload.artworkUrl ?? '',
        durationSec: payload.durationSec ?? 0,
        positionSec: payload.positionSec ?? 0,
        playing: payload.playing,
        playbackRate: payload.playbackRate ?? 1,
      }
    : { cmd: 'nowPlaying', title: '' };
  void sendRawCommand(body).catch(() => {});
}

export function isAudioRequest(request: BridgeRequest): boolean {
  return request.method.startsWith('audio.');
}

export async function handleAudioRequest(request: BridgeRequest): Promise<BridgeResponse> {
  try {
    switch (request.method) {
      case 'audio.status':
        return okResponse<'audio.status'>(request.id, await sendCommand({ cmd: 'status' }));
      case 'audio.listDevices': {
        const resp = await sendRawCommand({ cmd: 'listDevices' });
        return okResponse<'audio.listDevices'>(request.id, {
          devices: Array.isArray(resp?.devices) ? resp.devices : [],
        });
      }
      case 'audio.setDefaultDevice': {
        const { deviceId } = (request as BridgeRequest<'audio.setDefaultDevice'>).params;
        if (!Number.isFinite(deviceId) || deviceId <= 0) {
          return errorResponse(request.id, 'internal', 'Invalid deviceId');
        }
        return okResponse<'audio.setDefaultDevice'>(
          request.id,
          await sendCommand({ cmd: 'setDefaultDevice', deviceId }),
        );
      }
      case 'audio.setSampleRate': {
        const { sampleRateHz } = (request as BridgeRequest<'audio.setSampleRate'>).params;
        if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
          return errorResponse(request.id, 'internal', 'Invalid sampleRateHz');
        }
        return okResponse<'audio.setSampleRate'>(request.id, await sendCommand({ cmd: 'setRate', hz: sampleRateHz }));
      }
      case 'audio.setExclusiveMode': {
        const { enabled } = (request as BridgeRequest<'audio.setExclusiveMode'>).params;
        const enable = Boolean(enabled);
        if (!enable) {
          return okResponse<'audio.setExclusiveMode'>(request.id, await sendCommand({ cmd: 'setHog', enabled: false }));
        }
        const metrics = app.getAppMetrics();
        const audioProc = metrics.find(
          (m) =>
            m.type === 'Utility' &&
            (m.name?.toLowerCase().includes('audio') ||
              (m as { serviceName?: string }).serviceName?.toLowerCase().includes('audio')),
        );
        if (!audioProc?.pid) {
          return okResponse<'audio.setExclusiveMode'>(request.id, await sendCommand({ cmd: 'setHog', enabled: true }));
        }
        return okResponse<'audio.setExclusiveMode'>(
          request.id,
          await sendCommand({ cmd: 'setHog', enabled: true, pid: audioProc.pid }),
        );
      }
      case 'audio.setHardwareVolume': {
        const { volume } = (request as BridgeRequest<'audio.setHardwareVolume'>).params;
        if (!Number.isFinite(volume)) {
          return errorResponse(request.id, 'internal', 'Invalid volume');
        }
        return okResponse<'audio.setHardwareVolume'>(
          request.id,
          await sendCommand({ cmd: 'setVolume', volume: Math.max(0, Math.min(1, volume)) }),
        );
      }
      case 'audio.restore':
        return okResponse<'audio.restore'>(request.id, await sendCommand({ cmd: 'restore' }));
      case 'audio.restoreBluetoothStereo':
        return okResponse<'audio.restoreBluetoothStereo'>(request.id, await sendCommand({ cmd: 'restoreBluetoothStereo' }));
      case 'audio.playNative': {
        const p = (request as BridgeRequest<'audio.playNative'>).params;
        const resp = await sendRawCommand({
          cmd: 'playNative',
          url: p.url,
          hz: p.sampleRateHz,
          startSec: p.startSec,
          durationSec: p.durationSec,
          volume: p.volume,
          eqBands: p.eqBands,
          eqEnabled: p.eqEnabled,
        });
        return okResponse<'audio.playNative'>(request.id, resp?.playback ?? DEFAULT_PLAYBACK_STATE);
      }
      case 'audio.pauseNative': {
        const resp = await sendRawCommand({ cmd: 'pauseNative' });
        return okResponse<'audio.pauseNative'>(request.id, resp?.playback ?? DEFAULT_PLAYBACK_STATE);
      }
      case 'audio.resumeNative': {
        const resp = await sendRawCommand({ cmd: 'resumeNative' });
        return okResponse<'audio.resumeNative'>(request.id, resp?.playback ?? DEFAULT_PLAYBACK_STATE);
      }
      case 'audio.seekNative': {
        const { positionSec } = (request as BridgeRequest<'audio.seekNative'>).params;
        const resp = await sendRawCommand({ cmd: 'seekNative', positionSec });
        return okResponse<'audio.seekNative'>(request.id, resp?.playback ?? DEFAULT_PLAYBACK_STATE);
      }
      case 'audio.stopNative': {
        const resp = await sendRawCommand({ cmd: 'stopNative' });
        return okResponse<'audio.stopNative'>(request.id, resp?.playback ?? DEFAULT_PLAYBACK_STATE);
      }
      case 'audio.queueNextNative': {
        const { url, sampleRateHz, durationSec } = (request as BridgeRequest<'audio.queueNextNative'>).params;
        const resp = await sendRawCommand({ cmd: 'queueNextNative', nextUrl: url, nextHz: sampleRateHz, nextDurationSec: durationSec });
        return okResponse<'audio.queueNextNative'>(request.id, resp?.playback ?? DEFAULT_PLAYBACK_STATE);
      }
      case 'audio.playbackState': {
        const resp = await sendRawCommand({ cmd: 'playbackState' });
        return okResponse<'audio.playbackState'>(request.id, resp?.playback ?? DEFAULT_PLAYBACK_STATE);
      }
      case 'audio.setNativeEq': {
        const { eqBands, eqEnabled } = (request as BridgeRequest<'audio.setNativeEq'>).params;
        const resp = await sendRawCommand({ cmd: 'setNativeEq', eqBands, eqEnabled });
        return okResponse<'audio.setNativeEq'>(request.id, resp?.playback ?? DEFAULT_PLAYBACK_STATE);
      }
      case 'audio.setNativeVolume': {
        const { volume } = (request as BridgeRequest<'audio.setNativeVolume'>).params;
        const resp = await sendRawCommand({ cmd: 'setNativeVolume', volume });
        return okResponse<'audio.setNativeVolume'>(request.id, resp?.playback ?? DEFAULT_PLAYBACK_STATE);
      }
      default:
        return errorResponse(request.id, 'unsupported', `${request.method} is not supported`);
    }
  } catch (error) {
    return errorResponse(request.id, 'internal', error instanceof Error ? error.message : String(error));
  }
}

export async function listNativeAudioDevices(): Promise<AudioOutputDeviceInfo[]> {
  if (process.platform !== 'darwin') return [];
  try {
    const resp = await sendRawCommand({ cmd: 'listDevices' });
    return Array.isArray(resp?.devices) ? resp.devices : [];
  } catch {
    return [];
  }
}

export async function setDefaultNativeAudioDevice(deviceId: number): Promise<AudioHardwareStatus> {
  if (process.platform !== 'darwin' || !Number.isFinite(deviceId) || deviceId <= 0) return UNSUPPORTED_STATUS;
  try {
    return await sendCommand({ cmd: 'setDefaultDevice', deviceId });
  } catch {
    return UNSUPPORTED_STATUS;
  }
}

export function disposeNativeAudio(): void {
  if (!daemon) return;
  const child = daemon;
  daemon = null;
  try {
    child.stdin.write(`${JSON.stringify({ id: nextCmdId++, cmd: 'restore' })}\n`);
    child.stdin.end();
  } catch {
    try {
      child.kill();
    } catch {
      // Ignore already exited child.
    }
  }
}
