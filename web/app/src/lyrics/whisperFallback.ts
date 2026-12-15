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
 * Placeholder entry point for on-device Whisper transcription via onnxruntime-web.
 * Returns null until a local Whisper ONNX model bundle is configured.
 */
export async function transcribeWithWhisper(
  _pcm16k: Float32Array,
  config: WhisperConfig = {},
): Promise<ReturnType<typeof segmentsToTimedLines> | null> {
  if (!config.modelUrl) return null;
  // Model inference hooks into onnxruntime-web (ort-wasm-simd-threaded.wasm).
  return null;
}
