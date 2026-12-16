import { clampEqGainDb, EQ_BAND_FREQUENCIES } from './audioDsp';

/**
 * Parses an AutoEQ `.txt` profile (either `GraphicEQ:` or EqualizerAPO `Filter N: ON PK Fc ... Gain ... Q ...`)
 * into BitChord's 10-band octave EQ (`[32..16000]` Hz).
 */
export function parseAutoEqText(text: string): number[] | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1. GraphicEQ: freq gain; freq gain; ...
  const graphicMatch = trimmed.match(/GraphicEQ:\s*(.+)/i);
  if (graphicMatch?.[1]) {
    const points: { freq: number; gain: number }[] = [];
    for (const pair of graphicMatch[1].split(';')) {
      const parts = pair.trim().split(/\s+/);
      const freq = Number(parts[0]);
      const gain = Number(parts[1]);
      if (Number.isFinite(freq) && freq > 0 && Number.isFinite(gain)) {
        points.push({ freq, gain });
      }
    }
    if (points.length >= 3) {
      points.sort((a, b) => a.freq - b.freq);
      return EQ_BAND_FREQUENCIES.map((targetFreq) => {
        if (targetFreq <= points[0]!.freq) return clampEqGainDb(points[0]!.gain);
        if (targetFreq >= points.at(-1)!.freq) return clampEqGainDb(points.at(-1)!.gain);
        for (let i = 0; i < points.length - 1; i++) {
          const a = points[i]!;
          const b = points[i + 1]!;
          if (targetFreq >= a.freq && targetFreq <= b.freq) {
            const t =
              (Math.log2(targetFreq) - Math.log2(a.freq)) /
              Math.max(1e-6, Math.log2(b.freq) - Math.log2(a.freq));
            return clampEqGainDb(a.gain + (b.gain - a.gain) * t);
          }
        }
        return 0;
      });
    }
  }

  // 2. Parametric EQ: Filter N: ON PK Fc 105 Hz Gain -3.2 dB Q 0.7
  const filters: { freq: number; gain: number; q: number }[] = [];
  const filterRe = /Filter\s+\d+:\s*ON\s+(?:PK|LSC|HSC)\s+Fc\s+([\d.]+)\s*Hz\s+Gain\s+([+-]?[\d.]+)\s*dB(?:\s+Q\s+([\d.]+))?/gi;
  for (const match of trimmed.matchAll(filterRe)) {
    const freq = Number(match[1]);
    const gain = Number(match[2]);
    const q = Number(match[3] ?? 1.41);
    if (Number.isFinite(freq) && freq > 0 && Number.isFinite(gain)) {
      filters.push({ freq, gain, q: Number.isFinite(q) && q > 0 ? q : 1.41 });
    }
  }
  if (!filters.length) return null;

  return EQ_BAND_FREQUENCIES.map((targetFreq) => {
    let sum = 0;
    for (const f of filters) {
      const octaves = Math.log2(targetFreq / f.freq);
      const sigma = Math.max(0.25, 0.7 / f.q);
      sum += f.gain * Math.exp(-(octaves * octaves) / (2 * sigma * sigma));
    }
    return clampEqGainDb(sum);
  });
}
