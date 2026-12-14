import { contextBridge, ipcRenderer } from 'electron';
import {
  BRIDGE_CHANNEL,
  errorResponse,
  isBridgeRequest,
  type BridgeEvent,
  type BridgeEventMessage,
} from '@bitchord/shared/bridge';

/**
 * The desktop app's half of the bridge's relay transport, the one the
 * Firefox extension's content script (web/extension/entrypoints/relay.content.ts)
 * provides: the page's window messages go to the main process over IPC, and
 * the answers and pushes come back as window messages. The page's own code
 * (detectExtension, relayBridge) is unchanged.
 *
 * It runs in an isolated world, so the page can't reach ipcRenderer.
 */

/**
 * Tells the site it's the desktop app (web/app/src/config.ts), so it doesn't
 * ask for the extension, and gives its Settings page the app's own settings
 * (web/app/src/desktop.ts).
 */
contextBridge.exposeInMainWorld('bitchordDesktop', {
  platform: process.platform,
  settings: {
    get: () => ipcRenderer.invoke('bitchord-desktop:settings'),
    set: (change: unknown) => ipcRenderer.invoke('bitchord-desktop:set-settings', change),
  },
  paths: {
    root: () => ipcRenderer.invoke('bitchord-app:get-root'),
  },
  auth: {
    importYtCookies: (cookieHeader: string) => ipcRenderer.invoke('bitchord-auth:import-yt-cookies', cookieHeader),
  },
  downloads: {
    save: (name: string, extension: string, bytes: Uint8Array) =>
      ipcRenderer.invoke('bitchord-downloads:save', name, extension, bytes),
    reveal: (path: string | null) => ipcRenderer.invoke('bitchord-downloads:reveal', path),
    saveToWatchSync: (name: string, extension: string, bytes: Uint8Array) =>
      ipcRenderer.invoke('bitchord-downloads:save-watch-sync', name, extension, bytes),
    revealWatchSync: () => ipcRenderer.invoke('bitchord-downloads:reveal-watch-sync'),
  },
  config: {
    get: () => ipcRenderer.invoke('bitchord-config:get'),
    set: (patch: unknown) => ipcRenderer.invoke('bitchord-config:set', patch),
  },
  playback: {
    get: () => ipcRenderer.invoke('bitchord-playback:get'),
    set: (state: unknown) => ipcRenderer.invoke('bitchord-playback:set', state),
    saveNow: (state: unknown) => ipcRenderer.send('bitchord-playback:save-now', state),
    updateThumbar: (state: {
      hasTrack: boolean;
      playing: boolean;
      hasNext: boolean;
      shuffle: boolean;
      repeat: 'off' | 'all' | 'one';
    }) => ipcRenderer.send('bitchord-playback:thumbar', state),
    updateNowPlaying: (meta: {
      title?: string | null;
      artist?: string | null;
      album?: string | null;
      artworkUrl?: string | null;
      durationSec?: number;
      positionSec?: number;
      playing: boolean;
      playbackRate?: number;
      format?: string | null;
      outputDevice?: string | null;
      sampleRateHz?: number | null;
      mood?: string | null;
      automix?: boolean;
    }) => ipcRenderer.send('bitchord-playback:now-playing', meta),
    onThumbarAction: (callback: (action: 'toggleShuffle' | 'previous' | 'togglePlay' | 'next' | 'cycleRepeat') => void) => {
      const handler = (_event: unknown, action: 'toggleShuffle' | 'previous' | 'togglePlay' | 'next' | 'cycleRepeat') =>
        callback(action);
      ipcRenderer.on('bitchord-playback:thumbar-action', handler);
      return () => ipcRenderer.removeListener('bitchord-playback:thumbar-action', handler);
    },
    onRemoteSeek: (callback: (positionSec: number) => void) => {
      const handler = (_event: unknown, positionSec: number) => callback(positionSec);
      ipcRenderer.on('bitchord-playback:remote-seek', handler);
      return () => ipcRenderer.removeListener('bitchord-playback:remote-seek', handler);
    },
  },
  power: {
    state: () => ipcRenderer.invoke('bitchord-power:state'),
    onChange: (callback: (state: { onBattery: boolean; hidden: boolean }) => void) => {
      const handler = (_event: unknown, value: { onBattery: boolean; hidden: boolean }) => callback(value);
      ipcRenderer.on('bitchord-desktop:power-state', handler);
      return () => ipcRenderer.removeListener('bitchord-desktop:power-state', handler);
    },
  },
  deepLinks: {
    onAction: (callback: (action: { type: string; value?: string }) => void) => {
      const handler = (_event: unknown, action: { type: string; value?: string }) => callback(action);
      ipcRenderer.on('bitchord-desktop:deep-link', handler);
      return () => ipcRenderer.removeListener('bitchord-desktop:deep-link', handler);
    },
  },
  localFolders: {
    list: () => ipcRenderer.invoke('bitchord-local-folders:list'),
    pickAndAdd: () => ipcRenderer.invoke('bitchord-local-folders:pick-add'),
    remove: (folderPath: string) => ipcRenderer.invoke('bitchord-local-folders:remove', folderPath),
    rescan: () => ipcRenderer.invoke('bitchord-local-folders:rescan'),
    onChanged: (callback: (state: unknown) => void) => {
      const handler = (_event: unknown, state: unknown) => callback(state);
      ipcRenderer.on('bitchord-local-folders:changed', handler);
      return () => ipcRenderer.removeListener('bitchord-local-folders:changed', handler);
    },
  },
  lyrics: {
    fetchWeb: (title: string, artist: string) => ipcRenderer.invoke('bitchord-lyrics:fetch-web', title, artist),
    toggleOverlay: () => ipcRenderer.invoke('bitchord-lyrics:toggle-overlay'),
    updateOverlay: (payload: {
      title?: string | null;
      artist?: string | null;
      currentLine?: string | null;
      nextLine?: string | null;
      playing?: boolean;
    }) => ipcRenderer.send('bitchord-lyrics:overlay-state', payload),
  },
  windowControls: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
  },
  window: {
    state: () => ipcRenderer.invoke('bitchord-window:state'),
    setFullScreen: (on: boolean) => ipcRenderer.invoke('bitchord-window:set-fullscreen', on),
    onStateChange: (callback: (state: { maximized: boolean; fullscreen: boolean }) => void) => {
      const handler = (_event: unknown, value: { maximized: boolean; fullscreen: boolean }) => callback(value);
      ipcRenderer.on('bitchord-desktop:window-state', handler);
      return () => ipcRenderer.removeListener('bitchord-desktop:window-state', handler);
    },
  },
});

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window || event.origin !== location.origin) return;
  if (!isBridgeRequest(event.data)) return;
  const request = event.data;
  ipcRenderer
    .invoke('bitchord-bridge:call', request)
    .then((response: unknown) => {
      if (response) window.postMessage(response, location.origin);
    })
    .catch((error: unknown) => window.postMessage(errorResponse(request.id, 'internal', String(error)), location.origin));
});

ipcRenderer.on('bitchord-bridge:event', (_event, payload: BridgeEvent) => {
  const message: BridgeEventMessage = { channel: BRIDGE_CHANNEL, direction: 'event', payload };
  window.postMessage(message, location.origin);
});

// macOS traffic lights remain always visible (managed by mainWindow in main.ts).
