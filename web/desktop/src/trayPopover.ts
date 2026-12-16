import { BrowserWindow, ipcMain, screen, type Rectangle } from 'electron';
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
let pinnedMode = false;

const POPOVER_W = 336;
const POPOVER_H = 382;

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
  button, select { outline: none; font-family: inherit; }
  button:focus-visible, select:focus-visible {
    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.45);
  }
  .glass {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border-radius: 22px;
    overflow: hidden;
    background: rgba(28, 28, 34, 0.24);
    border: 1px solid rgba(255, 255, 255, 0.20);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.34),
      inset 0 -1px 0 rgba(255, 255, 255, 0.08),
      0 20px 50px rgba(0, 0, 0, 0.45);
  }
  .art-bleed {
    position: absolute;
    inset: -24px;
    width: calc(100% + 48px);
    height: calc(100% + 48px);
    object-fit: cover;
    filter: blur(42px) saturate(1.75) brightness(0.65);
    opacity: 0;
    transition: opacity 400ms ease;
    pointer-events: none;
    z-index: 0;
  }
  .art-bleed.visible { opacity: 0.48; }
  .content {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: 12px;
    height: 100%;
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
    color: rgba(255, 255, 255, 0.94);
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
    border: 1px solid rgba(255, 255, 255, 0.22);
    background: rgba(255, 255, 255, 0.12);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.24);
    color: rgba(255, 255, 255, 0.95);
    border-radius: 999px;
    padding: 4px 11px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: background 140ms ease, transform 120ms ease;
  }
  .pill-btn:hover { background: rgba(255, 255, 255, 0.22); }
  .pill-btn:active { transform: scale(0.96); }
  .now-card {
    padding: 11px;
    border-radius: 16px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18);
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .now-main {
    display: flex;
    align-items: center;
    gap: 11px;
  }
  .art-wrap {
    width: 56px;
    height: 56px;
    flex-shrink: 0;
    border-radius: 12px;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.22);
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .art-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: none;
  }
  .art-img.visible { display: block; }
  .art-fallback {
    width: 22px;
    height: 22px;
    color: rgba(255, 255, 255, 0.42);
  }
  .track-info {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .title {
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .artist {
    font-size: 12px;
    color: rgba(255, 255, 255, 0.68);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .badge {
    display: inline-flex;
    align-self: flex-start;
    margin-top: 2px;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.12);
    color: rgba(255, 255, 255, 0.9);
    border: 1px solid rgba(255, 255, 255, 0.16);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }
  .lyric {
    font-size: 11.5px;
    line-height: 1.35;
    color: rgba(255, 255, 255, 0.86);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding-top: 2px;
    border-top: 1px solid rgba(255, 255, 255, 0.1);
  }
  .progress-wrap {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 0 2px;
  }
  .progress-track {
    width: 100%;
    height: 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.18);
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.25);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    width: 0%;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.92);
    transition: width 350ms linear;
  }
  .times {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    color: rgba(255, 255, 255, 0.58);
  }
  .transport {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 8px;
  }
  .icon-btn {
    border: none;
    background: transparent;
    color: rgba(255, 255, 255, 0.78);
    width: 34px;
    height: 34px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 140ms ease, color 140ms ease, transform 120ms ease;
  }
  .icon-btn:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
  .icon-btn:active { transform: scale(0.92); }
  .icon-btn.active { color: #ff4d6d; }
  .icon-btn.disabled { opacity: 0.3; pointer-events: none; }
  .play-btn {
    width: 44px;
    height: 44px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.45);
    background: rgba(255, 255, 255, 0.92);
    color: #111;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
    transition: transform 120ms ease, background 140ms ease;
  }
  .play-btn:hover { background: #fff; }
  .play-btn:active { transform: scale(0.93); }
  .play-btn.disabled { opacity: 0.35; pointer-events: none; }
  .chips {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .chip {
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(255, 255, 255, 0.08);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16);
    color: rgba(255, 255, 255, 0.9);
    border-radius: 999px;
    padding: 7px 12px;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    transition: background 140ms ease, border-color 140ms ease;
  }
  .chip:hover { background: rgba(255, 255, 255, 0.15); }
  .chip.on {
    background: rgba(255, 59, 92, 0.28);
    border-color: rgba(255, 110, 136, 0.48);
    color: #fff;
  }
  .device-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 12px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16);
    font-size: 11.5px;
    margin-top: auto;
  }
  .device-label { color: rgba(255, 255, 255, 0.62); flex-shrink: 0; }
  .device-select {
    background: transparent;
    border: none;
    color: rgba(255, 255, 255, 0.95);
    font-size: 11.5px;
    font-weight: 500;
    text-align: right;
    max-width: 210px;
    cursor: pointer;
  }
  .device-select option { background: #1c1c20; color: #fff; }
</style>
</head>
<body>
  <div class="glass">
    <img id="artBg" class="art-bleed" alt="" referrerpolicy="no-referrer" />
    <div class="content">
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

      <div class="now-card">
        <div class="now-main">
          <div class="art-wrap">
            <img id="artImg" class="art-img" alt="" referrerpolicy="no-referrer" />
            <svg id="artFallback" class="art-fallback" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
          </div>
          <div class="track-info">
            <div id="title" class="title">Not Playing</div>
            <div id="artist" class="artist">Pick a song in Music</div>
            <span id="formatBadge" class="badge" style="display:none;"></span>
          </div>
        </div>
        <div id="lyric" class="lyric" style="display:none;"></div>
      </div>

      <div class="progress-wrap">
        <div class="progress-track">
          <div id="progressFill" class="progress-fill"></div>
        </div>
        <div class="times">
          <span id="elapsedTime">0:00</span>
          <span id="remainingTime">-0:00</span>
        </div>
      </div>

      <div class="transport">
        <button id="shuffleBtn" class="icon-btn" title="Shuffle">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>
        </button>
        <button id="prevBtn" class="icon-btn" title="Previous">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5a1 1 0 0 1 1 1v12a1 1 0 1 1-2 0V6a1 1 0 0 1 1-1zm3.4 7.8a1 1 0 0 1 0-1.6l8.2-5.9A1 1 0 0 1 19 6.1v11.8a1 1 0 0 1-1.4.8l-8.2-5.9z"/></svg>
        </button>
        <button id="playBtn" class="play-btn" title="Play / Pause"></button>
        <button id="nextBtn" class="icon-btn" title="Next">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M18 5a1 1 0 0 1 1 1v12a1 1 0 1 1-2 0V6a1 1 0 0 1 1-1zm-3.4 7.8a1 1 0 0 0 0-1.6L6.4 5.3A1 1 0 0 0 5 6.1v11.8a1 1 0 0 0 1.4.8l8.2-5.9z"/></svg>
        </button>
        <button id="repeatBtn" class="icon-btn" title="Repeat">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
        </button>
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

    const PLAY_SVG = '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" style="margin-left:2px"><path d="M7 5.2a1 1 0 0 1 1.5-.86l11 6.8a1 1 0 0 1 0 1.72l-11 6.8A1 1 0 0 1 7 18.8V5.2z"/></svg>';
    const PAUSE_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>';

    function fmtTime(sec) {
      const s = Math.max(0, Math.floor(sec || 0));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return m + ':' + String(r).padStart(2, '0');
    }

    let lastArtUrl = null;
    window.__updateTrayPopover = (state) => {
      const { playback, meta, devices, lyricsOverlayVisible } = state;
      document.getElementById('eq').className = playback.playing ? 'eq playing' : 'eq';
      document.getElementById('title').textContent = meta.title || (playback.hasTrack ? 'Playing' : 'Not Playing');
      document.getElementById('artist').textContent = meta.artist || (playback.hasTrack ? '' : 'Pick a song in Music');

      const artUrl = meta.artworkUrl || null;
      if (artUrl !== lastArtUrl) {
        lastArtUrl = artUrl;
        const artImg = document.getElementById('artImg');
        const artBg = document.getElementById('artBg');
        const fallback = document.getElementById('artFallback');
        if (artUrl) {
          artImg.src = artUrl;
          artBg.src = artUrl;
          artImg.classList.add('visible');
          artBg.classList.add('visible');
          fallback.style.display = 'none';
        } else {
          artImg.classList.remove('visible');
          artBg.classList.remove('visible');
          fallback.style.display = 'block';
        }
      }

      const formatBadge = document.getElementById('formatBadge');
      if (meta.format) {
        formatBadge.style.display = 'inline-flex';
        formatBadge.textContent = meta.format;
      } else {
        formatBadge.style.display = 'none';
      }

      const lyric = document.getElementById('lyric');
      if (meta.lyricLine && meta.lyricLine.trim()) {
        lyric.style.display = 'block';
        lyric.textContent = '“' + meta.lyricLine.trim() + '”';
      } else {
        lyric.style.display = 'none';
      }

      const dur = Number(meta.durationSec || 0);
      const pos = Math.min(dur || 0, Math.max(0, Number(meta.positionSec || 0)));
      const pct = dur > 0 ? Math.max(0, Math.min(100, (pos / dur) * 100)) : 0;
      document.getElementById('progressFill').style.width = pct.toFixed(1) + '%';
      document.getElementById('elapsedTime').textContent = fmtTime(pos);
      document.getElementById('remainingTime').textContent = dur > 0 ? '-' + fmtTime(Math.max(0, dur - pos)) : '-0:00';

      const playBtn = document.getElementById('playBtn');
      playBtn.innerHTML = playback.playing ? PAUSE_SVG : PLAY_SVG;
      playBtn.className = playback.hasTrack ? 'play-btn' : 'play-btn disabled';
      document.getElementById('prevBtn').className = playback.hasTrack ? 'icon-btn' : 'icon-btn disabled';
      document.getElementById('nextBtn').className = playback.hasNext ? 'icon-btn' : 'icon-btn disabled';
      document.getElementById('shuffleBtn').className = playback.shuffle ? 'icon-btn active' : 'icon-btn';
      const repeatBtn = document.getElementById('repeatBtn');
      repeatBtn.className = playback.repeat !== 'off' ? 'icon-btn active' : 'icon-btn';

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
    roundedCorners: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: true,
    vibrancy: 'popover',
    visualEffectState: 'active',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      backgroundThrottling: false,
    },
  });
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.on('blur', () => {
    if (!pinnedMode && !win.isDestroyed() && win.isVisible()) win.hide();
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
  pinnedMode = false;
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

export function toggleFloatingMiniPlayer(): void {
  const win = popoverWindow && !popoverWindow.isDestroyed() ? popoverWindow : createPopoverWindow();
  if (win.isVisible() && pinnedMode) {
    pinnedMode = false;
    win.hide();
    return;
  }
  pinnedMode = true;
  const area = screen.getPrimaryDisplay().workArea;
  const x = Math.round(area.x + area.width - POPOVER_W - 20);
  const y = Math.round(area.y + area.height - POPOVER_H - 20);
  win.setPosition(x, y, false);
  if (latestState) updateTrayPopover(latestState);
  win.show();
  win.focus();
}
