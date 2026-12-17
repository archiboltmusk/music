export interface TrackComment {
  id: string;
  videoId: string;
  timeSec: number;
  author: string;
  text: string;
  likes: number;
  liked?: boolean;
  createdAt: number;
}

const STORAGE_KEY = 'bitchord.trackComments.v1';

function readAll(): Record<string, TrackComment[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, TrackComment[]>) : {};
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, TrackComment[]>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function getTrackComments(videoId: string): TrackComment[] {
  if (!videoId) return [];
  const list = readAll()[videoId] ?? [];
  return [...list].sort((a, b) => a.timeSec - b.timeSec);
}

export function addTrackComment(videoId: string, timeSec: number, author: string, text: string): TrackComment[] {
  const clean = text.trim();
  if (!videoId || !clean) return getTrackComments(videoId);
  const all = readAll();
  const next: TrackComment = {
    id: crypto.randomUUID(),
    videoId,
    timeSec: Math.max(0, Math.round(timeSec)),
    author: author.trim() || 'You',
    text: clean,
    likes: 0,
    liked: false,
    createdAt: Date.now(),
  };
  all[videoId] = [...(all[videoId] ?? []), next];
  writeAll(all);
  return getTrackComments(videoId);
}

export function toggleLikeTrackComment(videoId: string, commentId: string): TrackComment[] {
  const all = readAll();
  const list = all[videoId] ?? [];
  all[videoId] = list.map((c) => {
    if (c.id !== commentId) return c;
    const liked = !c.liked;
    return { ...c, liked, likes: Math.max(0, c.likes + (liked ? 1 : -1)) };
  });
  writeAll(all);
  return getTrackComments(videoId);
}

export function formatTimestampSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}
