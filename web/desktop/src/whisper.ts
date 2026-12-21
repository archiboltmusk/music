import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface WhisperSegment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface WhisperStatus {
  available: boolean;
  binaryPath: string | null;
  modelPath: string | null;
  ffmpegPath: string | null;
  demucsPath: string | null;
  reason?: string;
}

const BINARY_CANDIDATES = [
  '/opt/homebrew/bin/whisper-cli',
  '/opt/homebrew/bin/whisper-cpp',
  '/usr/local/bin/whisper-cli',
  '/usr/local/bin/whisper-cpp',
  join(homedir(), 'Library', 'Application Support', 'Music', 'whisper', 'whisper-cli'),
];

const DEMUCS_CANDIDATES = [
  join(homedir(), 'Library', 'Application Support', 'Music', 'demucs-venv', 'bin', 'demucs'),
  join(homedir(), 'Music', 'BitChord', 'demucs-venv', 'bin', 'demucs'),
  '/opt/homebrew/bin/demucs',
  '/usr/local/bin/demucs',
  join(homedir(), '.local', 'bin', 'demucs'),
];

const FFMPEG_CANDIDATES = [
  '/opt/homebrew/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
  'ffmpeg',
];

const MODEL_DIRS = [
  join(homedir(), 'Library', 'Application Support', 'Music', 'whisper'),
  join(homedir(), 'Music', 'BitChord', 'models'),
  '/opt/homebrew/share/whisper-cpp',
  '/usr/local/share/whisper-cpp',
];

const PREFERRED_MODELS = [
  'ggml-large-v3-turbo.bin',
  'ggml-medium.bin',
  'ggml-small.bin',
  'ggml-base.bin',
  'ggml-tiny.bin',
];

const BOILERPLATE_RE =
  /\b(?:thanks?\s+for\s+watching|thank\s+you\s+for\s+watching|please\s+subscribe|like\s+and\s+subscribe|subtitles?\s+by|captions?\s+by|transcribed\s+by|amara\.org|www\.|\.com\b)\b/i;
const BRACKET_NOISE_RE = /\[[^\]]*\]|\([^)]*(?:music|singing|applause|laughter|instrumental|cheering|noise|silence|blank_audio)[^)]*\)|[♪♫♬♩]+/gi;

function findExisting(paths: readonly string[]): string | null {
  for (const p of paths) {
    if (p.includes('/') && existsSync(p)) return p;
  }
  return null;
}

function findModel(): string | null {
  for (const dir of MODEL_DIRS) {
    if (!existsSync(dir)) continue;
    try {
      const files = readdirSync(dir);
      for (const pref of PREFERRED_MODELS) {
        if (files.includes(pref)) return join(dir, pref);
      }
      const anyGgml = files.find((f) => f.startsWith('ggml-') && f.endsWith('.bin'));
      if (anyGgml) return join(dir, anyGgml);
    } catch {
      // Ignore unreadable directories.
    }
  }
  return null;
}

function normalizeForLoopCheck(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Strips non-lyric noise tags, YouTube/subtitle boilerplate, and collapses
 * classic Whisper hallucination loops (same phrase repeated 3+ times).
 */
export function sanitizeWhisperSegments(raw: readonly WhisperSegment[]): WhisperSegment[] {
  const cleaned: WhisperSegment[] = [];
  let lastNorm = '';
  let repeatCount = 0;

  for (const seg of raw) {
    const stripped = seg.text.replace(BRACKET_NOISE_RE, ' ').replace(/\s+/g, ' ').trim();
    if (!stripped || stripped.length < 2) continue;
    if (BOILERPLATE_RE.test(stripped)) continue;
    if (seg.endMs < seg.startMs) continue;

    const norm = normalizeForLoopCheck(stripped);
    if (!norm) continue;
    if (norm === lastNorm) {
      repeatCount += 1;
      if (repeatCount >= 2) continue;
    } else {
      lastNorm = norm;
      repeatCount = 0;
    }

    cleaned.push({
      startMs: Math.max(0, Math.round(seg.startMs)),
      endMs: Math.max(Math.round(seg.startMs), Math.round(seg.endMs)),
      text: stripped,
    });
  }
  return cleaned;
}

export function getWhisperStatus(): WhisperStatus {
  const binaryPath = findExisting(BINARY_CANDIDATES);
  const ffmpegPath = findExisting(FFMPEG_CANDIDATES);
  const modelPath = findModel();
  const demucsPath = findExisting(DEMUCS_CANDIDATES);

  if (!binaryPath) {
    return {
      available: false,
      binaryPath: null,
      modelPath,
      ffmpegPath,
      demucsPath,
      reason: 'whisper-cli not installed (run: brew install whisper-cpp)',
    };
  }
  if (!modelPath) {
    return {
      available: false,
      binaryPath,
      modelPath: null,
      ffmpegPath,
      demucsPath,
      reason: 'No ggml-*.bin model found in ~/Library/Application Support/Music/whisper/ or ~/Music/BitChord/models/',
    };
  }
  if (!ffmpegPath) {
    return {
      available: false,
      binaryPath,
      modelPath,
      ffmpegPath: null,
      demucsPath,
      reason: 'ffmpeg not found (run: brew install ffmpeg)',
    };
  }
  return { available: true, binaryPath, modelPath, ffmpegPath, demucsPath };
}

interface RawWhisperJson {
  transcription?: Array<{
    offsets?: { from?: number; to?: number };
    text?: string;
  }>;
}

/**
 * Optionally isolates the pure vocal stem using local `demucs` (`htdemucs`, Apple Silicon MPS
 * with automatic CPU fallback). Returns the path to `vocals.wav`, or null on unavailable/error.
 */
async function isolateVocalsWithDemucs(
  demucsPath: string,
  inputWav: string,
  outDir: string,
): Promise<string | null> {
  mkdirSync(outDir, { recursive: true });
  const stemName = basename(inputWav, extname(inputWav));
  const expectedVocal = join(outDir, 'htdemucs', stemName, 'vocals.wav');

  for (const device of ['mps', 'cpu'] as const) {
    try {
      await execFileAsync(
        demucsPath,
        ['--two-stems=vocals', '-n', 'htdemucs', '--device', device, '-o', outDir, inputWav],
        { timeout: 300_000, maxBuffer: 16 * 1024 * 1024 },
      );
      if (existsSync(expectedVocal)) return expectedVocal;
    } catch {
      // Fall through from MPS to CPU, then back to ffmpeg bandpass.
    }
  }
  return null;
}

export const WHISPER_CACHE_DIR = join(homedir(), 'Library', 'Application Support', 'Music', 'whisper', 'cache');

export interface WhisperCacheKeyInput {
  trackId: string;
  durationSec?: number | null;
  language?: string;
}

interface WhisperCachePayload {
  version: 1;
  trackId: string;
  durationSec: number | null;
  language: string;
  stemIsolated: boolean;
  savedAt: number;
  segments: WhisperSegment[];
}

/**
 * Builds a deterministic SHA-256 cache key scoped to trackId, rounded durationSec, and language.
 */
export function buildWhisperCacheKey(input: WhisperCacheKeyInput): string | null {
  const id = input.trackId.trim();
  if (!id) return null;
  const roundedDur = typeof input.durationSec === 'number' && Number.isFinite(input.durationSec)
    ? Math.max(0, Math.round(input.durationSec))
    : -1;
  const lang = (input.language ?? 'auto').trim().toLowerCase() || 'auto';
  return createHash('sha256').update(`v1|${id}|${roundedDur}|${lang}`).digest('hex').slice(0, 32);
}

export function readCachedWhisperSegments(
  input: WhisperCacheKeyInput,
  cacheDir = WHISPER_CACHE_DIR,
): { segments: WhisperSegment[]; stemIsolated: boolean } | null {
  const key = buildWhisperCacheKey(input);
  if (!key) return null;
  const filePath = join(cacheDir, `${key}.json`);
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<WhisperCachePayload>;
    if (raw.version !== 1 || !Array.isArray(raw.segments)) return null;
    const segments = sanitizeWhisperSegments(raw.segments);
    if (segments.length === 0) return null;
    return { segments, stemIsolated: Boolean(raw.stemIsolated) };
  } catch {
    return null;
  }
}

export function writeCachedWhisperSegments(
  input: WhisperCacheKeyInput,
  segments: readonly WhisperSegment[],
  stemIsolated: boolean,
  cacheDir = WHISPER_CACHE_DIR,
): boolean {
  const key = buildWhisperCacheKey(input);
  if (!key || segments.length === 0) return false;
  try {
    mkdirSync(cacheDir, { recursive: true });
    const payload: WhisperCachePayload = {
      version: 1,
      trackId: input.trackId.trim(),
      durationSec: typeof input.durationSec === 'number' && Number.isFinite(input.durationSec)
        ? Math.max(0, Math.round(input.durationSec))
        : null,
      language: (input.language ?? 'auto').trim().toLowerCase() || 'auto',
      stemIsolated,
      savedAt: Date.now(),
      segments: [...segments],
    };
    writeFileSync(join(cacheDir, `${key}.json`), JSON.stringify(payload), 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Converts [audioSource] (local path or http(s) URL) to WAV via ffmpeg,
 * isolates vocals via Demucs when installed (falling back to an ffmpeg vocal bandpass),
 * runs local Metal-accelerated `whisper-cli` with anti-hallucination thresholds and JSON output,
 * and returns sanitized timed segments. Uses a persistent on-device cache when `trackId` is supplied.
 */
export async function transcribeAudioWithWhisper(
  audioSource: string,
  opts?: { language?: string; prompt?: string; trackId?: string; durationSec?: number | null; forceRefresh?: boolean; cacheDir?: string },
): Promise<{ ok: boolean; segments?: WhisperSegment[]; stemIsolated?: boolean; cached?: boolean; error?: string }> {
  if (opts?.trackId && !opts.forceRefresh) {
    const cached = readCachedWhisperSegments(
      { trackId: opts.trackId, durationSec: opts.durationSec, language: opts.language },
      opts.cacheDir,
    );
    if (cached) {
      return { ok: true, segments: cached.segments, stemIsolated: cached.stemIsolated, cached: true };
    }
  }

  const status = getWhisperStatus();
  if (!status.available || !status.binaryPath || !status.modelPath || !status.ffmpegPath) {
    return { ok: false, error: status.reason ?? 'Whisper unavailable' };
  }
  const src = audioSource.trim();
  if (!src) return { ok: false, error: 'Missing audio source' };

  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const stereoWavPath = join(tmpdir(), `bitchord-demucs-in-${stamp}.wav`);
  const demucsOutDir = join(tmpdir(), `bitchord-demucs-out-${stamp}`);
  const wavPath = join(tmpdir(), `bitchord-whisper-${stamp}.wav`);
  const jsonBase = join(tmpdir(), `bitchord-whisper-${stamp}`);
  const jsonPath = `${jsonBase}.json`;
  let stemIsolated = false;

  try {
    let whisperInputSrc = src;
    let useVocalBandpass = true;

    if (status.demucsPath) {
      await execFileAsync(
        status.ffmpegPath,
        ['-y', '-i', src, '-vn', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', stereoWavPath],
        { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
      );
      const isolated = await isolateVocalsWithDemucs(status.demucsPath, stereoWavPath, demucsOutDir);
      if (isolated) {
        whisperInputSrc = isolated;
        useVocalBandpass = false;
        stemIsolated = true;
      }
    }

    const ffmpegArgs = useVocalBandpass
      ? [
          '-y',
          '-i', whisperInputSrc,
          '-vn',
          '-af', 'pan=mono|c0=0.5*c0+0.5*c1,highpass=f=180,lowpass=f=4200,dynaudnorm=f=150:g=15',
          '-ar', '16000',
          '-ac', '1',
          '-c:a', 'pcm_s16le',
          wavPath,
        ]
      : [
          '-y',
          '-i', whisperInputSrc,
          '-vn',
          '-af', 'dynaudnorm=f=150:g=15',
          '-ar', '16000',
          '-ac', '1',
          '-c:a', 'pcm_s16le',
          wavPath,
        ];

    await execFileAsync(status.ffmpegPath, ffmpegArgs, { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });

    const args = [
      '-m', status.modelPath,
      '-f', wavPath,
      '-oj',
      '-of', jsonBase,
      '-sow',
      '-wt', '0.01',
      '-et', '2.40',
      '-lpt', '-1.00',
      '-nth', '0.60',
      '-l', opts?.language || 'auto',
    ];
    const cleanPrompt = (opts?.prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
    if (cleanPrompt) {
      args.push('--prompt', cleanPrompt);
    }

    await execFileAsync(status.binaryPath, args, { timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });

    if (!existsSync(jsonPath)) {
      return { ok: false, error: 'Whisper did not produce JSON output' };
    }
    const parsed = JSON.parse(readFileSync(jsonPath, 'utf8')) as RawWhisperJson;
    const rawSegments: WhisperSegment[] = (parsed.transcription ?? []).map((item) => ({
      startMs: Math.max(0, Math.round(item.offsets?.from ?? 0)),
      endMs: Math.max(0, Math.round(item.offsets?.to ?? 0)),
      text: (item.text ?? '').trim(),
    }));
    const segments = sanitizeWhisperSegments(rawSegments);
    if (segments.length === 0) {
      return { ok: false, error: 'Whisper filtered out all output (noise/hallucination detected).' };
    }

    if (opts?.trackId) {
      writeCachedWhisperSegments(
        { trackId: opts.trackId, durationSec: opts.durationSec, language: opts.language },
        segments,
        stemIsolated,
        opts.cacheDir,
      );
    }

    return { ok: true, segments, stemIsolated, cached: false };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    try { if (existsSync(stereoWavPath)) unlinkSync(stereoWavPath); } catch { /* ignore */ }
    try { if (existsSync(demucsOutDir)) rmSync(demucsOutDir, { recursive: true, force: true }); } catch { /* ignore */ }
    try { if (existsSync(wavPath)) unlinkSync(wavPath); } catch { /* ignore */ }
    try { if (existsSync(jsonPath)) unlinkSync(jsonPath); } catch { /* ignore */ }
  }
}
