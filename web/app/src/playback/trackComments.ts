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

import { getInnertube } from '@/playback/youtube/innertube';

export interface YouTubeCommentItem {
  id: string;
  author: string;
  avatarUrl: string | null;
  text: string;
  likes: string;
  published: string;
}

const ytCache = new Map<string, YouTubeCommentItem[]>();

export async function fetchYouTubeComments(videoId: string): Promise<YouTubeCommentItem[]> {
  if (!videoId) return [];
  const cached = ytCache.get(videoId);
  if (cached) return cached;
  try {
    const yt = await getInnertube();
    const res = await yt.getComments(videoId);
    const items: YouTubeCommentItem[] = [];
    for (const entry of res?.contents ?? []) {
      const c = (entry as unknown as { comment?: Record<string, unknown> | null })?.comment ?? (entry as unknown as Record<string, unknown>);
      if (!c) continue;
      const authorObj = c.author as { name?: string; thumbnails?: Array<{ url?: string }> } | undefined;
      const contentObj = c.content as { text?: string; toString?: () => string } | undefined;
      const text = String(contentObj?.text ?? contentObj?.toString?.() ?? '').trim();
      if (!text) continue;
      const publishedObj = c.published as { text?: string } | undefined;
      const likeStr = String((c as { vote_count?: string; like_count?: string }).vote_count ?? (c as { like_count?: string }).like_count ?? '');
      items.push({
        id: String((c as { comment_id?: string }).comment_id ?? `${items.length}`),
        author: String(authorObj?.name ?? 'YouTube User'),
        avatarUrl: authorObj?.thumbnails?.[0]?.url ?? null,
        text,
        likes: likeStr,
        published: String(publishedObj?.text ?? ''),
      });
      if (items.length >= 40) break;
    }
    ytCache.set(videoId, items);
    return items;
  } catch {
    return [];
  }
}

export function formatTimestampSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}
