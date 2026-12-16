import { app, BrowserWindow, ipcMain, screen, type Rectangle } from 'electron';
import type { AudioOutputDeviceInfo } from '@music/shared/bridge';
import type { ThumbarAction, ThumbarPlaybackState } from './thumbar';
import type { TrayRichMetadata } from './tray';

export interface TrayPopoverState {
  playback: ThumbarPlaybackState;
  meta: TrayRichMetadata;
  devices: AudioOutputDeviceInfo[];
  lyricsOverlayVisible: boolean;
}

export interface TrayPopoverCallbacks {
  onPlaybackAction: (action: ThumbarAction) => void;
  onToggleAutomix: () => void;
  onToggleLyricsOverlay: () => void;
  onSelectDevice: (deviceId: number) => void;
  onShowWindow: () => void;
  onQuit: () => void;
}

let popoverWindow: BrowserWindow | null = null;
let ipcBound = false;
let activeCallbacks: TrayPopoverCallbacks | null = null;
let latestState: TrayPopoverState | null = null;

const POPOVER_W = 328;
const POPOVER_H = 336;

const POPOVER_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%;
    height: 100%;
    background: transparent;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
    color: #fff;
    user-select: none;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border-radius: 16px;
    background: rgba(24, 24, 28, 0.72);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 18px 42px rgba(0, 0, 0, 0.45);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: rgba(255, 255, 255, 0.92);
  }
  .eq {
    display: inline-flex;
    align-items: flex-end;
    gap: 2px;
    height: 12px;
  }
  .eq span {
    width: 2.5px;
    height: 4px;
    border-radius: 2px;
    background: #ff3b5c;
    transition: height 180ms ease;
  }
  .eq.playing span:nth-child(1) { animation: eq1 0.85s ease-in-out infinite; }
  .eq.playing span:nth-child(2) { animation: eq2 0.65s ease-in-out infinite 0.15s; }
  .eq.playing span:nth-child(3) { animation: eq3 0.75s ease-in-out infinite 0.3s; }
  @keyframes eq1 { 0%, 100% { height: 4px; } 50% { height: 12px; } }
  @keyframes eq2 { 0%, 100% { height: 11px; } 50% { height: 4px; } }
  @keyframes eq3 { 0%, 100% { height: 6px; } 50% { height: 12px; } }
  .top-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .pill-btn {
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.9);
    border-radius: 999px;
    padding: 4px 10px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: background 140ms ease;
  }
  .pill-btn:hover { background: rgba(255, 255, 255, 0.16); }
  .now {
    padding: 12px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .title {
    font-size: 14px;
    font-weight: 600;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .artist {
    font-size: 12px;
    color: rgba(255, 255, 255, 0.62);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 2px;
  }
  .badge {
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(255, 59, 92, 0.16);
    color: #ff8da1;
    border: 1px solid rgba(255, 59, 92, 0.25);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lyric {
    margin-top: 4px;
    font-size: 11.5px;
    line-height: 1.35;
    color: rgba(255, 255, 255, 0.78);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .transport {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2px 8px;
  }
  .icon-btn {
    border: none;
    background: transparent;
    color: rgba(255, 255, 255, 0.72);
    width: 32px;
    height: 32px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-size: 14px;
    transition: background 140ms ease, color 140ms ease, transform 120ms ease;
  }
  .icon-btn:hover { background: rgba(255, 255, 255, 0.1); color: #fff; }
  .icon-btn:active { transform: scale(0.92); }
  .icon-btn.active { color: #ff3b5c; }
  .icon-btn.disabled { opacity: 0.32; pointer-events: none; }
  .play-btn {
    width: 40px;
    height: 40px;
    border-radius: 999px;
    border: none;
    background: #fff;
    color: #111;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-size: 15px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
    transition: transform 120ms ease, opacity 120ms ease;
  }
  .play-btn:hover { opacity: 0.92; }
  .play-btn:active { transform: scale(0.94); }
  .chips {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .chip {
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.06);
    color: rgba(255, 255, 255, 0.85);
    border-radius: 10px;
    padding: 7px 10px;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    transition: background 140ms ease, border-color 140ms ease;
  }
  .chip:hover { background: rgba(255, 255, 255, 0.12); }
  .chip.on {
    background: rgba(255, 59, 92, 0.16);
    border-color: rgba(255, 59, 92, 0.35);
    color: #fff;
  }
  .device-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 11.5px;
  }
  .device-label { color: rgba(255, 255, 255, 0.55); flex-shrink: 0; }
  .device-select {
    background: transparent;
    border: none;
    color: rgba(255, 255, 255, 0.92);
    font-size: 11.5px;
    font-weight: 500;
    text-align: right;
    outline: none;
    max-width: 195px;
    cursor: pointer;
  }
  .device-select option { background: #1c1c20; color: #fff; }
</style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div class="brand">
        <div id="eq" class="eq"><span></span><span></span><span></span></div>
        <span>Music</span>
      </div>
      <div class="top-actions">
        <button class="pill-btn" id="showBtn">Open App</button>
        <button class="pill-btn" id="quitBtn">Quit</button>
      </div>
    </div>

    <div class="now">
      <div id="title" class="title">Not Playing</div>
      <div id="artist" class="artist">Pick a song in Music</div>
      <div id="metaRow" class="meta-row" style="display:none;">
        <span id="formatBadge" class="badge"></span>
      </div>
      <div id="lyric" class="lyric" style="display:none;"></div>
    </div>

    <div class="transport">
      <button id="shuffleBtn" class="icon-btn" title="Shuffle">⇄</button>
      <button id="prevBtn" class="icon-btn" title="Previous">⏮</button>
      <button id="playBtn" class="play-btn" title="Play / Pause">▶</button>
      <button id="nextBtn" class="icon-btn" title="Next">⏭</button>
      <button id="repeatBtn" class="icon-btn" title="Repeat">↻</button>
    </div>

    <div class="chips">
      <button id="automixBtn" class="chip"><span>AutoMix</span><span id="automixState">Off</span></button>
      <button id="lyricsBtn" class="chip"><span>Mini-Lyrics</span><span id="lyricsState">Off</span></button>
    </div>

    <div class="device-row">
      <span class="device-label">Output</span>
      <select id="deviceSelect" class="device-select"></select>
    </div>
  </div>

  <script>
    const { ipcRenderer } = require('electron');
    const send = (ch, payload) => ipcRenderer.send('bitchord-tray-popover:action', { ch, payload });
    document.getElementById('showBtn').onclick = () => send('show');
    document.getElementById('quitBtn').onclick = () => send('quit');
    document.getElementById('shuffleBtn').onclick = () => send('playback', 'toggleShuffle');
    document.getElementById('prevBtn').onclick = () => send('playback', 'previous');
    document.getElementById('playBtn').onclick = () => send('playback', 'togglePlay');
    document.getElementById('nextBtn').onclick = () => send('playback', 'next');
    document.getElementById('repeatBtn').onclick = () => send('playback', 'cycleRepeat');
    document.getElementById('automixBtn').onclick = () => send('automix');
    document.getElementById('lyricsBtn').onclick = () => send('lyrics');
    document.getElementById('deviceSelect').onchange = (e) => send('device', Number(e.target.value));

    window.__updateTrayPopover = (state) => {
      const { playback, meta, devices, lyricsOverlayVisible } = state;
      const eq = document.getElementById('eq');
      eq.className = playback.playing ? 'eq playing' : 'eq';
      document.getElementById('title').textContent = meta.title || (playback.hasTrack ? 'Playing' : 'Not Playing');
      document.getElementById('artist').textContent = meta.artist || (playback.hasTrack ? '' : 'Pick a song in Music');
      const metaRow = document.getElementById('metaRow');
      const formatBadge = document.getElementById('formatBadge');
      if (meta.format) {
        metaRow.style.display = 'flex';
        formatBadge.textContent = meta.format;
      } else {
        metaRow.style.display = 'none';
      }
      const lyric = document.getElementById('lyric');
      if (meta.lyricLine && meta.lyricLine.trim()) {
        lyric.style.display = 'block';
        lyric.textContent = '“' + meta.lyricLine.trim() + '”';
      } else {
        lyric.style.display = 'none';
      }
      const playBtn = document.getElementById('playBtn');
      playBtn.textContent = playback.playing ? '❚❚' : '▶';
      playBtn.className = playback.hasTrack ? 'play-btn' : 'play-btn disabled';
      document.getElementById('prevBtn').className = playback.hasTrack ? 'icon-btn' : 'icon-btn disabled';
      document.getElementById('nextBtn').className = playback.hasNext ? 'icon-btn' : 'icon-btn disabled';
      document.getElementById('shuffleBtn').className = playback.shuffle ? 'icon-btn active' : 'icon-btn';
      const repeatBtn = document.getElementById('repeatBtn');
      repeatBtn.className = playback.repeat !== 'off' ? 'icon-btn active' : 'icon-btn';
      repeatBtn.textContent = playback.repeat === 'one' ? '↻1' : '↻';

      const automixBtn = document.getElementById('automixBtn');
      automixBtn.className = meta.automix ? 'chip on' : 'chip';
      document.getElementById('automixState').textContent = meta.automix ? 'On' : 'Off';

      const lyricsBtn = document.getElementById('lyricsBtn');
      lyricsBtn.className = lyricsOverlayVisible ? 'chip on' : 'chip';
      document.getElementById('lyricsState').textContent = lyricsOverlayVisible ? 'On' : 'Off';

      const sel = document.getElementById('deviceSelect');
      sel.innerHTML = '';
      if (devices && devices.length) {
        for (const d of devices) {
          const opt = document.createElement('option');
          opt.value = String(d.deviceId);
          opt.textContent = d.deviceName;
          opt.selected = Boolean(d.isDefault || (meta.outputDevice && d.deviceName === meta.outputDevice));
          sel.appendChild(opt);
        }
      } else {
        const opt = document.createElement('option');
        opt.value = '0';
        opt.textContent = meta.outputDevice || 'System Default';
        sel.appendChild(opt);
      }
    };
  </script>
</body>
</html>`;

function ensureIpc(): void {
  if (ipcBound) return;
  ipcBound = true;
  ipcMain.on('bitchord-tray-popover:action', (_ev, msg: { ch?: string; payload?: unknown }) => {
    const cb = activeCallbacks;
    if (!cb || !msg?.ch) return;
    if (msg.ch === 'show') {
      popoverWindow?.hide();
      cb.onShowWindow();
    } else if (msg.ch === 'quit') {
      cb.onQuit();
    } else if (msg.ch === 'playback' && typeof msg.payload === 'string') {
      cb.onPlaybackAction(msg.payload as ThumbarAction);
    } else if (msg.ch === 'automix') {
      cb.onToggleAutomix();
    } else if (msg.ch === 'lyrics') {
      cb.onToggleLyricsOverlay();
    } else if (msg.ch === 'device' && typeof msg.payload === 'number' && Number.isFinite(msg.payload)) {
      cb.onSelectDevice(msg.payload);
    }
  });
}

function createPopoverWindow(): BrowserWindow {
  ensureIpc();
  const win = new BrowserWindow({
    width: POPOVER_W,
    height: POPOVER_H,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: true,
    vibrancy: 'hud',
    visualEffectState: 'active',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      backgroundThrottling: false,
    },
  });
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.on('blur', () => {
    if (!win.isDestroyed() && win.isVisible()) win.hide();
  });
  win.on('closed', () => {
    if (popoverWindow === win) popoverWindow = null;
  });
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(POPOVER_HTML)}`);
  win.webContents.once('did-finish-load', () => {
    if (latestState) updateTrayPopover(latestState);
  });
  popoverWindow = win;
  return win;
}

export function updateTrayPopover(state: TrayPopoverState): void {
  latestState = state;
  if (!popoverWindow || popoverWindow.isDestroyed()) return;
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  void popoverWindow.webContents.executeJavaScript(`window.__updateTrayPopover?.(${json});`).catch(() => {});
}

export function toggleTrayPopover(trayBounds: Rectangle, callbacks: TrayPopoverCallbacks): void {
  activeCallbacks = callbacks;
  const win = popoverWindow && !popoverWindow.isDestroyed() ? popoverWindow : createPopoverWindow();
  if (win.isVisible()) {
    win.hide();
    return;
  }
  const display = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y });
  const area = display.workArea;
  const x = Math.round(
    Math.max(area.x + 8, Math.min(area.x + area.width - POPOVER_W - 8, trayBounds.x + trayBounds.width / 2 - POPOVER_W / 2)),
  );
  const y = Math.round(trayBounds.y + trayBounds.height + 6);
  win.setPosition(x, y, false);
  if (latestState) updateTrayPopover(latestState);
  win.show();
  win.focus();
}
