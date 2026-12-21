// First: the `browser` global the extension's lib code expects.
import { chromeUserAgent, EXTENSION_ORIGIN, extensionStorage, setTabsHost } from './browserShim';

import { startLocalHiresAddonServer } from './hiresAddonServer';
import { resolveMagnetStream } from './torrentStream';
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, net, powerMonitor, powerSaveBlocker, protocol, screen, session, systemPreferences } from 'electron';
import { existsSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { errorResponse, isBridgeRequest, okResponse, type BridgeEvent, type BridgeRequest, type Capability } from '@music/shared/bridge';
import { handleAddonRequest, isAddonRequest, mediaScheme, serveAddonMedia } from './addons';
import { resolveYtDlpAudio } from './mediaFallback';
import { disposeNativeAudio, handleAudioRequest, isAudioRequest, setNativeDeviceChangeHandler, setNativePlaybackEventHandler, setNativeRemoteCommandHandler, updateNativeNowPlaying } from './nativeAudio';
import * as discord from '../../extension/lib/discord';
import { createCookieWatcher, createDispatcher } from '../../extension/lib/dispatch';
import { LYRIC_ORIGINS } from '../../extension/lib/lyricHosts';
import { installRules } from '../../extension/lib/rules';
import { installEngine, type RequestContext } from './dnr';
import { releaseMemoryWhileHidden } from './memory';
import { closeToTray, flushDesktopSettings, onSessionEnd, settingsNow, setUpTray, updateTrayPlayback } from './tray';
import { toggleFloatingMiniPlayer } from './trayPopover';
import { normalizeThumbarState, setUpThumbar, type ThumbarController } from './thumbar';
import { ensureAppFolders } from './appPaths';
import { revealDownload, revealWatchSync, saveDownload, saveWatchSyncTrack } from './downloads';
import { configFlush, configGet, configSet } from './configStore';
import { disposeWatchedFolders, initWatchedFolders, listWatchedFolderState, pickWatchedFolder, removeWatchedFolder, rescanWatchedFolders } from './localFolders';
import { disposeLyricsOverlay, toggleLyricsOverlay, updateLyricsOverlay, type LyricsOverlayPayload } from './lyricsOverlay';
import { playbackFlush, playbackGet, playbackSaveNow, playbackSet } from './playbackStore';
import { startConnectServer } from './connectServer';
import { fetchWebLyrics } from './webLyrics';
import { getWhisperStatus, transcribeAudioWithWhisper } from './whisper';
import { browserWindows, closeBrowserWindow, openBrowserWindow, openExternally, opensInApp } from './windows';


/**
 * BitChord's desktop app: the web player (web/app's build) in a window, with
 * the companion extension's work done here instead of in a browser
 * extension. The page finds it as it finds the Firefox extension, through
 * window messages (preload.ts relays them over IPC), so the site's code is
 * the same.
 */

const APP_SCHEME = 'app';
const APP_ORIGIN = `${APP_SCHEME}://bitchord`;
const DEV_ORIGIN = 'http://localhost:5173';
const DEV = process.argv.includes('--dev');
const PAGE_ORIGIN = DEV ? DEV_ORIGIN : APP_ORIGIN;

const RENDERER_DIR = join(__dirname, '..', 'renderer');

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
  },
  // Addon audio, fetched without an Origin (addons.ts).
  mediaScheme,
]);

// Sites see Chrome; Google's sign-in windows keep Electron's own agent (windows.ts).
app.userAgentFallback = chromeUserAgent();

// A music player works while it's behind other windows or in the tray. Left
// to itself, Chromium treats a window that isn't in front as backgrounded and
// runs it at a lower priority (on Windows 11, in efficiency mode): Automix's
// analysis of a song took 172 s instead of 70 s, and its memory stayed up
// for as long.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
// Allow Web Audio AudioContext to start/resume immediately on app launch without a user gesture.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// `gc()` for the page (web/app/src/lib/gc.ts): Automix lets go of ~90 MB
// decodes that an otherwise quiet music player can leave uncollected for
// minutes. Measured: 273 MB → 123 MB in the page's process.
app.commandLine.appendSwitch('js-flags', '--expose-gc');

if (!app.requestSingleInstanceLock()) app.quit();

let mainWindow: BrowserWindow | null = null;
let thumbar: ThumbarController | null = null;
let connectServer: ReturnType<typeof startConnectServer> | null = null;

const connectStatus: Record<string, unknown> = {
  hasTrack: false,
  playing: false,
  hasNext: false,
  shuffle: false,
  repeat: 'off',
  title: null,
  artist: null,
  album: null,
  artworkUrl: null,
  durationSec: 0,
  positionSec: 0,
  playbackRate: 1,
  format: null,
  outputDevice: null,
  sampleRateHz: null,
  mood: null,
  automix: false,
  lyricLine: null,
};

// ---- The site, from the app's own files ------------------------------------------

/** app://bitchord/<path> → renderer/<path>; anything that isn't a file is the SPA's index.html. */
function serveRenderer(): void {
  protocol.handle(APP_SCHEME, (request) => {
    const { pathname } = new URL(request.url);
    const relative = normalize(decodeURIComponent(pathname)).replace(/^[\\/]+/, '');
    let file = join(RENDERER_DIR, relative);
    if (!file.startsWith(RENDERER_DIR + sep) || !existsSync(file) || statSync(file).isDirectory()) {
      file = join(RENDERER_DIR, 'index.html');
    }
    return net.fetch(pathToFileURL(file).toString(), { bypassCustomProtocolHandlers: true });
  });
}

// ---- Header rules ----------------------------------------------------------------

const appHost = () => new URL(PAGE_ORIGIN).hostname;

/** `scheme://host[:port]`. Node's URL calls a custom scheme's origin "null", so it's built by hand. */
function originOf(url: string | undefined): string | null {
  try {
    const { protocol, host } = new URL(url ?? '');
    return `${protocol}//${host}`;
  } catch {
    return null;
  }
}

/** BitChord's Listen Together, friends, config, and presence API, on whichever server the user picked. */
const PARTY_PATH = /^\/(api\/(time|parties|presence|stats\/live|friends|config)|ws\/(parties|friends))(\/|$)/;

function isPartyRequest(request: RequestContext): boolean {
  if (request.own || request.initiator !== appHost()) return false;
  try {
    return PARTY_PATH.test(new URL(request.url).pathname);
  } catch {
    return false;
  }
}

const LYRIC_HOSTS = new Set<string>(LYRIC_ORIGINS);

/**
 * The page asking a lyric provider directly. Some answer only the origins they
 * list (BetterLyrics, PaxSenix), so from app:// they'd fail CORS and fall back
 * to the bridge, with an error in the console each time; their replies get
 * `Access-Control-Allow-Origin: *` instead. The requests carry no cookies.
 */
function isLyricRequest(request: RequestContext): boolean {
  if (request.own || request.initiator !== appHost()) return false;
  try {
    return LYRIC_HOSTS.has(new URL(request.url).origin);
  } catch {
    return false;
  }
}

function deleteHeader(headers: Record<string, unknown>, name: string): void {
  for (const key of Object.keys(headers)) if (key.toLowerCase() === name) delete headers[key];
}

function installHeaderRules(): void {
  installEngine(session.defaultSession, {
    isAppContents: (id) => id !== undefined && mainWindow !== null && !mainWindow.isDestroyed() && mainWindow.webContents.id === id,
    appHost,
    // The party server accepts the browser origins it lists and native
    // clients, which send no Origin. The desktop app is the latter, as the
    // Android app is; its replies then get the CORS headers the page needs.
    extraRequestHeaders(request, headers) {
      if (isPartyRequest(request)) deleteHeader(headers, 'origin');
    },
    extraResponseHeaders(request, headers) {
      if (isLyricRequest(request)) {
        deleteHeader(headers, 'access-control-allow-origin');
        headers['Access-Control-Allow-Origin'] = ['*'];
        return;
      }
      if (!isPartyRequest(request) || request.resourceType === 'webSocket') return;
      deleteHeader(headers, 'access-control-allow-origin');
      headers['Access-Control-Allow-Origin'] = ['*'];
      headers['Access-Control-Allow-Methods'] = ['GET, POST, OPTIONS'];
      headers['Access-Control-Allow-Headers'] = ['Content-Type, Authorization'];
    },
  });
  void installRules([APP_ORIGIN, DEV_ORIGIN]);
}

// ---- The bridge ------------------------------------------------------------------

const CAPABILITIES: Capability[] = [
  'yt',
  'yt.auth',
  'yt.stats',
  'addon',
  'lyrics',
  'spotify',
  ...(process.platform === 'darwin' ? (['audio'] as const) : []),
  ...(discord.AVAILABLE ? (['discord'] as const) : []),
];

function broadcast(event: BridgeEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('bitchord-bridge:event', event);
}

const dispatch = createDispatcher({
  version: __BRIDGE_VERSION__,
  browser: 'chromium',
  capabilities: CAPABILITIES,
  broadcast,
});

/** Only the app's own page, at its own origin, talks to the bridge. */
function fromPage(event: { sender: Electron.WebContents; senderFrame?: Electron.WebFrameMain | null }): boolean {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  return originOf(event.senderFrame?.url) === PAGE_ORIGIN;
}

function serveBridge(): void {
  ipcMain.handle('bitchord-bridge:call', async (event, message: unknown) => {
    if (!isBridgeRequest(message)) return null;
    if (!fromPage(event)) return errorResponse(message.id, 'forbidden', 'Only the BitChord page may use the bridge.');
    if (message.method === 'yt.resolveFallback') {
      const videoId = (message as BridgeRequest<'yt.resolveFallback'>).params?.videoId ?? '';
      return resolveYtDlpAudio(videoId)
        .then((res) => okResponse<'yt.resolveFallback'>(message.id, res))
        .catch((error: unknown) => errorResponse(message.id, 'internal', String(error)));
    }
    return (
      isAddonRequest(message)
        ? handleAddonRequest(message)
        : isAudioRequest(message)
          ? handleAudioRequest(message)
          : dispatch(message)
    ).catch((error: unknown) => errorResponse(message.id, 'internal', String(error)));
  });

  const onCookie = createCookieWatcher(broadcast);
  browser.cookies.onChanged.addListener(({ cookie }) => onCookie(cookie));

  discord.onDiscordState((data) => broadcast({ event: 'discord.state', data }));
  extensionStorage().onChanged((changes) => {
    if (!Object.keys(changes).some((key) => key.startsWith('discord.'))) return;
    void discord.discordState().then((data) => broadcast({ event: 'discord.state', data }));
  });

  setTabsHost({
    async open(url) {
      return openBrowserWindow(url, mainWindow).webContents.id;
    },
    list: browserWindows,
    close: closeBrowserWindow,
    async openExtensionPage(path) {
      // The extension's connect page asks for discord.com and then reads the
      // session; a desktop app has nothing to ask, so it goes straight on.
      if (path.startsWith('/discord.html')) {
        discord.connectFromTab(() => {}).catch((error: unknown) => console.warn('BitChord: connecting Discord failed', error));
        return;
      }
      console.warn(`BitChord: no desktop page for ${EXTENSION_ORIGIN}${path}`);
    },
  });
}

// ---- The window ------------------------------------------------------------------

interface SavedWindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

function loadWindowBounds(): SavedWindowBounds {
  const saved = configGet().windowBounds as Partial<SavedWindowBounds> | undefined;
  const width = typeof saved?.width === 'number' && saved.width >= 760 ? Math.round(saved.width) : 1280;
  const height = typeof saved?.height === 'number' && saved.height >= 560 ? Math.round(saved.height) : 820;
  if (typeof saved?.x === 'number' && typeof saved?.y === 'number') {
    const workArea = screen.getDisplayMatching({ x: saved.x, y: saved.y, width, height }).workArea;
    if (
      saved.x + width > workArea.x + 40 &&
      saved.x < workArea.x + workArea.width - 40 &&
      saved.y + height > workArea.y + 40 &&
      saved.y < workArea.y + workArea.height - 40
    ) {
      return { x: Math.round(saved.x), y: Math.round(saved.y), width, height, maximized: Boolean(saved.maximized) };
    }
  }
  return { width, height, maximized: Boolean(saved?.maximized) };
}

function saveWindowBounds(win: BrowserWindow): void {
  if (win.isDestroyed() || win.isFullScreen()) return;
  const maximized = win.isMaximized();
  const bounds = maximized ? win.getNormalBounds() : win.getBounds();
  configSet({
    windowBounds: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized,
    },
  });
}

let sleepBlockerId: number | null = null;

function syncPowerSaveBlocker(playing: boolean): void {
  if (playing && sleepBlockerId === null) {
    sleepBlockerId = powerSaveBlocker.start('prevent-app-suspension');
  } else if (!playing && sleepBlockerId !== null) {
    if (powerSaveBlocker.isStarted(sleepBlockerId)) powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
}

function createMainWindow(): void {
  const initialBounds = loadWindowBounds();
  mainWindow = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    ...(typeof initialBounds.x === 'number' && typeof initialBounds.y === 'number'
      ? { x: initialBounds.x, y: initialBounds.y }
      : {}),
    minWidth: 760,
    minHeight: 560,
    title: 'Music',
    show: false,
    backgroundColor: process.platform === 'darwin' ? '#00000000' : '#000000',
    autoHideMenuBar: true,
    frame: false,
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? {
          transparent: true,
          trafficLightPosition: { x: 22, y: 22 },
          vibrancy: 'under-window' as const,
          visualEffectState: 'active' as const,
        }
      : {}),
    icon: join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Playback keeps going, and its timers keep their pace, while minimised.
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  if (initialBounds.maximized) mainWindow.maximize();

  mainWindow.once('ready-to-show', () => {
    if (process.platform === 'darwin') mainWindow?.setWindowButtonVisibility(true);
    mainWindow?.show();
  });
  thumbar?.attach(mainWindow);

  let boundsTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleBoundsSave = () => {
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      boundsTimer = null;
      if (mainWindow) saveWindowBounds(mainWindow);
    }, 300);
  };
  mainWindow.on('resize', scheduleBoundsSave);
  mainWindow.on('move', scheduleBoundsSave);

  // Recover cleanly if the renderer crashes or hangs during heavy WASM/audio work.
  let recentCrashTimes: number[] = [];
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    const now = Date.now();
    recentCrashTimes = recentCrashTimes.filter((t) => now - t < 30_000);
    recentCrashTimes.push(now);
    console.error(`BitChord: renderer exited (${details.reason})`);
    if (recentCrashTimes.length <= 3 && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.reload();
    }
  });

  mainWindow.on('unresponsive', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    void dialog
      .showMessageBox(mainWindow, {
        type: 'warning',
        title: 'Music is not responding',
        message: 'The player stopped responding.',
        buttons: ['Reload', 'Wait'],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0 && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
      });
  });

  // Tell the page when the window enters or leaves OS full screen, so the
  // full-screen player can show or hide its own toggle accordingly.
  // The page needs both flags: a maximized window already fills the screen (so
  // the in-app full-screen button is redundant there), while OS full screen is
  // the state the button itself enters and exits.
  const broadcastWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('bitchord-desktop:window-state', {
      maximized: mainWindow.isMaximized(),
      fullscreen: mainWindow.isFullScreen(),
    });
  };
  mainWindow.on('enter-full-screen', broadcastWindowState);
  mainWindow.on('leave-full-screen', broadcastWindowState);
  mainWindow.on('maximize', broadcastWindowState);
  mainWindow.on('unmaximize', broadcastWindowState);

  // Sign-ins open in the app's own browser; every other link in the system's.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (opensInApp(url)) openBrowserWindow(url, mainWindow);
    else openExternally(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (originOf(url) === PAGE_ORIGIN) return;
    event.preventDefault();
    if (opensInApp(url)) openBrowserWindow(url, mainWindow);
    else openExternally(url);
  });

  // With the tray on, closing hides the window and the music keeps playing (tray.ts).
  mainWindow.on('close', (event) => mainWindow && closeToTray(mainWindow, event));
  // Windows: logging off or shutting down closes it for real.
  mainWindow.on('session-end', onSessionEnd);
  // Minimised or in the tray: the page goes to the background and lets go of memory.
  releaseMemoryWhileHidden(mainWindow);

  mainWindow.on('closed', () => {
    mainWindow = null;
    discord.allPagesClosed();
    // Sign-in windows don't outlive the player (macOS keeps the app itself running).
    for (const { id } of browserWindows()) closeBrowserWindow(id);
  });

  void mainWindow.loadURL(`${PAGE_ORIGIN}/`);
  if (DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
}

/** Brings the window back: from the tray, the dock, or launching BitChord again. */
function showMainWindow(): void {
  if (!mainWindow) return createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

let pendingDeepLink: { type: string; value?: string } | null = null;

function parseDeepLink(rawUrl: string): { type: string; value?: string } | null {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'bitchord:') return null;
    const action = (u.hostname || u.pathname.replace(/^\/+/, '')).toLowerCase();
    const path = u.pathname.replace(/^\/+/, '').toLowerCase();
    if (action === 'auth' && path === 'lastfm') {
      const token = u.searchParams.get('token') ?? '';
      return token ? { type: 'lastfmAuthToken', value: token } : null;
    }
    const mood = u.searchParams.get('mood');
    if (mood) return { type: 'setMood', value: mood };
    if (action === 'toggle' || action === 'play' || action === 'pause') return { type: 'togglePlay' };
    if (action === 'next') return { type: 'next' };
    if (action === 'previous' || action === 'prev') return { type: 'previous' };
    if (action === 'automix') return { type: 'toggleAutomix' };
    if (action === 'search') {
      const q = u.searchParams.get('q') ?? '';
      return q ? { type: 'search', value: q } : null;
    }
    return null;
  } catch {
    return null;
  }
}

function dispatchDeepLink(rawUrl: string): void {
  const parsed = parseDeepLink(rawUrl);
  if (!parsed) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bitchord-desktop:deep-link', parsed);
  } else {
    pendingDeepLink = parsed;
  }
}

app.setAsDefaultProtocolClient('bitchord');
app.on('open-url', (event, url) => {
  event.preventDefault();
  showMainWindow();
  dispatchDeepLink(url);
});

app.on('second-instance', (_event, argv) => {
  showMainWindow();
  const link = argv.find((arg) => arg.startsWith('bitchord://'));
  if (link) dispatchDeepLink(link);
});

/** The page's Settings → Desktop section (web/app/src/desktop.ts, through preload.ts). */
async function serveDesktopSettings(): Promise<void> {
  const update = await setUpTray(() => mainWindow, createMainWindow);
  ipcMain.handle('bitchord-desktop:settings', (event) => (fromPage(event) ? settingsNow() : null));
  ipcMain.handle('bitchord-desktop:set-settings', (event, change: unknown) =>
    fromPage(event) && change && typeof change === 'object' ? update(change) : null,
  );
}

function installMacMenu(): void {
  if (process.platform !== 'darwin') return;
  const sendPlayback = (action: 'toggleShuffle' | 'previous' | 'togglePlay' | 'next' | 'cycleRepeat') => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('bitchord-playback:thumbar-action', action);
    }
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          {
            label: 'Settings…',
            accelerator: 'CmdOrCtrl+,',
            click: () => {
              showMainWindow();
              void mainWindow?.loadURL(`${PAGE_ORIGIN}/settings`);
            },
          },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      { role: 'editMenu' },
      {
        label: 'Playback',
        submenu: [
          { label: 'Play / Pause', click: () => sendPlayback('togglePlay') },
          { label: 'Previous Track', accelerator: 'CmdOrCtrl+Left', click: () => sendPlayback('previous') },
          { label: 'Next Track', accelerator: 'CmdOrCtrl+Right', click: () => sendPlayback('next') },
          { type: 'separator' },
          { label: 'Toggle Shuffle', accelerator: 'CmdOrCtrl+Shift+S', click: () => sendPlayback('toggleShuffle') },
          { label: 'Cycle Repeat', accelerator: 'CmdOrCtrl+Shift+R', click: () => sendPlayback('cycleRepeat') },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'forceReload' },
          ...(DEV ? [{ role: 'toggleDevTools' as const }] : []),
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
      { role: 'windowMenu' },
    ]),
  );
}

app.whenReady().then(async () => {
  void startLocalHiresAddonServer().catch(() => {});
  ensureAppFolders();
  serveRenderer();
  serveAddonMedia(PAGE_ORIGIN);
  installHeaderRules();
  serveBridge();
  await serveDesktopSettings();
  installMacMenu();
  initWatchedFolders((state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('bitchord-local-folders:changed', state);
  });
  ipcMain.handle('bitchord-local-folders:list', (event) => (fromPage(event) ? listWatchedFolderState() : null));
  ipcMain.handle('bitchord-local-folders:pick-add', (event) => (fromPage(event) ? pickWatchedFolder(mainWindow) : null));
  ipcMain.handle('bitchord-local-folders:remove', (event, folderPath: unknown) =>
    fromPage(event) && typeof folderPath === 'string' ? removeWatchedFolder(folderPath) : null,
  );
  ipcMain.handle('bitchord-local-folders:rescan', (event) => (fromPage(event) ? rescanWatchedFolders() : null));
  ipcMain.handle('bitchord-lyrics:fetch-web', async (event, title: unknown, artist: unknown) =>
    fromPage(event) && typeof title === 'string'
      ? fetchWebLyrics(title, typeof artist === 'string' ? artist : '')
      : { ok: false, error: 'Invalid request' },
  );
  ipcMain.handle('bitchord-lyrics:toggle-overlay', (event) => (fromPage(event) ? toggleLyricsOverlay() : false));
  ipcMain.on('bitchord-lyrics:overlay-state', (event, payload: unknown) => {
    if (fromPage(event) && payload && typeof payload === 'object') {
      updateLyricsOverlay(payload as LyricsOverlayPayload);
    }
  });
  ipcMain.handle('bitchord-whisper:status', (event) => (fromPage(event) ? getWhisperStatus() : null));
  ipcMain.handle('bitchord-whisper:transcribe', async (event, audioSource: unknown, opts: unknown) =>
    fromPage(event) && typeof audioSource === 'string'
      ? transcribeAudioWithWhisper(
          audioSource,
          opts && typeof opts === 'object'
            ? (opts as { language?: string; prompt?: string; trackId?: string; durationSec?: number | null; forceRefresh?: boolean })
            : undefined,
        )
      : { ok: false, error: 'Invalid request' },
  );

  // The app's own folder in the user's Music directory, and its JSON config.
  ipcMain.handle('bitchord-app:get-root', (event) => (fromPage(event) ? ensureAppFolders() : null));
  ipcMain.handle('bitchord-auth:import-yt-cookies', async (event, rawCookieString: unknown) => {
    if (!fromPage(event) || typeof rawCookieString !== 'string') return { ok: false, error: 'Invalid request' };
    if (rawCookieString.length > 64_000) return { ok: false, error: 'Cookie header is too large.' };
    if (/[\r\n\0]/.test(rawCookieString)) {
      return { ok: false, error: 'Invalid characters in Cookie header.' };
    }
    const cleaned = rawCookieString.trim().replace(/^cookie:\s*/i, '');
    if (!cleaned) return { ok: false, error: 'Paste a Cookie header first.' };
    const pairs: { name: string; value: string }[] = [];
    for (const part of cleaned.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (name && value && /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
        pairs.push({ name, value });
      }
    }
    const hasSigningCookie = pairs.some(
      (p) => p.name === 'SAPISID' || p.name === '__Secure-3PAPISID' || p.name === '__Secure-1PAPISID',
    );
    if (!hasSigningCookie) {
      return {
        ok: false,
        error: 'Missing SAPISID / __Secure-3PAPISID. Copy the full Cookie header from music.youtube.com.',
      };
    }
    const expirationDate = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365;
    let count = 0;
    for (const { name, value } of pairs) {
      try {
        await session.defaultSession.cookies.set({
          url: 'https://music.youtube.com',
          name,
          value,
          ...(name.startsWith('__Host-') ? {} : { domain: '.youtube.com' }),
          path: '/',
          secure: true,
          sameSite: 'no_restriction',
          expirationDate,
        });
        count++;
      } catch {
        // Ignore individual malformed or restricted cookie attributes.
      }
    }
    await session.defaultSession.cookies.flushStore();
    return { ok: count > 0, count };
  });
  ipcMain.handle('bitchord-downloads:save', (event, name: unknown, extension: unknown, bytes: unknown) =>
    fromPage(event) ? saveDownload(name, extension, bytes) : null,
  );
  ipcMain.handle('bitchord-downloads:reveal', (event, path: unknown) => (fromPage(event) ? revealDownload(path) : false));
  ipcMain.handle('bitchord-downloads:save-watch-sync', (event, name: unknown, extension: unknown, bytes: unknown) =>
    fromPage(event) ? saveWatchSyncTrack(name, extension, bytes) : null,
  );
  ipcMain.handle('bitchord-downloads:reveal-watch-sync', (event) => (fromPage(event) ? revealWatchSync() : false));
  ipcMain.handle('bitchord-config:get', (event) => (fromPage(event) ? configGet() : null));
  ipcMain.handle('bitchord-config:set', (event, patch: unknown) => {
    if (!fromPage(event)) return null;
    if (patch && typeof patch === 'object' && !Array.isArray(patch)) configSet(patch as Record<string, unknown>);
    return configGet();
  });

  // Dedicated config/playback.json for resuming the last played song and its timestamp.
  ipcMain.handle('bitchord-playback:get', (event) => (fromPage(event) ? playbackGet() : null));
  ipcMain.handle('bitchord-playback:set', (event, state: unknown) => (fromPage(event) ? playbackSet(state) : null));
  ipcMain.handle('bitchord-p2p:resolve-magnet', async (event, magnetUri: unknown) => {
    if (!fromPage(event) || typeof magnetUri !== 'string') return null;
    return resolveMagnetStream(magnetUri);
  });
  ipcMain.on('bitchord-playback:save-now', (event, state: unknown) => {
    if (fromPage(event)) playbackSaveNow(state);
  });

  // Windows taskbar hover controls, macOS tray/Dock controls, MediaPlayer Now Playing, and sleep prevention.
  thumbar = setUpThumbar(() => mainWindow);
  setNativePlaybackEventHandler((ev) => {
    if (ev.event === 'playbackState') {
      broadcast({ event: 'audio.playbackState', data: ev.state });
    } else if (ev.event === 'playbackEnded') {
      broadcast({ event: 'audio.playbackEnded', data: { url: ev.url } });
    }
  });
  setNativeDeviceChangeHandler((status) => {
    broadcast({ event: 'audio.deviceChanged', data: status });
  });
  setNativeRemoteCommandHandler((remote) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (remote.action === 'seek' && typeof remote.positionSec === 'number') {
      mainWindow.webContents.send('bitchord-playback:remote-seek', remote.positionSec);
      return;
    }
    if (remote.action === 'play' || remote.action === 'pause' || remote.action === 'togglePlay') {
      mainWindow.webContents.send('bitchord-playback:thumbar-action', 'togglePlay');
      return;
    }
    if (remote.action === 'next' || remote.action === 'previous') {
      mainWindow.webContents.send('bitchord-playback:thumbar-action', remote.action);
    }
  });
  ipcMain.on('bitchord-playback:thumbar', (event, state: unknown) => {
    if (!fromPage(event)) return;
    thumbar?.update(state);
    updateTrayPlayback(state);
    const normalized = normalizeThumbarState(state);
    if (normalized) {
      syncPowerSaveBlocker(normalized.playing);
      connectStatus.hasTrack = normalized.hasTrack;
      connectStatus.playing = normalized.playing;
      connectStatus.hasNext = normalized.hasNext;
      connectStatus.shuffle = normalized.shuffle;
      connectStatus.repeat = normalized.repeat;
    }
  });
  ipcMain.on('bitchord-playback:now-playing', (event, rawMeta: unknown) => {
    if (!fromPage(event) || !rawMeta || typeof rawMeta !== 'object') return;
    const meta = rawMeta as {
      title?: string | null;
      artist?: string | null;
      album?: string | null;
      artworkUrl?: string | null;
      durationSec?: number;
      positionSec?: number;
      playing?: boolean;
      playbackRate?: number;
      format?: string | null;
      outputDevice?: string | null;
      sampleRateHz?: number | null;
      mood?: string | null;
      automix?: boolean;
      lyricLine?: string | null;
      volume?: number;
      driveActive?: boolean;
      liked?: boolean;
      upNext?: Array<{ queueIndex: number; title: string; artist: string; artworkUrl?: string | null }>;
    };
    connectStatus.title = meta.title ?? null;
    connectStatus.artist = meta.artist ?? null;
    connectStatus.album = meta.album ?? null;
    connectStatus.artworkUrl = meta.artworkUrl ?? null;
    connectStatus.durationSec = meta.durationSec ?? 0;
    connectStatus.positionSec = meta.positionSec ?? 0;
    connectStatus.playing = Boolean(meta.playing);
    connectStatus.playbackRate = meta.playbackRate ?? 1;
    connectStatus.format = meta.format ?? null;
    connectStatus.outputDevice = meta.outputDevice ?? null;
    connectStatus.sampleRateHz = meta.sampleRateHz ?? null;
    connectStatus.mood = meta.mood ?? null;
    connectStatus.automix = Boolean(meta.automix);
    connectStatus.lyricLine = meta.lyricLine ?? null;
    updateTrayPlayback(undefined, {
      title: meta.title ?? null,
      artist: meta.artist ?? null,
      artworkUrl: meta.artworkUrl ?? null,
      durationSec: meta.durationSec,
      positionSec: meta.positionSec,
      format: meta.format ?? null,
      outputDevice: meta.outputDevice ?? null,
      sampleRateHz: meta.sampleRateHz ?? null,
      mood: meta.mood ?? null,
      automix: meta.automix,
      lyricLine: meta.lyricLine ?? null,
      volume: meta.volume,
      driveActive: meta.driveActive,
      liked: meta.liked,
      upNext: meta.upNext,
    });
    updateNativeNowPlaying(
      meta.title
        ? {
            title: meta.title,
            artist: meta.artist ?? undefined,
            album: meta.album ?? undefined,
            artworkUrl: meta.artworkUrl ?? null,
            durationSec: meta.durationSec,
            positionSec: meta.positionSec,
            playing: Boolean(meta.playing),
            playbackRate: meta.playbackRate,
          }
        : null,
    );
  });

  const currentPowerState = () => ({
    onBattery: powerMonitor.isOnBatteryPower(),
    hidden: !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized(),
  });
  const broadcastPowerState = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('bitchord-desktop:power-state', currentPowerState());
    }
  };
  ipcMain.handle('bitchord-power:state', (event) => (fromPage(event) ? currentPowerState() : null));
  powerMonitor.on('on-battery', broadcastPowerState);
  powerMonitor.on('on-ac', broadcastPowerState);

  // Window full screen, backed by the OS (Windows API) rather than the page's
  // document.fullscreenElement, so it remembers and restores the windowed bounds.
  ipcMain.handle('bitchord-window:state', (event) => (!fromPage(event) ? null : {
    maximized: mainWindow?.isMaximized() ?? false,
    fullscreen: mainWindow?.isFullScreen() ?? false,
  }));
  ipcMain.handle('bitchord-window:set-fullscreen', (event, on: unknown) => {
    if (!fromPage(event) || !mainWindow) return null;
    mainWindow.setFullScreen(!!on);
    return mainWindow.isFullScreen();
  });

  // Window control IPC for the frameless custom title bar.
  ipcMain.on('window:minimize', (event) => {
    if (fromPage(event)) mainWindow?.minimize();
  });
  ipcMain.on('window:maximize', (event) => {
    if (!fromPage(event) || !mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window:close', (event) => {
    if (fromPage(event)) mainWindow?.close();
  });
  ipcMain.on('window:traffic-lights', (event) => {
    if (fromPage(event) && process.platform === 'darwin' && mainWindow && !mainWindow.isFullScreen()) {
      mainWindow.setWindowButtonVisibility(true);
    }
  });

  // Allow fullscreen, clipboard, and microphone ('media' audio) for BitChord; deny camera/geolocation/notifications.
  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    const isApp = originOf(webContents?.getURL()) === PAGE_ORIGIN;
    return isApp && (permission === 'media' || permission === 'fullscreen' || permission === 'clipboard-read' || permission === 'clipboard-sanitized-write');
  });
  session.defaultSession.setPermissionRequestHandler(async (webContents, permission, callback, details) => {
    const isApp = originOf(webContents.getURL()) === PAGE_ORIGIN;
    if (!isApp) {
      callback(false);
      return;
    }
    if (permission === 'media') {
      const mediaTypes = (details as { mediaTypes?: string[] } | undefined)?.mediaTypes;
      const wantsVideo = Boolean(mediaTypes?.includes('video'));
      const wantsAudio = !mediaTypes?.length || mediaTypes.includes('audio');
      if (!wantsAudio || wantsVideo) {
        callback(false);
        return;
      }
      if (process.platform === 'darwin') {
        try {
          const granted = await systemPreferences.askForMediaAccess('microphone');
          callback(granted);
          return;
        } catch {
          callback(false);
          return;
        }
      }
      callback(true);
      return;
    }
    callback(permission === 'fullscreen' || permission === 'clipboard-read' || permission === 'clipboard-sanitized-write');
  });

  createMainWindow();
  if (mainWindow) {
    mainWindow.on('hide', () => mainWindow?.webContents.send('bitchord-desktop:power-state', { onBattery: powerMonitor.isOnBatteryPower(), hidden: true }));
    mainWindow.on('show', () => mainWindow?.webContents.send('bitchord-desktop:power-state', { onBattery: powerMonitor.isOnBatteryPower(), hidden: false }));
    mainWindow.on('minimize', () => mainWindow?.webContents.send('bitchord-desktop:power-state', { onBattery: powerMonitor.isOnBatteryPower(), hidden: true }));
    mainWindow.on('restore', () => mainWindow?.webContents.send('bitchord-desktop:power-state', { onBattery: powerMonitor.isOnBatteryPower(), hidden: false }));
    mainWindow.webContents.on('did-finish-load', () => {
      if (pendingDeepLink && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('bitchord-desktop:deep-link', pendingDeepLink);
        pendingDeepLink = null;
      }
    });
  }
  registerGlobalMediaShortcuts();
  connectServer = startConnectServer({
    onAction: (action) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const isPlaying = Boolean(connectStatus.playing);
      if (action === 'play') {
        if (!isPlaying) mainWindow.webContents.send('bitchord-playback:thumbar-action', 'togglePlay');
      } else if (action === 'pause') {
        if (isPlaying) mainWindow.webContents.send('bitchord-playback:thumbar-action', 'togglePlay');
      } else if (action === 'toggle') {
        mainWindow.webContents.send('bitchord-playback:thumbar-action', 'togglePlay');
      } else if (action === 'next') {
        mainWindow.webContents.send('bitchord-playback:thumbar-action', 'next');
      } else if (action === 'prev') {
        mainWindow.webContents.send('bitchord-playback:thumbar-action', 'previous');
      } else if (action === 'shuffle') {
        mainWindow.webContents.send('bitchord-playback:thumbar-action', 'toggleShuffle');
      } else if (action === 'repeat') {
        mainWindow.webContents.send('bitchord-playback:thumbar-action', 'cycleRepeat');
      }
    },
    onSeek: (positionSec) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('bitchord-playback:remote-seek', positionSec);
      }
    },
    getStatus: () => ({ ...connectStatus }),
  });
  app.on('activate', showMainWindow);
});

function registerGlobalMediaShortcuts(): void {
  const send = (action: 'toggleShuffle' | 'previous' | 'togglePlay' | 'next' | 'cycleRepeat') => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('bitchord-playback:thumbar-action', action);
    }
  };
  const bindings: [string, () => void][] = [
    ['MediaPlayPause', () => send('togglePlay')],
    ['MediaNextTrack', () => send('next')],
    ['MediaPreviousTrack', () => send('previous')],
    ['CommandOrControl+Shift+Space', () => send('togglePlay')],
    ['CommandOrControl+Shift+Right', () => send('next')],
    ['CommandOrControl+Shift+Left', () => send('previous')],
    [
      'CommandOrControl+Shift+K',
      () => {
        showMainWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('bitchord-desktop:deep-link', { type: 'quickSearch' });
        }
      },
    ],
    ['CommandOrControl+Shift+L', () => void toggleLyricsOverlay()],
    [
      'CommandOrControl+Shift+H',
      () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('bitchord-desktop:deep-link', { type: 'toggleLike' });
        }
      },
    ],
    [
      'CommandOrControl+Shift+B',
      () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('bitchord-desktop:deep-link', { type: 'toggleBitPerfect' });
        }
      },
    ],
    [
      'CommandOrControl+Shift+M',
      () => {
        toggleFloatingMiniPlayer();
      },
    ],
  ];
  for (const [accel, handler] of bindings) {
    try {
      globalShortcut.register(accel, handler);
    } catch {
      // Ignore if already claimed by another app or OS service.
    }
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  connectServer?.close();
  connectServer = null;
  globalShortcut.unregisterAll();
  disposeLyricsOverlay();
  disposeWatchedFolders();
  disposeNativeAudio();
  if (mainWindow) saveWindowBounds(mainWindow);
  syncPowerSaveBlocker(false);
  thumbar?.dispose();
  playbackFlush();
  extensionStorage().flush();
  flushDesktopSettings();
  configFlush();
});
