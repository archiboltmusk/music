import { isInstrumentalNotice, withBackgroundVocals, type LyricLine } from './model';
import { lyricsGet } from './http';
import type { Parsed } from './parse';
import { detectLyricsBucket, rankEnabledSources, recordProviderOutcome, type ProviderOutcome } from './providerRanker';
import * as providers from './providers';
import { enabledSources, useLyricsSettings } from './settings';
import { artistForLyricsSearch, forLyricsSearch, sourceById, type LyricsSourceId } from './sources';
import { alignPlainLyrics, autoCorrectSyncOffset, synthesizeWordsForLines, type VocalBounds } from './syncSynthesis';
import { writeTtml } from './ttml';
import { getCachedVocalBounds } from './vocalAligner';

/**
 * Where the player gets its lyrics: a port of LyricsRepository.kt.
 *
 * - Every enabled source is asked at the same time, but their answers are
 *   taken in priority order: a lower source finishing first never preempts a
 *   higher one still pending.
 * - A word-timed answer wins outright. Otherwise the highest-priority timed
 *   answer is taken, unless "prefer syllable timing" is on, in which case
 *   the search carries on for a word-timed one and the line-timed answer is
 *   kept as a fallback.
 * - Before anyone is asked, BiniLyrics names the recording (an ISRC, in at
 *   most 2.5 s), so lrc.red and LyricsPlus can ask by recording, not name.
 * - Genius (a scraper) is only asked once every source above it has missed.
 */

export interface LyricsTrack {
  videoId: string;
  title: string;
  artist: string;
  durationMs: number;
  album: string | null;
}

export type LyricsSyncMode = 'provider-word' | 'provider-line' | 'synthesized-word' | 'aligned-plain' | 'plain' | 'user-tapped';

export interface LyricsResult {
  source: LyricsSourceId;
  label: string;
  lines: LyricLine[];
  /** What am-lyrics renders: the provider's own TTML, or ours written from the lines. */
  ttml: string;
  wordSynced: boolean;
  synced: boolean;
  syncMode?: LyricsSyncMode;
  /** Original un-aligned lines kept so late-arriving AI vocal bounds can re-align cleanly. */
  rawLines?: LyricLine[];
}

/** One provider's part in a lookup, for the provider picker. */
export type SourceState = 'pending' | 'word' | 'line' | 'plain' | 'found' | 'missing';

const IDENTIFY_TIMEOUT_MS = 2500;
const CACHE_TTL_MS = 12 * 60 * 60_000;

/** The recording behind a video id, once something worked it out (bounded, memory only). */
const isrcs = new Map<string, string>();
function remember(videoId: string, isrc: string | null | undefined) {
  if (!isrc || !videoId) return;
  isrcs.delete(videoId);
  isrcs.set(videoId, isrc);
  if (isrcs.size > 100) isrcs.delete(isrcs.keys().next().value!);
}

const cache = new Map<string, { at: number; result: LyricsResult | null }>();

/** Drops every remembered answer: a newly allowed host may have what was missing. */
export function forgetLyrics() {
  cache.clear();
}

const BLOG_JUNK_LINE = /^(?:.*\blyrics(?:\s+(?:in\s+\w+|english\s+translation))?|গানের মূল ভাব)\s*$/i;
const INDIC_SCRIPT_RE = /[\u0900-\u0d7f]/;
const LATIN_WORD_RE = /[a-zA-Z]{3,}/;

/**
 * Strips blog-scraped title/translation headers and deduplicates merged
 * Indic + Romanized blocks across every lyrics provider.
 */
function cleanProviderLines(lines: LyricLine[]): LyricLine[] {
  const withoutJunk = lines.filter((l) => !BLOG_JUNK_LINE.test(l.text.trim()));
  const indicCount = withoutJunk.filter((l) => INDIC_SCRIPT_RE.test(l.text)).length;
  const latinCount = withoutJunk.filter((l) => LATIN_WORD_RE.test(l.text) && !INDIC_SCRIPT_RE.test(l.text)).length;
  if (indicCount >= 4 && latinCount >= 4) {
    return withoutJunk.filter((l) => !l.text.trim() || INDIC_SCRIPT_RE.test(l.text));
  }
  return withoutJunk;
}

function toResult(source: LyricsSourceId, parsed: Parsed): LyricsResult {
  const cleaned = cleanProviderLines(parsed.lines);
  const lines = withBackgroundVocals(cleaned);
  const wordSynced = lines.some((l) => l.words.length);
  const synced = lines.some((l) => l.timeMs > 0 || l.words.length);
  return {
    source,
    label: sourceById(source)?.label ?? source,
    lines,
    ttml: parsed.ttml ?? writeTtml(lines),
    wordSynced,
    synced,
    syncMode: wordSynced ? 'provider-word' : synced ? 'provider-line' : 'plain',
    ...(synced ? {} : { rawLines: lines }),
  };
}

/**
 * Upgrades or re-aligns a LyricsResult using newly arrived AI vocal bounds
 * (intro delay, middle instrumental breaks, and vocal onset peaks).
 */
export function realignWithVocalBounds(
  result: LyricsResult,
  durationMs: number,
  vocalBounds: VocalBounds,
): LyricsResult {
  if (result.syncMode === 'provider-word') return result;
  if (result.rawLines) {
    const aligned = alignPlainLyrics(result.rawLines, durationMs, vocalBounds);
    if (!aligned.some((l) => l.timeMs > 0 || l.words.length > 0)) return result;
    return {
      ...result,
      lines: aligned,
      ttml: writeTtml(aligned),
      synced: true,
      wordSynced: aligned.some((l) => l.words.length > 0),
      syncMode: 'aligned-plain',
    };
  }
  if (result.synced) {
    const corrected = autoCorrectSyncOffset(result.lines, vocalBounds);
    const upgraded = synthesizeWordsForLines(corrected, durationMs, vocalBounds.vocalOnsetsMs);
    return {
      ...result,
      lines: upgraded,
      ttml: writeTtml(upgraded),
      wordSynced: upgraded.some((l) => l.words.length > 0),
      syncMode: 'synthesized-word',
    };
  }
  return result;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

export interface LookupOptions {
  /** Ask this one provider only: the panel's provider picker. */
  only?: LyricsSourceId;
  onSource?: (source: LyricsSourceId, state: SourceState) => void;
}

export async function lookupLyrics(track: LyricsTrack, { only, onSource }: LookupOptions = {}): Promise<LyricsResult | null> {
  const rawSequence = only ? [only] : enabledSources();
  if (!rawSequence.length) return null;
  const { preferSyllables, autoSyncTiming, autoRerank } = useLyricsSettings.getState();
  const bucket = detectLyricsBucket(track.title, track.artist);
  const sequence = !only && autoRerank ? rankEnabledSources(rawSequence, bucket) : rawSequence;
  // preferSyllables & autoSyncTiming pick/upgrade the winner, so both are part of the key.
  const key = `${track.videoId}|${track.durationMs}|${track.title}|${track.artist}|${only ?? ''}|${sequence.join(',')}|${preferSyllables}|${autoSyncTiming}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.result;

  const query: providers.LyricsQuery = {
    videoId: track.videoId,
    title: forLyricsSearch(track.title),
    artist: artistForLyricsSearch(track.artist),
    durationMs: track.durationMs,
    album: track.album,
    isrc: isrcs.get(track.videoId) ?? null,
  };
  let hit: providers.BiniHit | null = null;
  if (!query.isrc && sequence.includes('bini')) {
    hit = await withTimeout(providers.biniIdentify(query).catch(() => null), IDENTIFY_TIMEOUT_MS);
    if (hit?.isrc) {
      remember(track.videoId, hit.isrc);
      query.isrc = hit.isrc;
    }
  }

  const documents = new Map<string, Promise<string | null>>();
  const get: providers.SharedGet = (url) => {
    let pending = documents.get(url);
    if (!pending) {
      pending = lyricsGet(url);
      documents.set(url, pending);
    }
    return pending;
  };

  const fetchFrom = (source: LyricsSourceId): Promise<Parsed | null> => {
    switch (source) {
      case 'lrc-red':
        return providers.lrcRed(query, get);
      case 'bini':
        return providers.bini(query, get, hit).then((found) => {
          remember(track.videoId, found?.isrc);
          return found;
        });
      case 'better-lyrics':
        return providers.betterLyrics(query);
      case 'better-lyrics-portato':
        return providers.betterLyricsPortato(query);
      case 'lyrics-plus':
        return providers.lyricsPlus(query);
      case 'unison':
        return providers.unison(query);
      case 'youtube-captions':
        return providers.youtubeCaptions(query);
      case 'youtube-music':
        return providers.youtubeMusicLyrics(query);
      case 'kugou':
        return providers.kugou(query);
      case 'lrclib':
        return providers.lrclib(query);
      case 'jiosaavn':
        return providers.jiosaavn(query);
      case 'genius':
        return providers.genius(query);
    }
  };

  const run = (source: LyricsSourceId) => {
    onSource?.(source, 'pending');
    const startedAt = performance.now();
    return fetchFrom(source)
      .catch(() => null)
      .then((parsed) => {
        // An instrumental's notice is no lyrics, from whichever source relays it (QQ through Portato, KuGou).
        const result = parsed?.lines.some((l) => l.text.trim()) && !isInstrumentalNotice(parsed.lines) ? toResult(source, parsed) : null;
        const outcome: ProviderOutcome = !result
          ? 'missing'
          : result.wordSynced
            ? 'word'
            : result.synced
              ? 'line'
              : 'plain';
        recordProviderOutcome(source, outcome, performance.now() - startedAt, bucket);
        onSource?.(source, outcome);
        return result;
      });
  };

  // Genius starts lazily: only if it's reached.
  const racing = sequence.map((source) => ({ source, job: source === 'genius' ? null : run(source) }));
  let lineSynced: LyricsResult | null = null;
  let plain: LyricsResult | null = null;
  let winner: LyricsResult | null = null;
  for (const entry of racing) {
    if (entry.source === 'genius' && (lineSynced || plain)) continue;
    const found = await (entry.job ?? run(entry.source));
    if (!found) continue;
    if (found.wordSynced) {
      winner = found;
      break;
    }
    if (found.synced && !preferSyllables) {
      winner = found;
      break;
    }
    if (found.synced) lineSynced ??= found;
    else plain ??= found;
  }
  winner ??= lineSynced ?? plain;
  if (winner && autoSyncTiming && !winner.wordSynced) {
    const vocalBounds = await getCachedVocalBounds(track.videoId);
    if (winner.synced) {
      const corrected = autoCorrectSyncOffset(winner.lines, vocalBounds);
      const upgraded = synthesizeWordsForLines(corrected, track.durationMs, vocalBounds?.vocalOnsetsMs);
      winner = {
        ...winner,
        lines: upgraded,
        ttml: writeTtml(upgraded),
        wordSynced: upgraded.some((l) => l.words.length > 0),
        syncMode: 'synthesized-word',
      };
    } else {
      const aligned = alignPlainLyrics(winner.lines, track.durationMs, vocalBounds);
      if (aligned.some((l) => l.timeMs > 0 || l.words.length > 0)) {
        winner = {
          ...winner,
          lines: aligned,
          ttml: writeTtml(aligned),
          synced: true,
          wordSynced: aligned.some((l) => l.words.length > 0),
          syncMode: 'aligned-plain',
        };
      }
    }
  }
  cache.set(key, { at: Date.now(), result: winner });
  if (winner) {
    void import('@/playback/mood/moodEngine')
      .then((m) => m.refineMoodFromLyrics(track.videoId, winner.lines))
      .catch(() => {});
  }
  return winner;
}
