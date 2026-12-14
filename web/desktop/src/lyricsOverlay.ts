import { BrowserWindow, ipcMain, screen } from 'electron';

export interface LyricsOverlayPayload {
  title?: string | null;
  artist?: string | null;
  currentLine?: string | null;
  nextLine?: string | null;
  playing?: boolean;
}

let overlayWindow: BrowserWindow | null = null;
let lastPayload: LyricsOverlayPayload = {};

const OVERLAY_HTML = `<!doctype html>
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
    user-select: none;
  }
  .pill {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px 10px 16px;
    border-radius: 18px;
    background: rgba(18, 18, 22, 0.78);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
    backdrop-filter: blur(24px) saturate(1.6);
    -webkit-app-region: drag;
    color: #fff;
  }
  .lines {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 3px;
  }
  .meta {
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: rgba(255, 255, 255, 0.52);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .current {
    font-size: 15px;
    font-weight: 650;
    line-height: 1.25;
    color: rgba(255, 255, 255, 0.98);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .next {
    font-size: 12.5px;
    font-weight: 450;
    line-height: 1.25;
    color: rgba(255, 255, 255, 0.56);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .close {
    -webkit-app-region: no-drag;
    width: 24px;
    height: 24px;
    border-radius: 999px;
    border: none;
    background: rgba(255, 255, 255, 0.1);
    color: rgba(255, 255, 255, 0.75);
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    display: grid;
    place-items: center;
    flex: none;
    transition: background 120ms ease, color 120ms ease;
  }
  .close:hover {
    background: rgba(255, 255, 255, 0.22);
    color: #fff;
  }
</style>
</head>
<body>
  <div class="pill">
    <div class="lines">
      <div class="meta" id="meta">BitChord Mini-Lyrics</div>
      <div class="current" id="current">Waiting for lyrics…</div>
      <div class="next" id="next"></div>
    </div>
    <button class="close" id="closeBtn" title="Hide Mini-Lyrics (⌘⇧L)">×</button>
  </div>
  <script>
    window.__updateLyrics = function(data) {
      const meta = document.getElementById('meta');
      const cur = document.getElementById('current');
      const nxt = document.getElementById('next');
      if (meta) {
        const label = data.title ? (data.artist ? data.title + ' — ' + data.artist : data.title) : 'BitChord Mini-Lyrics';
        meta.textContent = label;
      }
      if (cur) {
        cur.textContent = data.currentLine || (data.playing ? '♪ …' : 'Paused');
      }
      if (nxt) {
        nxt.textContent = data.nextLine || '';
        nxt.style.display = data.nextLine ? 'block' : 'none';
      }
    };
    document.getElementById('closeBtn').addEventListener('click', () => {
      window.close();
    });
  </script>
</body>
</html>`;

let closeRegistered = false;

function createOverlayWindow(): BrowserWindow {
  const display = screen.getPrimaryDisplay();
  const { workArea } = display;
  const width = 560;
  const height = 84;
  const x = Math.round(workArea.x + (workArea.width - width) / 2);
  const y = Math.round(workArea.y + workArea.height - height - 28);

  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    focusable: true,
    show: false,
    ...(process.platform === 'darwin'
      ? {
          vibrancy: 'hud' as const,
          visualEffectState: 'active' as const,
        }
      : {}),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.platform === 'darwin') {
    win.setAlwaysOnTop(true, 'floating');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  win.once('ready-to-show', () => {
    win.showInactive();
    void win.webContents.executeJavaScript(`window.__updateLyrics(${JSON.stringify(lastPayload)})`).catch(() => {});
  });

  win.on('closed', () => {
    overlayWindow = null;
  });

  if (!closeRegistered) {
    closeRegistered = true;
    ipcMain.on('bitchord-lyrics:overlay-close', () => {
      if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.hide();
    });
  }

  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_HTML)}`);
  return win;
}

export function isLyricsOverlayVisible(): boolean {
  return Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
}

export function toggleLyricsOverlay(): boolean {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    if (overlayWindow.isVisible()) {
      overlayWindow.hide();
      return false;
    }
    overlayWindow.showInactive();
    return true;
  }
  overlayWindow = createOverlayWindow();
  return true;
}

export function updateLyricsOverlay(payload: LyricsOverlayPayload): void {
  lastPayload = payload;
  if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) return;
  void overlayWindow.webContents.executeJavaScript(`window.__updateLyrics(${JSON.stringify(payload)})`).catch(() => {});
}

export function disposeLyricsOverlay(): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.destroy();
  }
  overlayWindow = null;
}
