import { openDB } from 'idb';
import type { PlayEvent } from './listeningStats';

export const BACKUP_VERSION = 1;

export interface BitChordBackup {
  version: 1;
  app: 'BitChord';
  exportedAt: string;
  settings: Record<string, string>;
  statsEvents: PlayEvent[];
}

export function collectLocalSettings(
  storage: Pick<Storage, 'length' | 'key' | 'getItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined,
): Record<string, string> {
  const settings: Record<string, string> = {};
  if (!storage) return settings;
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (!k || !k.startsWith('bitchord:')) continue;
    const v = storage.getItem(k);
    if (typeof v === 'string') settings[k] = v;
  }
  return settings;
}

export function buildBackupPayload(
  settings: Record<string, string>,
  statsEvents: readonly PlayEvent[],
  now = new Date(),
): BitChordBackup {
  return {
    version: BACKUP_VERSION,
    app: 'BitChord',
    exportedAt: now.toISOString(),
    settings: { ...settings },
    statsEvents: statsEvents.map((e) => ({
      videoId: e.videoId,
      title: e.title,
      artist: e.artist,
      album: e.album ?? null,
      artworkUrl: e.artworkUrl ?? null,
      listenedSec: e.listenedSec,
      startedAt: e.startedAt,
      hour: e.hour,
    })),
  };
}

export function parseBackupPayload(raw: string): BitChordBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON backup file');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Backup file is not a valid object');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== BACKUP_VERSION || obj.app !== 'BitChord') {
    throw new Error('Unsupported BitChord backup format');
  }
  const settings: Record<string, string> = {};
  if (obj.settings && typeof obj.settings === 'object' && !Array.isArray(obj.settings)) {
    for (const [k, v] of Object.entries(obj.settings as Record<string, unknown>)) {
      if (k.startsWith('bitchord:') && typeof v === 'string') {
        settings[k] = v;
      }
    }
  }
  const statsEvents: PlayEvent[] = [];
  if (Array.isArray(obj.statsEvents)) {
    for (const item of obj.statsEvents) {
      if (!item || typeof item !== 'object') continue;
      const ev = item as Record<string, unknown>;
      if (
        typeof ev.videoId === 'string' &&
        typeof ev.title === 'string' &&
        typeof ev.artist === 'string' &&
        typeof ev.listenedSec === 'number' &&
        typeof ev.startedAt === 'number' &&
        typeof ev.hour === 'number'
      ) {
        statsEvents.push({
          videoId: ev.videoId,
          title: ev.title,
          artist: ev.artist,
          album: typeof ev.album === 'string' ? ev.album : null,
          artworkUrl: typeof ev.artworkUrl === 'string' ? ev.artworkUrl : null,
          listenedSec: ev.listenedSec,
          startedAt: ev.startedAt,
          hour: ev.hour,
        });
      }
    }
  }
  return {
    version: 1,
    app: 'BitChord',
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    settings,
    statsEvents,
  };
}

async function readStatsEvents(): Promise<PlayEvent[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openDB('bitchord-stats', 1, {
      upgrade(u) {
        if (!u.objectStoreNames.contains('events')) {
          u.createObjectStore('events', { keyPath: 'id', autoIncrement: true });
        }
      },
    });
    return await db.getAll('events');
  } catch {
    return [];
  }
}

export async function exportBackupJson(): Promise<string> {
  const settings = collectLocalSettings();
  const events = await readStatsEvents();
  const payload = buildBackupPayload(settings, events);
  return JSON.stringify(payload, null, 2);
}

export async function downloadBackupFile(): Promise<{ settingsCount: number; eventsCount: number }> {
  const json = await exportBackupJson();
  const parsed = parseBackupPayload(json);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `bitchord-backup-${dateStr}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return {
    settingsCount: Object.keys(parsed.settings).length,
    eventsCount: parsed.statsEvents.length,
  };
}

export async function importBackupJson(
  raw: string,
  mode: 'merge' | 'replace' = 'merge',
): Promise<{ settingsCount: number; eventsAdded: number }> {
  const backup = parseBackupPayload(raw);

  if (typeof localStorage !== 'undefined') {
    if (mode === 'replace') {
      const toDelete: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('bitchord:') && !(k in backup.settings)) {
          toDelete.push(k);
        }
      }
      for (const k of toDelete) localStorage.removeItem(k);
    }
    for (const [k, v] of Object.entries(backup.settings)) {
      localStorage.setItem(k, v);
    }
  }

  let eventsAdded = 0;
  if (typeof indexedDB !== 'undefined') {
    const db = await openDB('bitchord-stats', 1, {
      upgrade(u) {
        if (!u.objectStoreNames.contains('events')) {
          u.createObjectStore('events', { keyPath: 'id', autoIncrement: true });
        }
      },
    });
    const existing = mode === 'replace' ? [] : ((await db.getAll('events')) as PlayEvent[]);
    if (mode === 'replace') {
      await db.clear('events');
    }
    const seen = new Set(existing.map((e) => `${e.startedAt}:${e.videoId}`));
    const tx = db.transaction('events', 'readwrite');
    for (const ev of backup.statsEvents) {
      const key = `${ev.startedAt}:${ev.videoId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await tx.store.add(ev);
      eventsAdded++;
    }
    await tx.done;

    const { useListeningStats } = await import('./listeningStats');
    const refreshed = (await db.getAll('events')) as PlayEvent[];
    useListeningStats.setState({ initialized: true, events: refreshed });
  }

  return {
    settingsCount: Object.keys(backup.settings).length,
    eventsAdded,
  };
}

export async function importScrobbleHistoryJson(raw: string): Promise<{ imported: number; skipped: number }> {
  const items: Array<Record<string, unknown>> = [];
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Empty history file');

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item === 'object') items.push(item as Record<string, unknown>);
      }
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const lbPayload = (obj.payload as { listens?: unknown[] } | undefined)?.listens;
      const lfmTracks =
        (obj.recenttracks as { track?: unknown[] } | undefined)?.track ??
        (Array.isArray(obj.tracks) ? obj.tracks : undefined) ??
        (Array.isArray(obj.listens) ? obj.listens : undefined);
      for (const item of lbPayload ?? lfmTracks ?? []) {
        if (item && typeof item === 'object') items.push(item as Record<string, unknown>);
      }
    }
  } catch {
    for (const line of trimmed.split(/\r?\n/)) {
      const l = line.trim();
      if (!l) continue;
      try {
        const obj = JSON.parse(l) as unknown;
        if (obj && typeof obj === 'object') items.push(obj as Record<string, unknown>);
      } catch {
        // Skip malformed NDJSON lines.
      }
    }
  }

  if (!items.length) throw new Error('No ListenBrainz or Last.fm scrobble entries found');

  const events: PlayEvent[] = [];
  for (const item of items) {
    const meta = item.track_metadata as
      | {
          track_name?: string;
          artist_name?: string;
          release_name?: string;
          additional_info?: { duration_ms?: number };
        }
      | undefined;

    let title = '';
    let artist = '';
    let album: string | null = null;
    let durationSec = 180;
    let startedAtMs = Date.now();

    if (meta?.track_name && meta?.artist_name) {
      title = meta.track_name.trim();
      artist = meta.artist_name.trim();
      album = meta.release_name?.trim() || null;
      if (meta.additional_info?.duration_ms && Number.isFinite(meta.additional_info.duration_ms)) {
        durationSec = Math.max(30, Math.round(meta.additional_info.duration_ms / 1000));
      }
      if (typeof item.listened_at === 'number' && Number.isFinite(item.listened_at)) {
        startedAtMs = item.listened_at * 1000;
      }
    } else {
      const name = typeof item.name === 'string' ? item.name.trim() : typeof item.track === 'string' ? item.track.trim() : '';
      const rawArtist = item.artist as string | { '#text'?: string; name?: string } | undefined;
      const artistName =
        typeof rawArtist === 'string'
          ? rawArtist.trim()
          : (rawArtist?.['#text'] ?? rawArtist?.name ?? '').trim();
      if (!name || !artistName) continue;
      title = name;
      artist = artistName;
      const rawAlbum = item.album as string | { '#text'?: string; name?: string } | undefined;
      album =
        typeof rawAlbum === 'string'
          ? rawAlbum.trim() || null
          : (rawAlbum?.['#text'] ?? rawAlbum?.name ?? '').trim() || null;
      const uts = Number((item.date as { uts?: string | number } | undefined)?.uts ?? item.uts ?? item.timestamp);
      if (Number.isFinite(uts) && uts > 0) {
        startedAtMs = uts > 1e12 ? uts : uts * 1000;
      }
    }

    if (!title || !artist) continue;
    const d = new Date(startedAtMs);
    events.push({
      videoId: `hist:${artist.toLowerCase()}:${title.toLowerCase()}`,
      title,
      artist,
      album,
      artworkUrl: null,
      listenedSec: durationSec,
      startedAt: startedAtMs,
      hour: d.getHours(),
    });
  }

  let imported = 0;
  let skipped = 0;
  if (typeof indexedDB !== 'undefined') {
    const db = await openDB('bitchord-stats', 1, {
      upgrade(u) {
        if (!u.objectStoreNames.contains('events')) {
          u.createObjectStore('events', { keyPath: 'id', autoIncrement: true });
        }
      },
    });
    const existing = (await db.getAll('events')) as PlayEvent[];
    const seen = new Set(existing.map((e) => `${e.startedAt}:${e.videoId}`));
    const tx = db.transaction('events', 'readwrite');
    for (const ev of events) {
      const key = `${ev.startedAt}:${ev.videoId}`;
      if (seen.has(key)) {
        skipped++;
        continue;
      }
      seen.add(key);
      await tx.store.add(ev);
      imported++;
    }
    await tx.done;

    const { useListeningStats } = await import('./listeningStats');
    const refreshed = (await db.getAll('events')) as PlayEvent[];
    useListeningStats.setState({ initialized: true, events: refreshed });
  }

  const { recordMoodFeedback } = await import('./mood/moodEngine');
  const recentSample = events.slice(-50);
  for (const ev of recentSample) {
    recordMoodFeedback(
      {
        videoId: ev.videoId,
        title: ev.title,
        artists: [{ name: ev.artist, id: null }],
        album: ev.album ? { name: ev.album, id: null } : null,
        durationSec: ev.listenedSec,
        explicit: false,
        thumbnail: null,
        index: null,
        plays: null,
      },
      'complete',
      new Date(ev.startedAt),
    );
  }

  return { imported, skipped };
}
