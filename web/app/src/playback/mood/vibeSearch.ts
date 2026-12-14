export interface VibeTrackEntry {
  videoId: string;
  title: string;
  artist: string;
  bpm?: number;
  energy?: number; // 0..1
  valence?: number; // 0..1
  tags?: string[];
}

const VIBE_KEYWORDS: Record<string, { energy?: [number, number]; valence?: [number, number]; bpm?: [number, number] }> = {
  chill: { energy: [0, 0.45], bpm: [60, 105] },
  night: { energy: [0, 0.5], valence: [0, 0.55] },
  acoustic: { energy: [0, 0.5] },
  sad: { energy: [0, 0.45], valence: [0, 0.35] },
  happy: { valence: [0.6, 1] },
  workout: { energy: [0.7, 1], bpm: [120, 180] },
  party: { energy: [0.65, 1], valence: [0.55, 1], bpm: [110, 150] },
  focus: { energy: [0.2, 0.55], bpm: [70, 115] },
};

function rangeScore(value: number | undefined, [min, max]: [number, number]): number {
  if (value == null) return 0;
  if (value >= min && value <= max) return 1;
  const dist = value < min ? min - value : value - max;
  return Math.max(0, 1 - dist * 2);
}

/**
 * Ranks local/cached tracks against a natural-language vibe query
 * using audio features (energy, valence, BPM) and metadata tags.
 */
export function searchByVibe(tracks: readonly VibeTrackEntry[], query: string, limit = 20): VibeTrackEntry[] {
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];

  return tracks
    .map((track) => {
      let score = 0;
      const hay = `${track.title} ${track.artist} ${(track.tags ?? []).join(' ')}`.toLowerCase();

      for (const tok of tokens) {
        if (hay.includes(tok)) score += 1.5;
        const spec = VIBE_KEYWORDS[tok];
        if (spec) {
          if (spec.energy) score += rangeScore(track.energy, spec.energy);
          if (spec.valence) score += rangeScore(track.valence, spec.valence);
          if (spec.bpm && track.bpm != null) {
            const [min, max] = spec.bpm;
            score += track.bpm >= min && track.bpm <= max ? 1 : 0;
          }
        }
      }
      return { track, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.track);
}
