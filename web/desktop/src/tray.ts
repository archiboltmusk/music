import { app, Menu, nativeImage, powerMonitor, Tray, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import { join } from 'node:path';
import type { AudioOutputDeviceInfo } from '@music/shared/bridge';
import { FileStorage } from './storage';
import { configSet } from './configStore';
import { listNativeAudioDevices, setDefaultNativeAudioDevice } from './nativeAudio';
import { isLyricsOverlayVisible, toggleLyricsOverlay } from './lyricsOverlay';
import { toggleTrayPopover, updateTrayPopover } from './trayPopover';
import {
  normalizeThumbarState,
  sameThumbarState,
  type ThumbarAction,
  type ThumbarPlaybackState,
} from './thumbar';

/**
 * Closing the window can keep BitChord running in the system tray (the menu
 * bar on macOS), still playing; the tray icon brings it back or quits. On by
 * default; the site's Settings page turns it off (web/app/src/desktop.ts).
 */

export interface DesktopSettings {
  closeToTray: boolean;
}

export interface TrayRichMetadata {
  title?: string | null;
  artist?: string | null;
  artworkUrl?: string | null;
  durationSec?: number;
  positionSec?: number;
  format?: string | null;
  outputDevice?: string | null;
  sampleRateHz?: number | null;
  mood?: string | null;
  automix?: boolean;
  lyricLine?: string | null;
}

const DEFAULTS: DesktopSettings = { closeToTray: true };

let store: FileStorage | null = null;
function settingsStore(): FileStorage {
  store ??= new FileStorage(join(app.getPath('userData'), 'bitchord-desktop.json'));
  return store;
}

export async function desktopSettings(): Promise<DesktopSettings> {
  const stored = (await settingsStore().get('settings')).settings as Partial<DesktopSettings> | undefined;
  return { ...DEFAULTS, ...stored };
}

let current: DesktopSettings = { ...DEFAULTS };
/** The settings as last read, for the window's close handler (which can't wait). */
export const settingsNow = () => current;

export function flushDesktopSettings(): void {
  store?.flush();
}

// ---- The tray icon & macOS Dock playback menu --------------------------------

let tray: Tray | null = null;
let quitting = false;
let playbackState: ThumbarPlaybackState = {
  hasTrack: false,
  playing: false,
  hasNext: false,
  shuffle: false,
  repeat: 'off',
};
let richMeta: TrayRichMetadata = {};
let cachedOutputDevices: AudioOutputDeviceInfo[] = [];
let activeGetWindow: (() => BrowserWindow | null) | null = null;
let activeCreateWindow: (() => void) | null = null;

/** Set once the app is really quitting, so the close handler lets the window go. */
export const isQuitting = () => quitting;
const letGo = () => {
  quitting = true;
};
app.on('before-quit', letGo);
// A hidden window that refused to close would hold up shutting down or logging off.
app.whenReady().then(() => powerMonitor.on('shutdown', letGo));
export const onSessionEnd = letGo;

/** tray.png, with tray@2x.png and tray@3x.png picked up for high-density screens. */
const trayImage = () => nativeImage.createFromPath(join(__dirname, '..', 'build', 'tray.png'));

function showWindow(window: BrowserWindow | null, create: () => void): void {
  if (!window || window.isDestroyed()) return create();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function sendPlaybackAction(getWindow: () => BrowserWindow | null, action: ThumbarAction): void {
  const win = getWindow();
  if (!win || win.isDestroyed()) return;
  win.webContents.send('bitchord-playback:thumbar-action', action);
}

function sendDeepLinkAction(getWindow: () => BrowserWindow | null, action: { type: string; value?: string }): void {
  const win = getWindow();
  if (!win || win.isDestroyed()) return;
  win.webContents.send('bitchord-desktop:deep-link', action);
}

const MOOD_PRESETS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'auto', label: 'Auto (Adaptive)' },
  { id: 'focus', label: 'Focus' },
  { id: 'chill', label: 'Chill' },
  { id: 'energy', label: 'Energy' },
  { id: 'late-night', label: 'Late Night' },
];

function nowPlayingHeaderItems(): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  if (richMeta.title) {
    const label = richMeta.artist ? `♫ ${richMeta.title} — ${richMeta.artist}` : `♫ ${richMeta.title}`;
    items.push({ label: label.slice(0, 58), enabled: false });
  }
  if (richMeta.lyricLine) {
    items.push({ label: `“${richMeta.lyricLine.trim()}”`.slice(0, 58), enabled: false });
  }
  if (richMeta.format) {
    items.push({ label: `Format: ${richMeta.format}`.slice(0, 58), enabled: false });
  }
  if (richMeta.outputDevice) {
    const rate = richMeta.sampleRateHz ? ` · ${Math.round(richMeta.sampleRateHz / 100) / 10} kHz` : '';
    items.push({ label: `Output: ${richMeta.outputDevice}${rate}`, enabled: false });
  }
  if (items.length > 0) items.push({ type: 'separator' });
  return items;
}

function outputDeviceSubmenu(getWindow: () => BrowserWindow | null): MenuItemConstructorOptions {
  const devices = cachedOutputDevices;
  const submenu: MenuItemConstructorOptions[] = devices.length
    ? devices.map((d) => ({
        label: d.deviceName,
        type: 'radio' as const,
        checked: Boolean(d.isDefault || (richMeta.outputDevice && d.deviceName === richMeta.outputDevice)),
        click: () => {
          void setDefaultNativeAudioDevice(d.deviceId).then((status) => {
            richMeta = {
              ...richMeta,
              outputDevice: status.deviceName,
              sampleRateHz: status.nominalSampleRateHz || null,
            };
            void refreshTrayOutputDevices(getWindow);
            sendDeepLinkAction(getWindow, { type: 'refreshAudioDevice' });
          });
        },
      }))
    : [{ label: richMeta.outputDevice || 'System Default', enabled: false }];
  return {
    label: 'Output Device',
    submenu,
  };
}

function playbackMenuItems(getWindow: () => BrowserWindow | null): MenuItemConstructorOptions[] {
  const repeatLabel =
    playbackState.repeat === 'one' ? 'Repeat: One' : playbackState.repeat === 'all' ? 'Repeat: All' : 'Repeat: Off';
  return [
    ...nowPlayingHeaderItems(),
    {
      label: playbackState.playing ? 'Pause' : 'Play',
      enabled: playbackState.hasTrack,
      click: () => sendPlaybackAction(getWindow, 'togglePlay'),
    },
    {
      label: 'Previous',
      enabled: playbackState.hasTrack,
      click: () => sendPlaybackAction(getWindow, 'previous'),
    },
    {
      label: 'Next',
      enabled: playbackState.hasNext,
      click: () => sendPlaybackAction(getWindow, 'next'),
    },
    { type: 'separator' },
    {
      label: richMeta.automix ? 'AutoMix: On' : 'AutoMix: Off',
      click: () => sendDeepLinkAction(getWindow, { type: 'toggleAutomix' }),
    },
    {
      label: 'Mood',
      submenu: MOOD_PRESETS.map((m) => ({
        label: m.label,
        type: 'radio' as const,
        checked: (richMeta.mood ?? 'auto') === m.id,
        click: () => sendDeepLinkAction(getWindow, { type: 'setMood', value: m.id }),
      })),
    },
    ...(process.platform === 'darwin' ? [outputDeviceSubmenu(getWindow)] : []),
    {
      label: isLyricsOverlayVisible() ? 'Hide Mini-Lyrics (⌘⇧L)' : 'Show Mini-Lyrics (⌘⇧L)',
      click: () => {
        toggleLyricsOverlay();
        if (tray && activeCreateWindow) tray.setContextMenu(buildTrayMenu(getWindow, activeCreateWindow));
        syncMacDockMenu(getWindow);
      },
    },
    { type: 'separator' },
    {
      label: playbackState.shuffle ? 'Shuffle: On' : 'Shuffle: Off',
      click: () => sendPlaybackAction(getWindow, 'toggleShuffle'),
    },
    {
      label: repeatLabel,
      click: () => sendPlaybackAction(getWindow, 'cycleRepeat'),
    },
  ];
}

function buildTrayMenu(getWindow: () => BrowserWindow | null, create: () => void): Menu {
  return Menu.buildFromTemplate([
    { label: 'Show Music', click: () => showWindow(getWindow(), create) },
    ...(process.platform === 'darwin'
      ? [{ type: 'separator' as const }, ...playbackMenuItems(getWindow)]
      : []),
    { type: 'separator' },
    { label: 'Quit Music', click: () => app.quit() },
  ]);
}

function syncMacDockMenu(getWindow: () => BrowserWindow | null): void {
  if (process.platform !== 'darwin' || !app.dock) return;
  app.dock.setMenu(Menu.buildFromTemplate(playbackMenuItems(getWindow)));
}

function buildTray(getWindow: () => BrowserWindow | null, create: () => void): Tray {
  const icon = new Tray(trayImage());
  icon.setToolTip('Music');
  if (process.platform === 'darwin') {
    icon.on('click', () => {
      void refreshTrayOutputDevices(getWindow);
      toggleTrayPopover(icon.getBounds(), {
        onPlaybackAction: (action) => sendPlaybackAction(getWindow, action),
        onToggleAutomix: () => sendDeepLinkAction(getWindow, { type: 'toggleAutomix' }),
        onToggleLyricsOverlay: () => {
          toggleLyricsOverlay();
          pushPopoverState();
          syncMacDockMenu(getWindow);
        },
        onSelectDevice: (deviceId) => {
          void setDefaultNativeAudioDevice(deviceId).then((status) => {
            richMeta = {
              ...richMeta,
              outputDevice: status.deviceName,
              sampleRateHz: status.nominalSampleRateHz || null,
            };
            void refreshTrayOutputDevices(getWindow);
            sendDeepLinkAction(getWindow, { type: 'refreshAudioDevice' });
          });
        },
        onShowWindow: () => showWindow(getWindow(), create),
        onQuit: () => app.quit(),
      });
    });
    icon.on('right-click', () => {
      void refreshTrayOutputDevices(getWindow);
      icon.popUpContextMenu(buildTrayMenu(getWindow, create));
    });
  } else {
    icon.setContextMenu(buildTrayMenu(getWindow, create));
    icon.on('click', () => showWindow(getWindow(), create));
  }
  return icon;
}

function pushPopoverState(): void {
  if (process.platform !== 'darwin') return;
  updateTrayPopover({
    playback: playbackState,
    meta: richMeta,
    devices: cachedOutputDevices,
    lyricsOverlayVisible: isLyricsOverlayVisible(),
  });
}

function syncTray(getWindow: () => BrowserWindow | null, create: () => void): void {
  if (current.closeToTray && !tray) tray = buildTray(getWindow, create);
  if (!current.closeToTray && tray) {
    tray.destroy();
    tray = null;
  }
}

function sameRichMeta(a: TrayRichMetadata, b: TrayRichMetadata): boolean {
  return (
    (a.title ?? null) === (b.title ?? null) &&
    (a.artist ?? null) === (b.artist ?? null) &&
    (a.artworkUrl ?? null) === (b.artworkUrl ?? null) &&
    Math.floor(a.positionSec ?? 0) === Math.floor(b.positionSec ?? 0) &&
    Math.floor(a.durationSec ?? 0) === Math.floor(b.durationSec ?? 0) &&
    (a.format ?? null) === (b.format ?? null) &&
    (a.outputDevice ?? null) === (b.outputDevice ?? null) &&
    (a.sampleRateHz ?? null) === (b.sampleRateHz ?? null) &&
    (a.mood ?? null) === (b.mood ?? null) &&
    Boolean(a.automix) === Boolean(b.automix) &&
    (a.lyricLine ?? null) === (b.lyricLine ?? null)
  );
}

async function refreshTrayOutputDevices(getWindow: () => BrowserWindow | null): Promise<void> {
  if (process.platform !== 'darwin') return;
  const devices = await listNativeAudioDevices();
  if (!devices.length) return;
  cachedOutputDevices = devices;
  if (tray && activeCreateWindow && process.platform !== 'darwin') {
    tray.setContextMenu(buildTrayMenu(getWindow, activeCreateWindow));
  }
  pushPopoverState();
  syncMacDockMenu(getWindow);
}

export function updateTrayPlayback(raw: unknown, meta?: TrayRichMetadata): void {
  if (process.platform !== 'darwin') return;
  const next = normalizeThumbarState(raw);
  const nextMeta = meta ?? richMeta;
  const stateChanged = Boolean(next && !sameThumbarState(playbackState, next));
  const metaChanged = !sameRichMeta(richMeta, nextMeta);
  if (!stateChanged && !metaChanged) return;
  if (next) playbackState = next;
  richMeta = nextMeta;
  if (tray && activeGetWindow && activeCreateWindow) {
    const trackLabel = richMeta.title
      ? `${richMeta.title}${richMeta.artist ? ` — ${richMeta.artist}` : ''}`
      : 'Music';
    const formatSuffix = richMeta.format ? ` · ${richMeta.format}` : '';
    tray.setToolTip(
      playbackState.playing
        ? `${trackLabel}${formatSuffix} (Playing)`
        : playbackState.hasTrack
          ? `${trackLabel}${formatSuffix} (Paused)`
          : 'Music',
    );
    if (process.platform === 'darwin' && app.dock) {
      app.dock.setMenu(
        Menu.buildFromTemplate([
          { label: `${trackLabel}${formatSuffix}`, enabled: false },
          { type: 'separator' },
          {
            label: playbackState.playing ? 'Pause' : 'Play',
            enabled: playbackState.hasTrack,
            click: () => sendPlaybackAction(activeGetWindow!, 'togglePlay'),
          },
          {
            label: 'Next',
            enabled: playbackState.hasNext,
            click: () => sendPlaybackAction(activeGetWindow!, 'next'),
          },
          {
            label: 'Previous',
            enabled: playbackState.hasTrack,
            click: () => sendPlaybackAction(activeGetWindow!, 'previous'),
          },
        ]),
      );
    }
    if (process.platform !== 'darwin') {
      tray.setContextMenu(buildTrayMenu(activeGetWindow, activeCreateWindow));
    }
  }
  pushPopoverState();
  if (activeGetWindow) syncMacDockMenu(activeGetWindow);
}

/**
 * Reads the settings, puts up the tray icon if they ask for it, and returns
 * the setter the page's Settings toggle calls.
 */
export async function setUpTray(
  getWindow: () => BrowserWindow | null,
  create: () => void,
): Promise<(change: Partial<DesktopSettings>) => Promise<DesktopSettings>> {
  activeGetWindow = getWindow;
  activeCreateWindow = create;
  current = await desktopSettings();
  syncTray(getWindow, create);
  syncMacDockMenu(getWindow);
  void refreshTrayOutputDevices(getWindow);
  return async (change) => {
    current = { ...current, ...(typeof change.closeToTray === 'boolean' && { closeToTray: change.closeToTray }) };
    await settingsStore().set({ settings: current });
    configSet({ desktop: current });
    syncTray(getWindow, create);
    return current;
  };
}

/**
 * The window's close: hidden instead when the tray keeps the app running.
 * The first time, Windows says where it went.
 */
export function closeToTray(window: BrowserWindow, event: Electron.Event): void {
  if (quitting || !current.closeToTray || !tray) return;
  event.preventDefault();
  window.hide();
  void (async () => {
    const seen = (await settingsStore().get('trayHintShown')).trayHintShown === true;
    if (seen || process.platform !== 'win32' || !tray) return;
    tray.displayBalloon({
      iconType: 'info',
      title: 'Music is still running',
      content: 'Playback keeps running. Click the tray icon to bring Music back, or right-click it to quit.',
    });
    await settingsStore().set({ trayHintShown: true });
  })();
}
