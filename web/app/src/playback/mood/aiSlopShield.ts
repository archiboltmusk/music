import type { Track } from '@/data/music/types';

const AI_SLOP_TITLE_RE =
  /\b(?:suno\s?ai|udio\s?ai|ai[- ]generated|ai[- ]music|10\s?hours?\s+loop|24\/7\s+study\s+beats|royalty[- ]free\s+loop|white\s+noise\s+sleep)\b/i;
const INTERLUDE_RE = /\b(?:intro|outro|interlude|skit|prelude|reprise)\b/i;

/**
 * Computes a ranking penalty for likely AI-slop catalog filler or 30-second
 * streaming-threshold bait tracks so AutoPlay favors real musicians.
 */
export function aiSlopPenalty(track: Pick<Track, 'title' | 'durationSec' | 'artists'>): number {
  const title = track.title.trim();
  const artists = track.artists.map((a) => a.name).join(' ');
  if (AI_SLOP_TITLE_RE.test(`${title} ${artists}`)) return 0.65;
  if (track.durationSec !== null && track.durationSec > 0 && track.durationSec < 45 && !INTERLUDE_RE.test(title)) {
    return 0.55;
  }
  return 0;
}
