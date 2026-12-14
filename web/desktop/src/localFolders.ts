import { dialog, type BrowserWindow } from 'electron';
import { existsSync, readdirSync, statSync, watch, type FSWatcher } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { configGet, configSet } from './configStore';

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.flac',
  '.m4a',
  '.aac',
  '.wav',
  '.ogg',
  '.opus',
  '.webm',
  '.alac',
  '.aiff',
]);

export interface WatchedFolderTrack {
  id: string;
  videoId: string;
  filePath: string;
  fileName: string;
  folderPath: string;
  title: string;
  artist: string;
  album: string | null;
  sizeBytes: number;
  modifiedMs: number;
}

export interface WatchedFolderState {
  folders: string[];
  tracks: WatchedFolderTrack[];
}

const watchers = new Map<string, FSWatcher>();
let onChangedCallback: ((state: WatchedFolderState) => void) | null = null;
let rescanTimer: ReturnType<typeof setTimeout> | null = null;
let cachedTracks: WatchedFolderTrack[] = [];

function getSavedFolders(): string[] {
  const raw = configGet().watchedFolders;
  if (!Array.isArray(raw)) return [];
  return raw.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
}

function saveFolders(folders: string[]): void {
  configSet({ watchedFolders: folders });
}

function parseFilename(fileName: string): { title: string; artist: string } {
  const dot = fileName.lastIndexOf('.');
  const base = (dot > 0 ? fileName.slice(0, dot) : fileName).replace(/_/g, ' ').trim();
  const dashMatch = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    const artist = dashMatch[1]!.trim();
    const title = dashMatch[2]!.trim();
    if (artist && title) return { artist, title };
  }
  return { artist: 'Local Folder', title: base || 'Untitled Audio' };
}

function scanDirectoryRecursive(rootFolder: string, currentDir: string, out: WatchedFolderTrack[], depth = 0): void {
  if (depth > 8 || out.length >= 5000) return;
  let entries;
  try {
    entries = readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      scanDirectoryRecursive(rootFolder, fullPath, out, depth + 1);
    } else if (entry.isFile()) {
      const ext = extname(entry.name).toLowerCase();
      if (!AUDIO_EXTENSIONS.has(ext)) continue;
      try {
        const st = statSync(fullPath);
        const { title, artist } = parseFilename(entry.name);
        const parentName = basename(currentDir);
        const album = currentDir !== rootFolder && parentName ? parentName : null;
        const encoded = encodeURIComponent(fullPath);
        out.push({
          id: encoded,
          videoId: `localpath:${encoded}`,
          filePath: fullPath,
          fileName: entry.name,
          folderPath: rootFolder,
          title,
          artist,
          album,
          sizeBytes: st.size,
          modifiedMs: st.mtimeMs,
        });
      } catch {
        // Ignore unreadable files.
      }
    }
  }
}

function scanAllFolders(): WatchedFolderTrack[] {
  const folders = getSavedFolders();
  const tracks: WatchedFolderTrack[] = [];
  const seen = new Set<string>();
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    const folderTracks: WatchedFolderTrack[] = [];
    scanDirectoryRecursive(folder, folder, folderTracks);
    for (const t of folderTracks) {
      if (!seen.has(t.filePath)) {
        seen.add(t.filePath);
        tracks.push(t);
      }
    }
  }
  tracks.sort((a, b) => b.modifiedMs - a.modifiedMs);
  cachedTracks = tracks;
  return tracks;
}

function scheduleRescan(): void {
  if (rescanTimer) clearTimeout(rescanTimer);
  rescanTimer = setTimeout(() => {
    rescanTimer = null;
    const tracks = scanAllFolders();
    onChangedCallback?.({ folders: getSavedFolders(), tracks });
  }, 800);
}

function syncWatchers(): void {
  const desired = new Set(getSavedFolders().filter((f) => existsSync(f)));
  for (const [folder, watcher] of watchers) {
    if (!desired.has(folder)) {
      try {
        watcher.close();
      } catch {
        // Ignore close error.
      }
      watchers.delete(folder);
    }
  }
  for (const folder of desired) {
    if (watchers.has(folder)) continue;
    try {
      const watcher = watch(folder, { recursive: true }, () => {
        scheduleRescan();
      });
      watcher.on('error', () => {
        // Ignore watcher errors on unmounted drives.
      });
      watchers.set(folder, watcher);
    } catch {
      // Ignore watch setup failures.
    }
  }
}

export function initWatchedFolders(onChanged: (state: WatchedFolderState) => void): void {
  onChangedCallback = onChanged;
  syncWatchers();
  scanAllFolders();
}

export function disposeWatchedFolders(): void {
  if (rescanTimer) {
    clearTimeout(rescanTimer);
    rescanTimer = null;
  }
  for (const watcher of watchers.values()) {
    try {
      watcher.close();
    } catch {
      // Ignore close error.
    }
  }
  watchers.clear();
  onChangedCallback = null;
}

export function listWatchedFolderState(): WatchedFolderState {
  const folders = getSavedFolders();
  if (cachedTracks.length === 0 && folders.length > 0) {
    scanAllFolders();
  }
  return { folders, tracks: cachedTracks };
}

export function rescanWatchedFolders(): WatchedFolderState {
  syncWatchers();
  const tracks = scanAllFolders();
  return { folders: getSavedFolders(), tracks };
}

export async function pickWatchedFolder(win: BrowserWindow | null): Promise<WatchedFolderState | null> {
  const result = win && !win.isDestroyed()
    ? await dialog.showOpenDialog(win, {
        title: 'Watch Music Folder',
        properties: ['openDirectory', 'multiSelections'],
      })
    : await dialog.showOpenDialog({
        title: 'Watch Music Folder',
        properties: ['openDirectory', 'multiSelections'],
      });
  if (result.canceled || result.filePaths.length === 0) return null;
  const current = getSavedFolders();
  const next = [...new Set([...current, ...result.filePaths])];
  saveFolders(next);
  syncWatchers();
  const tracks = scanAllFolders();
  return { folders: next, tracks };
}

export function removeWatchedFolder(folderPath: string): WatchedFolderState {
  const next = getSavedFolders().filter((f) => f !== folderPath);
  saveFolders(next);
  syncWatchers();
  const tracks = scanAllFolders();
  return { folders: next, tracks };
}
