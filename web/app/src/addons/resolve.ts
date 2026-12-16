import { config } from '@/config';
import { getFlacoraEnabled, resolveFlacoraLossless } from './flacora';
import { findGaanaAudioCandidates } from '@/data/india/gaana';
import { findJioSaavnAudioCandidates } from '@/data/india/jiosaavn';
import { useIndiaMusic } from '@/data/india/preferences';
import { findInternetArchiveAudioCandidates, findSoundCloudAudioCandidates } from '@/data/sources/freeSources';
import { queries, ranked, searchableTitle, sharesArtist, withinSeconds, type MatchTarget } from '@/data/match/trackMatcher';
import { trackLog } from '@/playback/trackLog';
import { AddonNotFound } from './client';
import { formatOf, isBetter, isLossless, qualityTier, statesNothingLossy, summary, unplayable, type StreamFormat } from './format';
import { proxied } from './media';
import type { AddonStream, AddonTrack } from './models';
import { probeStreamUrl } from './probe';
import { activeAddons, addonById, addonName, clientFor, ensureAddonsLoaded, lengthSlackSec, recordPolicy, useAddons, type AddonConfig } from './store';

/**
 * From a queued track to an addon's copy of it (SourceResolver.kt). The
 * desktop app plays it the way the phone's "Direct Source Stream" does: the
 * addons are asked first, and YouTube plays only when none has the recording.
 * With no audition after the first note, the phone's bar for a substitute
 * applies up front: same runtime within a few seconds, a shared artist, and
 * the stream's own length checked once it's loaded (engine.ts).
 */

/** An addon stream, ready for the player. */
export interface ResolvedAddonStream {
  url: string;
  transport: 'hls' | 'dash' | null;
  format: StreamFormat;
  channels?: number | null;
  /** The addon row's runtime, to catch a preview served under a full-length row. */
  durationSec: number | null;
  configId: string;
  sourceName: string;
  trackId: string;
  /** Not what was asked for (lossy when lossless was wanted): a floor, used if nothing better turns up. */
  belowRequest: boolean;
  /** Optional custom HTTP headers required by the stream CDN. */
  headers?: Record<string, string> | null;
}

export type AddonLookupStatus = 'hit' | 'miss' | 'duration_mismatch' | 'probe_failed' | 'error';

export interface AddonLookupAttempt {
  configId: string;
  sourceName: string;
  status: AddonLookupStatus;
  detail: string;
  latencyMs: number;
}

export interface AddonLookupReport {
  title: string;
  artist: string;
  timestamp: number;
  attempts: AddonLookupAttempt[];
}

let lastLookupReport: AddonLookupReport | null = null;

export function getLastAddonLookupReport(): AddonLookupReport | null {
  return lastLookupReport;
}

/** Search rows asked for per query (MATCH_CANDIDATES), rows opened per source (STREAM_ATTEMPTS). */
const MATCH_CANDIDATES = 15;
const STREAM_ATTEMPTS = 3;
/** Runtimes this close are one recording (SAME_RECORDING_SEC). */
const SAME_RECORDING_SEC = 3;

// ── Track keys: an addon row in the queue ────────────────────────────────────

const PREFIX = 'src:';
const SEPARATOR = '::';

/** An addon row's id as it travels through the queue, in place of a YouTube video id (SourceRegistry.trackKey). */
export const trackKey = (configId: string, trackId: string) => `${PREFIX}${configId}${SEPARATOR}${trackId}`;

export function parseTrackKey(key: string): { configId: string; trackId: string } | null {
  if (!key.startsWith(PREFIX)) return null;
  const at = key.indexOf(SEPARATOR, PREFIX.length);
  if (at < 0) return null;
  return { configId: key.slice(PREFIX.length, at), trackId: key.slice(at + SEPARATOR.length) };
}

export const isAddonKey = (key: string) => key.startsWith(PREFIX);

/** Rows recently handed over, by key: their runtime and their own `streamURL`, needed after the fact. */
const rows = new Map<string, AddonTrack>();
function remember(configId: string, row: AddonTrack) {
  if (rows.size > 256) rows.clear();
  rows.set(trackKey(configId, row.id), row);
}

const NEGATIVE_CACHE_TTL_MS = 5 * 60_000;
const negativeLookupCache = new Map<string, number>();

function negativeCacheKey(sourceId: string, target: MatchTarget): string {
  return `${sourceId}:${target.title.trim().toLowerCase()}:${(target.artist ?? '').trim().toLowerCase()}`;
}

function isNegativelyCached(sourceId: string, target: MatchTarget): boolean {
  const key = negativeCacheKey(sourceId, target);
  const expiresAt = negativeLookupCache.get(key);
  if (!expiresAt) return false;
  if (expiresAt > Date.now()) return true;
  negativeLookupCache.delete(key);
  return false;
}

function recordLookupOutcome(sourceId: string, target: MatchTarget, status: AddonLookupStatus): void {
  const key = negativeCacheKey(sourceId, target);
  if (status === 'hit') {
    negativeLookupCache.delete(key);
    return;
  }
  if (status === 'miss' || status === 'error') {
    if (negativeLookupCache.size > 512) negativeLookupCache.clear();
    negativeLookupCache.set(key, Date.now() + NEGATIVE_CACHE_TTL_MS);
  }
}

// ── Opening a stream ───────────────────────────────────────────────────────────

/** A URL the player may open: http(s), and not the doubled origin some backends hand out. */
function malformed(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return true;
  return url.indexOf(parsed.origin, parsed.origin.length) >= 0;
}

/** Everything between a URL the addon named and one the player may open (AddonSource.openable). */
async function openable(
  source: AddonConfig,
  trackId: string,
  answer: AddonStream,
  url: string,
  onReject?: (reason: string) => void,
): Promise<ResolvedAddonStream | null> {
  const name = addonName(source);
  if (malformed(url)) {
    trackLog.w(`${name}: malformed URL for ${trackId}; skipping it`);
    onReject?.('Malformed URL');
    return null;
  }
  if (answer.isEncrypted) {
    trackLog.w(`${name}: ${trackId} came back encrypted, which BitChord never asks for; passing`);
    onReject?.('Encrypted stream');
    return null;
  }
  const baseFormat = formatOf(answer, url);
  const refusal = unplayable(baseFormat, config.desktop);
  if (refusal) {
    trackLog.w(`${name}: answered with ${summary(baseFormat)}, but ${refusal}; passing`);
    onReject?.(refusal);
    return null;
  }
  let streamHeaders = answer.headers ?? null;
  let probe = await probeStreamUrl(url, answer.transport, undefined, streamHeaders);
  if (!probe.ok && /403/.test(probe.reason ?? '') && !streamHeaders?.Referer && !streamHeaders?.referer) {
    try {
      const originReferer = `${new URL(source.baseUrl).origin}/`;
      const retryHeaders = { ...(streamHeaders ?? {}), Referer: originReferer };
      const retryProbe = await probeStreamUrl(url, answer.transport, undefined, retryHeaders);
      if (retryProbe.ok) {
        probe = retryProbe;
        streamHeaders = retryHeaders;
      }
    } catch {
      // Ignore malformed baseUrl.
    }
  }
  if (!probe.ok) {
    trackLog.w(`${name}: pre-flight probe rejected ${trackId} (${probe.reason ?? 'unusable'}); passing`);
    onReject?.(`Probe rejected (${probe.reason ?? 'unusable'})`);
    return null;
  }
  const format: StreamFormat = {
    ...baseFormat,
    sampleRateHz: baseFormat.sampleRateHz ?? probe.sampleRateHz ?? null,
    bitDepth: baseFormat.bitDepth ?? probe.bitDepth ?? null,
  };
  let transport = answer.transport;
  if (!transport && probe.contentType) {
    const ct = probe.contentType.toLowerCase();
    if (ct.includes('dash+xml')) transport = 'dash';
    else if (ct.includes('mpegurl')) transport = 'hls';
  }
  return {
    url,
    transport,
    format,
    channels: probe.channels ?? null,
    durationSec: rows.get(trackKey(source.id, trackId))?.durationSec ?? null,
    configId: source.id,
    sourceName: name,
    trackId,
    belowRequest: false,
    headers: streamHeaders,
  };
}

/** The stream for one of [source]'s own ids: `/stream`, else the search row's own URL (AddonSource.stream). */
async function streamOf(
  source: AddonConfig,
  trackId: string,
  stereoOnly = false,
  context?: { isrc?: string | null; durationSec?: number | null },
  onFailure?: (reason: string) => void,
): Promise<ResolvedAddonStream | null> {
  const name = addonName(source);
  const client = clientFor(source);
  const fromRow = () => {
    const row = rows.get(trackKey(source.id, trackId));
    if (!row?.streamURL) return null;
    trackLog.d(`${name}: using the search row's own URL for ${trackId}`);
    return openable(
      source,
      trackId,
      { ...emptyStream, url: row.streamURL, format: row.format, qualityText: row.format },
      row.streamURL,
      onFailure,
    );
  };
  let answer: AddonStream;
  try {
    answer = await client.stream(trackId, stereoOnly, context);
  } catch (error) {
    const msg = describe(error);
    if (!(error instanceof AddonNotFound)) trackLog.w(`${name}: stream failed for ${trackId}: ${msg}`);
    onFailure?.(msg);
    return fromRow();
  }
  if (!answer.url) {
    // The addon's own words, when it gave any: some name a setting to fix on its setup page.
    trackLog.w(`${name}: no stream for ${trackId}${answer.error ? `: ${answer.error}` : ''}`);
    onFailure?.(answer.error || 'No stream URL returned');
    return fromRow();
  }
  const opened = await openable(source, trackId, answer, answer.url, onFailure);
  if (!opened && !stereoOnly && answer.isDolbyAtmos) {
    return streamOf(source, trackId, true, context, onFailure);
  }
  return opened;
}

const emptyStream: AddonStream = {
  url: '',
  format: '',
  qualityText: '',
  statedCodec: null,
  statedContainer: null,
  mimeType: null,
  transport: null,
  isEncrypted: false,
  sampleRateHz: null,
  bits: null,
  kbps: null,
  isDolbyAtmos: false,
  error: null,
};

// ── Matching a queued track ──────────────────────────────────────────────────────

const candidate = (row: AddonTrack) => ({ title: row.title, artist: row.artist, durationSec: row.durationSec, album: row.album || null });

/**
 * Rows in the order worth opening (SourceResolver.preferred): the same
 * recording by runtime first, then lossless ahead of lossy and hi-res ahead
 * of CD quality. Immersive rows go last: this computer can't decode them.
 */
function preferred(matches: AddonTrack[], target: MatchTarget, sameLengthSec: number): AddonTrack[] {
  const sameLength = matches.filter((m) => withinSeconds(candidate(m), target, sameLengthSec));
  const eligible = sameLength.length ? sameLength : matches;
  const targetIsrc = target.isrc?.trim().toUpperCase() || null;
  const preferAtmos = config.desktop && useAddons.getState().preferDolbyAtmos;
  const rank = (m: AddonTrack) => {
    const base = m.isDolbyAtmos
      ? preferAtmos
        ? 3
        : -1
      : qualityTier(`${m.audioQuality} ${m.format}`) !== 'LOSSLESS'
        ? 0
        : m.isHiRes
          ? 2
          : 1;
    const isrcBoost = targetIsrc && m.isrc && m.isrc === targetIsrc ? 10 : 0;
    return base + isrcBoost;
  };
  return [...eligible].sort((a, b) => rank(b) - rank(a));
}

const VERSION_MODIFIERS = new Set([
  'remix', 'rmx', 'refix', 'bootleg', 'mashup', 'live', 'concert', 'unplugged',
  'acoustic', 'instrumental', 'karaoke', 'acapella', 'acappella', 'sped', 'slowed',
  'reverb', 'nightcore', 'lofi', 'cover', 'demo', 'vip', 'dub', 'clean', 'explicit',
]);

function modifierTokens(text: string): Set<string> {
  const words = text.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return new Set(words.filter((w) => VERSION_MODIFIERS.has(w)));
}

/** True when the candidate introduces a take/version modifier (live, acoustic, sped up, clean, etc.) absent from target. */
export function hasVersionMismatch(
  targetTitle: string,
  candidateTitle: string,
  targetAlbum?: string | null,
  candidateAlbum?: string | null,
): boolean {
  const wanted = modifierTokens(`${targetTitle} ${targetAlbum ?? ''}`);
  const got = modifierTokens(`${candidateTitle} ${candidateAlbum ?? ''}`);
  for (const mod of got) {
    if (!wanted.has(mod)) return true;
  }
  for (const mod of wanted) {
    if (!got.has(mod) && mod !== 'explicit') return true;
  }
  return false;
}

/** One addon's copy of [target], held to the direct-stream bar (SourceResolver.matchAndStream + streamBest). */
async function matchAndStream(
  source: AddonConfig,
  target: MatchTarget,
  signal?: AbortSignal,
  record?: (status: AddonLookupStatus, detail: string) => void,
): Promise<ResolvedAddonStream | null> {
  const client = clientFor(source);
  const name = addonName(source);
  // Refreshes the stored policy (auth, quality choices) from the cached manifest, as the phone does per request.
  void client.manifest().then((m) => recordPolicy(source.id, m), () => {});
  let sawDurationMismatch = false;
  let lastStreamFailure: string | null = null;
  const cleanTitle = searchableTitle(target.title, target.artist ?? '') || target.title;
  const queryList = queries(target);
  for (let qi = 0; qi < queryList.length; qi++) {
    const query = queryList[qi]!;
    if (signal?.aborted) return null;
    let found: AddonTrack[];
    try {
      const titleHint = qi > 0 && cleanTitle !== target.title ? cleanTitle : target.title;
      found = await client.search(query, titleHint, target.artist ?? '');
    } catch (error) {
      const msg = describe(error);
      trackLog.w(`${name}: search failed: ${msg}`);
      record?.('error', msg);
      return null;
    }
    const usable = found.filter((r) => r.id && r.title).slice(0, MATCH_CANDIDATES);
    usable.forEach((row) => remember(source.id, row));
    let matches = ranked(usable.map((row) => ({ ...candidate(row), row })), target).map((m) => m.row);
    if (target.artist) matches = matches.filter((m) => sharesArtist(target.artist!, m.artist));
    matches = matches.filter((m) => !hasVersionMismatch(target.title, m.title, target.album, m.album));
    // The bar for standing in for one recording: the same runtime, to the second or so.
    const strict = target.durationSec != null;
    const slack = lengthSlackSec();
    if (strict) {
      const outside = matches.filter((m) => !withinSeconds(candidate(m), target, slack));
      if (outside.length) {
        sawDurationMismatch = true;
        trackLog.d(`${name}: ${outside.length} match(es) for '${target.title}' outside ±${slack}s of ${target.durationSec}s`);
      }
      matches = matches.filter((m) => withinSeconds(candidate(m), target, slack));
    }
    if (!matches.length) continue;

    let floor: ResolvedAddonStream | null = null;
    for (const match of preferred(matches, target, strict ? Math.max(SAME_RECORDING_SEC, slack) : SAME_RECORDING_SEC).slice(0, STREAM_ATTEMPTS)) {
      if (signal?.aborted) return null;
      const stream = await streamOf(
        source,
        match.id,
        false,
        { isrc: target.isrc, durationSec: target.durationSec ?? match.durationSec },
        (reason) => {
          lastStreamFailure = reason;
        },
      );
      if (!stream) continue;
      const served = stream.format;
      if (isLossless(served) === true || statesNothingLossy(served)) {
        trackLog.d(`${name} matched '${match.title}' by '${match.artist}' (${match.durationSec ?? '?'}s) → ${summary(served)}`);
        record?.('hit', summary(served));
        return stream;
      }
      trackLog.d(`${name} offered ${summary(served)} for '${match.title}'; looking further`);
      if (!floor || isBetter(served, floor.format)) floor = { ...stream, belowRequest: true };
    }
    if (floor) {
      record?.('hit', summary(floor.format));
      return floor;
    }
  }
  const failureReason = lastStreamFailure as string | null;
  if (failureReason) {
    record?.(failureReason.startsWith('Probe rejected') ? 'probe_failed' : 'error', failureReason);
  } else if (sawDurationMismatch) {
    record?.('duration_mismatch', `Outside ±${lengthSlackSec()}s`);
  } else {
    record?.('miss', 'No match');
  }
  return null;
}

const ADDON_RACE_TIMEOUT_MS = 10_000;
const FAST_LOSSLESS_GRACE_MS = 250;
const HI_RES_GRACE_MS = 600;
const FAST_LOSSY_GRACE_MS = 1_200;
const DIRECT_LOSSY_GRACE_MS = 3_500;

const isHiResStream = (f: StreamFormat) => (f.bitDepth ?? 0) >= 24 || (f.sampleRateHz ?? 0) > 48_000;
const isHiResCapable = (s: AddonConfig) =>
  /qobuz|tidal|hi[-_ ]?res|24[-_ ]?bit/i.test(
    `${addonName(s)} ${s.pickedQuality ?? ''} ${s.qualityOptions.map((o) => `${o.value} ${o.label}`).join(' ')}`,
  );

const HIT_CACHE_KEY = 'bitchord:addon-hit-cache';
const HIT_STATS_KEY = 'bitchord:addon-stats';
const PROBE_403_COOLDOWN_MS = 5 * 60_000;
const probeFailureCooldowns = new Map<string, number>();
const PHONE_ONLY_RE = /phone.?only|sl.*desktop|desktop.*not.*allowed|play.?integrity|attestation.*required/i;
const phoneOnlyAddons = new Set<string>();

export function isPhoneOnlyAddon(id: string): boolean {
  return phoneOnlyAddons.has(id);
}

function loadPersistedMap<V>(key: string): Map<string, V> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as Array<[string, V]>;
    return Array.isArray(parsed) ? new Map(parsed) : new Map();
  } catch {
    return new Map();
  }
}

function savePersistedMap<V>(key: string, map: Map<string, V>, maxEntries: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const entries = [...map.entries()].slice(-maxEntries);
    localStorage.setItem(key, JSON.stringify(entries));
  } catch {
    // Ignore quota/private-mode storage errors.
  }
}

/** Remembers which addon recently delivered a lossless hit for a given ISRC or track key. */
const hitCache = loadPersistedMap<string>(HIT_CACHE_KEY);
/** Tracks per-addon hit/miss counts so reliable, fast addons lead future races. */
const addonHitStats = loadPersistedMap<{ hits: number; misses: number }>(HIT_STATS_KEY);

export function getAddonHitStats(configId: string): { hits: number; misses: number; hitRatePct: number } | null {
  const s = addonHitStats.get(configId);
  if (!s || s.hits + s.misses < 1) return null;
  return { ...s, hitRatePct: Math.round((s.hits / (s.hits + s.misses)) * 100) };
}

export function sortAddonsByPerformance(sources: readonly AddonConfig[]): AddonConfig[] {
  return [...sources].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    const sa = addonHitStats.get(a.id);
    const sb = addonHitStats.get(b.id);
    const scoreA = (sa ? sa.hits * 15 - sa.misses * 6 : 0) - ((probeFailureCooldowns.get(a.id) ?? 0) > Date.now() ? 100 : 0);
    const scoreB = (sb ? sb.hits * 15 - sb.misses * 6 : 0) - ((probeFailureCooldowns.get(b.id) ?? 0) > Date.now() ? 100 : 0);
    return scoreB - scoreA;
  });
}

function hitCacheKey(target: MatchTarget): string {
  const isrc = target.isrc?.trim().toUpperCase();
  if (isrc) return `isrc:${isrc}`;
  return `track:${target.title.trim().toLowerCase()}::${(target.artist ?? '').trim().toLowerCase()}`;
}

function isIndicTarget(target: MatchTarget): boolean {
  const text = `${target.title} ${target.artist ?? ''} ${target.album ?? ''}`;
  return /[\u0900-\u0D7F]/.test(text) || /\b(bollywood|tollywood|punjabi|bengali|hindi|tamil|telugu|arijit|shreya|pritam|rahman|anuv|fossils|rupam)\b/i.test(text);
}

/**
 * Dynamically orders enabled addons for [target] using:
 * 1) Recent lossless hit cache for this ISRC/track
 * 2) Circuit health, live average latency, and session hit/miss rate
 * 3) Regional/Indic catalog affinity
 */
function adaptiveOrder(sources: AddonConfig[], target: MatchTarget): AddonConfig[] {
  const preferredId = hitCache.get(hitCacheKey(target));
  const indic = isIndicTarget(target);
  const scored = sources.map((source, index) => {
    const snap = clientFor(source).getCircuitSnapshot();
    const label = addonName(source).toLowerCase();
    let score = -index * 5;
    if (preferredId === source.id) score += 200;
    if (snap.state === 'open') score -= 500;
    else if (snap.state === 'half-open') score -= 120;
    if (snap.avgLatencyMs !== null) {
      score += Math.max(-90, Math.round(55 - snap.avgLatencyMs / 30));
    }
    const stats = addonHitStats.get(source.id);
    if (stats) {
      score += Math.max(-45, Math.min(75, stats.hits * 15 - stats.misses * 6));
    }
    const picked = (source.pickedQuality ?? source.qualityOptions[0]?.value ?? '').toLowerCase();
    const isLosslessConfigured =
      /flac|lossless|hi[-_ ]?res|24[-_ ]?bit|master|max|original/.test(picked) ||
      source.qualityOptions.some((o) => /flac|lossless|hi[-_ ]?res|24[-_ ]?bit/i.test(`${o.value} ${o.label}`));
    if (isLosslessConfigured) score += 45;
    if (indic) {
      if (/jiosaavn|saavn|gaana|wynk|apple|amazon|youtube/.test(label)) score += 35;
      if (/beatport|traxsource|bandcamp/.test(label)) score -= 25;
    }
    return { source, score };
  });
  return scored.sort((a, b) => b.score - a.score).map((x) => x.source);
}

/**
 * Races all active addons in parallel and auto-chooses the best playable stream
 * without letting a slow addon stall playback:
 * - Lossless answer: waits up to 700 ms for higher-ranked addons to beat it.
 * - Lossy answer: waits up to 1.6 s for a lossless copy, then starts fast.
 */
async function resolveBuiltinJioSaavn(
  target: MatchTarget,
  signal: AbortSignal,
  onAttempt: (status: AddonLookupStatus, detail: string) => void,
): Promise<ResolvedAddonStream | null> {
  if (signal.aborted) return null;
  try {
    const candidates = await findJioSaavnAudioCandidates(target, Math.max(lengthSlackSec(), 15));
    if (signal.aborted) return null;
    if (!candidates.length) {
      onAttempt('miss', 'No strict JioSaavn match');
      return null;
    }
    for (const candidate of candidates) {
      if (signal.aborted) return null;
      let url = candidate.url;
      let kbps: number = candidate.kbps;
      let probe = await probeStreamUrl(url, null);
      if (!probe.ok && candidate.fallbackUrl) {
        url = candidate.fallbackUrl;
        kbps = 160;
        probe = await probeStreamUrl(url, null);
      }
      if (!probe.ok && candidate.fallback96Url) {
        url = candidate.fallback96Url;
        kbps = 96;
        probe = await probeStreamUrl(url, null);
      }
      if (!probe.ok) continue;
      const format: StreamFormat = {
        codec: 'aac',
        kbps,
        sampleRateHz: probe.sampleRateHz ?? 44100,
        bitDepth: null,
      };
      trackLog.d(`JioSaavn: matched "${candidate.title}" (${summary(format)})`);
      onAttempt('hit', summary(format));
      return {
        url: proxied(url),
        transport: null,
        format,
        channels: 2,
        durationSec: candidate.durationSec || null,
        configId: 'jiosaavn',
        sourceName: 'JioSaavn',
        trackId: candidate.id,
        belowRequest: false,
      };
    }
    onAttempt('probe_failed', 'JioSaavn stream probe failed');
    return null;
  } catch (error) {
    onAttempt('error', describe(error));
    return null;
  }
}

async function resolveBuiltinGaana(
  target: MatchTarget,
  signal: AbortSignal,
  onAttempt: (status: AddonLookupStatus, detail: string) => void,
): Promise<ResolvedAddonStream | null> {
  if (signal.aborted) return null;
  try {
    const candidates = await findGaanaAudioCandidates(target, Math.max(lengthSlackSec(), 15));
    if (signal.aborted) return null;
    if (!candidates.length) {
      onAttempt('miss', 'No strict Gaana match');
      return null;
    }
    for (const candidate of candidates) {
      if (signal.aborted) return null;
      const probe = await probeStreamUrl(candidate.url, candidate.transport);
      if (!probe.ok) continue;
      const format: StreamFormat = {
        codec: 'aac',
        kbps: candidate.kbps,
        sampleRateHz: probe.sampleRateHz ?? 44100,
        bitDepth: null,
      };
      trackLog.d(`Gaana: matched "${candidate.title}" (${summary(format)})`);
      onAttempt('hit', summary(format));
      return {
        url: proxied(candidate.url),
        transport: candidate.transport,
        format,
        channels: 2,
        durationSec: candidate.durationSec || null,
        configId: 'gaana',
        sourceName: 'Gaana',
        trackId: candidate.id,
        belowRequest: false,
      };
    }
    onAttempt('probe_failed', 'Gaana stream probe failed');
    return null;
  } catch (error) {
    onAttempt('error', describe(error));
    return null;
  }
}

async function resolveBuiltinFreeSource(
  kind: 'soundcloud' | 'internet-archive',
  target: MatchTarget,
  signal: AbortSignal,
  onAttempt: (status: AddonLookupStatus, detail: string) => void,
): Promise<ResolvedAddonStream | null> {
  if (signal.aborted) return null;
  const label = kind === 'soundcloud' ? 'SoundCloud' : 'Internet Archive';
  try {
    const freeSlack = Math.max(lengthSlackSec(), 15);
    const candidates =
      kind === 'soundcloud'
        ? await findSoundCloudAudioCandidates(target, freeSlack)
        : await findInternetArchiveAudioCandidates(target, freeSlack);
    if (signal.aborted) return null;
    if (!candidates.length) {
      onAttempt('miss', `No strict ${label} match`);
      return null;
    }
    for (const candidate of candidates) {
      if (signal.aborted) return null;
      const probe = await probeStreamUrl(candidate.url, null);
      if (!probe.ok) continue;
      const format: StreamFormat = {
        codec: candidate.codec,
        kbps: candidate.kbps,
        sampleRateHz: probe.sampleRateHz ?? candidate.sampleRateHz,
        bitDepth: probe.bitDepth ?? candidate.bitDepth,
      };
      trackLog.d(`${label}: matched "${candidate.title}" (${summary(format)})`);
      onAttempt('hit', summary(format));
      return {
        url: proxied(candidate.url),
        transport: null,
        format,
        channels: 2,
        durationSec: candidate.durationSec || null,
        configId: candidate.configId,
        sourceName: candidate.sourceName,
        trackId: candidate.id,
        belowRequest: false,
      };
    }
    onAttempt('probe_failed', `${label} stream probe failed`);
    return null;
  } catch (error) {
    onAttempt('error', describe(error));
    return null;
  }
}

export async function addonStreamFor(
  target: MatchTarget,
  signal?: AbortSignal,
  { exclude = null, timeoutMs = 6_000 }: { exclude?: string | null; timeoutMs?: number } = {},
): Promise<ResolvedAddonStream | null> {
  await ensureAddonsLoaded();
  if (!useAddons.getState().playFromAddons || !target.title.trim() || target.isVideo) return null;
  const rawSources = activeAddons().filter((source) => {
    if (!source.baseUrl?.trim()) return false;
    if (source.id === exclude) return false;
    if (phoneOnlyAddons.has(source.id)) return false;
    if (isNegativelyCached(source.id, target)) return false;
    if ((probeFailureCooldowns.get(source.id) ?? 0) > Date.now()) return false;
    const snap = clientFor(source).getCircuitSnapshot();
    if (snap.lastError && PHONE_ONLY_RE.test(snap.lastError)) {
      phoneOnlyAddons.add(source.id);
      return false;
    }
    if (snap.state === 'open') return false;
    if (source.bitchordAuth && snap.lastError && /no addon verification service configured/i.test(snap.lastError)) {
      return false;
    }
    return true;
  });
  const indiaPrefs = useIndiaMusic.getState();
  const useJioSaavn = indiaPrefs.jiosaavnAudio && exclude !== 'jiosaavn';
  const useGaana = indiaPrefs.gaanaAudio && exclude !== 'gaana';
  const useSoundCloud = indiaPrefs.soundcloudAudio && exclude !== 'soundcloud';
  const useArchive = indiaPrefs.archiveAudio && exclude !== 'internet-archive';
  const useFlacora = getFlacoraEnabled() && exclude !== 'flacora';
  if (!rawSources.length && !useJioSaavn && !useGaana && !useSoundCloud && !useArchive && !useFlacora) return null;
  const sources = adaptiveOrder(rawSources, target);

  const raceController = new AbortController();
  const onAbort = () => raceController.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  const attempts = new Map<string, AddonLookupAttempt>();
  const startedAt = performance.now();
  const raceTimeoutMs = Math.max(1_500, timeoutMs);

  const pickBest = (answers: (ResolvedAddonStream | null | undefined)[]): ResolvedAddonStream | null => {
    let best: ResolvedAddonStream | null = null;
    for (const answer of answers) {
      if (!answer) continue;
      if (!best || (!answer.belowRequest && best.belowRequest) || (answer.belowRequest === best.belowRequest && isBetter(answer.format, best.format))) {
        best = answer;
      }
    }
    return best;
  };

  const runs = sources.map((source, idx) => {
    const name = addonName(source);
    const waveDelayMs = idx >= 5 ? 350 : 0;
    const startMatch = async () => {
      if (waveDelayMs > 0) {
        await new Promise<void>((res) => {
          if (raceController.signal.aborted) return res();
          const t = setTimeout(res, waveDelayMs);
          raceController.signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true });
        });
        if (raceController.signal.aborted) return null;
      }
      return matchAndStream(source, target, raceController.signal, (status, detail) => {
        recordLookupOutcome(source.id, target, status);
        attempts.set(source.id, {
          configId: source.id,
          sourceName: name,
          status,
          detail,
          latencyMs: Math.round(performance.now() - startedAt),
        });
      }).catch(() => null);
    };
    return Promise.race([
      startMatch(),
      new Promise<null>((resolve) =>
        setTimeout(() => {
          if (!attempts.has(source.id)) {
            attempts.set(source.id, {
              configId: source.id,
              sourceName: name,
              status: 'error',
              detail: 'Timed out',
              latencyMs: raceTimeoutMs,
            });
          }
          resolve(null);
        }, raceTimeoutMs),
      ),
    ]);
  });
  if (useJioSaavn) {
    runs.push(
      Promise.race([
        resolveBuiltinJioSaavn(target, raceController.signal, (status, detail) => {
          attempts.set('jiosaavn', {
            configId: 'jiosaavn',
            sourceName: 'JioSaavn',
            status,
            detail,
            latencyMs: Math.round(performance.now() - startedAt),
          });
        }),
        new Promise<null>((resolve) =>
          setTimeout(() => {
            if (!attempts.has('jiosaavn')) {
              attempts.set('jiosaavn', {
                configId: 'jiosaavn',
                sourceName: 'JioSaavn',
                status: 'error',
                detail: 'Timed out',
                latencyMs: raceTimeoutMs,
              });
            }
            resolve(null);
          }, raceTimeoutMs),
        ),
      ]),
    );
  }
  const addBuiltinRace = (
    enabled: boolean,
    id: string,
    label: string,
    runner: (onAttempt: (status: AddonLookupStatus, detail: string) => void) => Promise<ResolvedAddonStream | null>,
  ) => {
    if (!enabled) return;
    runs.push(
      Promise.race([
        runner((status, detail) => {
          attempts.set(id, {
            configId: id,
            sourceName: label,
            status,
            detail,
            latencyMs: Math.round(performance.now() - startedAt),
          });
        }),
        new Promise<null>((resolve) =>
          setTimeout(() => {
            if (!attempts.has(id)) {
              attempts.set(id, {
                configId: id,
                sourceName: label,
                status: 'error',
                detail: 'Timed out',
                latencyMs: raceTimeoutMs,
              });
            }
            resolve(null);
          }, raceTimeoutMs),
        ),
      ]),
    );
  };
  addBuiltinRace(useGaana, 'gaana', 'Gaana', (cb) => resolveBuiltinGaana(target, raceController.signal, cb));
  addBuiltinRace(useSoundCloud, 'soundcloud', 'SoundCloud', (cb) =>
    resolveBuiltinFreeSource('soundcloud', target, raceController.signal, cb),
  );
  addBuiltinRace(useArchive, 'internet-archive', 'Internet Archive', (cb) =>
    resolveBuiltinFreeSource('internet-archive', target, raceController.signal, cb),
  );
  addBuiltinRace(useFlacora, 'flacora', 'Flacora', async (cb) => {
    const match = await resolveFlacoraLossless(target.title, target.artist ?? '', raceController.signal);
    if (!match) return null;
    cb('hit', 'Flacora FLAC');
    return {
      url: match.url,
      transport: null,
      durationSec: match.durationSec || null,
      configId: 'flacora',
      sourceName: 'Flacora',
      trackId: match.title,
      belowRequest: false,
      format: {
        codec: 'FLAC',
        container: 'flac',
        quality: 'LOSSLESS',
        kbps: 1411,
        sampleRateHz: 44100,
        bitDepth: 16,
      },
    };
  });
  const answers: (ResolvedAddonStream | null | undefined)[] = runs.map(() => undefined);

  return new Promise((resolve) => {
    let settled = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: ResolvedAddonStream | null) => {
      if (settled) return;
      settled = true;
      if (graceTimer) clearTimeout(graceTimer);
      signal?.removeEventListener('abort', onAbort);
      raceController.abort();
      lastLookupReport = {
        title: target.title,
        artist: target.artist ?? '',
        timestamp: Date.now(),
        attempts: [
          ...sources.map(
            (s) =>
              attempts.get(s.id) ?? {
                configId: s.id,
                sourceName: addonName(s),
                status: 'miss' as const,
                detail: 'Skipped (faster match won)',
                latencyMs: Math.round(performance.now() - startedAt),
              },
          ),
          ...(useJioSaavn
            ? [
                attempts.get('jiosaavn') ?? {
                  configId: 'jiosaavn',
                  sourceName: 'JioSaavn',
                  status: 'miss' as const,
                  detail: 'Skipped (faster match won)',
                  latencyMs: Math.round(performance.now() - startedAt),
                },
              ]
            : []),
        ],
      };
      for (const attempt of attempts.values()) {
        const prev = addonHitStats.get(attempt.configId) ?? { hits: 0, misses: 0 };
        if (attempt.status === 'hit') {
          prev.hits += 1;
          probeFailureCooldowns.delete(attempt.configId);
        } else if (attempt.status === 'miss' || attempt.status === 'duration_mismatch') {
          prev.misses += 1;
        } else if (attempt.status === 'probe_failed' && /401|403|forbidden/i.test(attempt.detail)) {
          probeFailureCooldowns.set(attempt.configId, Date.now() + PROBE_403_COOLDOWN_MS);
        } else if (attempt.status === 'error' && PHONE_ONLY_RE.test(attempt.detail)) {
          phoneOnlyAddons.add(attempt.configId);
        }
        addonHitStats.set(attempt.configId, prev);
      }
      if (attempts.size > 0) savePersistedMap(HIT_STATS_KEY, addonHitStats, 32);
      if (result && !result.belowRequest) {
        if (hitCache.size > 512) hitCache.clear();
        hitCache.set(hitCacheKey(target), result.configId);
        savePersistedMap(HIT_CACHE_KEY, hitCache, 512);
      }
      resolve(result);
    };

    const evaluate = () => {
      if (settled) return;
      const bestSoFar = pickBest(answers);
      if (bestSoFar && !bestSoFar.belowRequest && isHiResStream(bestSoFar.format)) {
        finish(bestSoFar);
        return;
      }
      const hiResPending = sources.some((s, idx) => answers[idx] === undefined && isHiResCapable(s));
      for (let i = 0; i < answers.length; i++) {
        const answer = answers[i];
        if (answer === undefined) break;
        if (answer && !answer.belowRequest) {
          if (isHiResStream(answer.format) || !hiResPending) {
            finish(bestSoFar);
            return;
          }
        }
      }
      if (answers.every((a) => a !== undefined)) {
        finish(bestSoFar);
        return;
      }
      if (bestSoFar && !graceTimer) {
        const lossyGrace = useAddons.getState().directSourceStream ? DIRECT_LOSSY_GRACE_MS : FAST_LOSSY_GRACE_MS;
        const losslessGrace = !isHiResStream(bestSoFar.format) && hiResPending ? HI_RES_GRACE_MS : FAST_LOSSLESS_GRACE_MS;
        const delay = !bestSoFar.belowRequest ? losslessGrace : lossyGrace;
        graceTimer = setTimeout(() => finish(pickBest(answers)), delay);
      }
    };

    runs.forEach((run, i) =>
      void run.then((answer) => {
        answers[i] = answer;
        evaluate();
      }),
    );
  });
}

/** The stream for an addon row the listener picked (a `src:` key), or null. */
export async function streamForKey(key: string, opts: { fresh?: boolean } = {}): Promise<ResolvedAddonStream | null> {
  await ensureAddonsLoaded();
  const parsed = parseTrackKey(key);
  const source = parsed && addonById(parsed.configId);
  if (!parsed || !source) return null;
  if (opts.fresh) clientFor(source).clearCompletedTrackCalls();
  // A stereo row picked by hand stays stereo: no Atmos hint to swap it for the immersive sibling.
  const row = rows.get(key);
  return streamOf(source, parsed.trackId, !row?.isDolbyAtmos);
}

/** Rows for the Addons search: every enabled addon at once, each addon's rows in its own order. */
export async function searchAddons(query: string): Promise<{ key: string; row: AddonTrack; source: AddonConfig }[]> {
  await ensureAddonsLoaded();
  const sources = activeAddons();
  const answers = await Promise.all(
    sources.map((source) =>
      clientFor(source)
        .search(query)
        .then((found) => found.filter((r) => r.id && r.title).map((row) => ({ row, source })))
        .catch((error: unknown) => {
          trackLog.w(`${addonName(source)}: search failed: ${describe(error)}`);
          return [];
        }),
    ),
  );
  return answers.flat().map(({ row, source }) => {
    remember(source.id, row);
    return { key: trackKey(source.id, row.id), row, source };
  });
}

/**
 * The next track's first search, asked while this one plays: searches are kept
 * ten minutes, so the track starts on a stream lookup alone. Stream URLs aren't
 * fetched ahead: they expire, and a skipped track would waste the addon's work.
 */
export async function warmAddonSearch(target: MatchTarget): Promise<void> {
  await ensureAddonsLoaded();
  if (!useAddons.getState().playFromAddons) return;
  const query = queries(target)[0];
  if (!query) return;
  for (const source of activeAddons()) void clientFor(source).search(query, target.title, target.artist ?? '').catch(() => {});
}

/** Forgets completed lookups so an explicit retry asks the addons again. */
export function clearAddonLookups(): void {
  for (const source of activeAddons()) clientFor(source).clearCompletedTrackCalls();
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
