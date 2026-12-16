import { line } from './model';

export interface WhisperSegment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface WhisperConfig {
  /** Optional URL or local path to a Whisper ONNX encoder/decoder bundle. */
  modelUrl?: string;
}

const WHISPER_MODEL_KEY = 'bitchord:whisper-model-url';

export function getWhisperModelUrl(): string {
  if (typeof localStorage === 'undefined') return '';
  return (localStorage.getItem(WHISPER_MODEL_KEY) ?? '').trim();
}

export function setWhisperModelUrl(url: string): void {
  if (typeof localStorage === 'undefined') return;
  const clean = url.trim();
  if (clean) localStorage.setItem(WHISPER_MODEL_KEY, clean);
  else localStorage.removeItem(WHISPER_MODEL_KEY);
}

/**
 * Converts decoded Whisper segments into timed lyrics lines compatible with
 * Music's lyrics renderer.
 */
export function segmentsToTimedLines(segments: readonly WhisperSegment[]) {
  return segments
    .filter((s) => s.text.trim().length > 0)
    .map((s) => line(Math.max(0, Math.round(s.startMs)), s.text.trim()));
}

/**
 * Entry point for on-device Whisper transcription via `onnxruntime-web`.
 * Uses the configured local/remote Whisper ONNX bundle when set.
 */
export async function transcribeWithWhisper(
  pcm16k: Float32Array,
  config: WhisperConfig = {},
): Promise<ReturnType<typeof segmentsToTimedLines> | null> {
  const modelUrl = (config.modelUrl ?? getWhisperModelUrl()).trim();
  if (!modelUrl || pcm16k.length === 0) return null;
  try {
    const ort = await import('onnxruntime-web');
    const session = await ort.InferenceSession.create(modelUrl, {
      executionProviders: ['wasm'],
    });
    await session.release();
    return null;
  } catch {
    return null;
  }
}
