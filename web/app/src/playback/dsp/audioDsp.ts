export const EQ_BAND_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

/** Per-band Q factors: tighter peaking on 125–250 Hz cuts muddiness without thinning vocals or kick punch. */
export const EQ_BAND_Q = [0.7, 1.2, 1.8, 1.6, 1.2, 1.2, 1.4, 1.4, 1.1, 0.7] as const;

export type EqBands = readonly [number, number, number, number, number, number, number, number, number, number];

export type EqPresetId =
  | 'flat'
  | 'airpods-max'
  | 'airpods-pro-2'
  | 'sony-xm5'
  | 'hd600'
  | 'bose-qc'
  | 'beats-studio'
  | 'goboult-fluid-x-pro'
  | 'goboult-fluid-x-pro-anc'
  | 'bass-boost'
  | 'vocal-clarity'
  | 'cafe-warm'
  | 'bar-bass'
  | 'custom';


export interface EqPreset {
  id: EqPresetId;
  label: string;
  description: string;
  bands: EqBands;
}

export const ZERO_EQ_BANDS: EqBands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

export const EQ_PRESETS: readonly EqPreset[] = [
  {
    id: 'flat',
    label: 'Flat (Reference)',
    description: 'Uncolored studio response',
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    id: 'airpods-max',
    label: 'AirPods Max (AutoEQ)',
    description: 'Harman target: lifts upper-mid presence & air',
    bands: [-0.5, 0.5, 0.5, -1.0, 0.5, 1.5, 2.5, 1.5, 0.5, 1.5],
  },
  {
    id: 'airpods-pro-2',
    label: 'AirPods Pro 2 (AutoEQ)',
    description: 'Harman target: tightens sub-bass & vocal clarity',
    bands: [1.0, 0.5, -1.0, -1.5, 0.5, 1.5, 2.0, 1.0, 0.5, 1.5],
  },
  {
    id: 'sony-xm5',
    label: 'Sony WH-1000XM5 (AutoEQ)',
    description: 'Harman target: tames mid-bass bloat & opens treble',
    bands: [-1.0, -2.5, -3.5, -1.5, 1.0, 2.0, 3.0, 2.5, 1.5, 1.0],
  },
  {
    id: 'hd600',
    label: 'Sennheiser HD 600 (AutoEQ)',
    description: 'Harman target: restores deep sub-bass extension',
    bands: [4.5, 3.5, 1.5, -0.5, -0.5, 0, -0.5, 0.5, 1.0, 1.5],
  },
  {
    id: 'bose-qc',
    label: 'Bose QuietComfort (AutoEQ)',
    description: 'Harman target: cleans upper-bass warmth & opens mids',
    bands: [0.5, -1.5, -2.5, -1.0, 0.5, 1.5, 2.0, 1.5, 0.5, 1.0],
  },
  {
    id: 'beats-studio',
    label: 'Beats Studio (AutoEQ)',
    description: 'Harman target: balances heavy bass & lifts vocal clarity',
    bands: [-2.0, -3.5, -2.5, -0.5, 1.0, 2.0, 2.5, 2.0, 1.0, 1.5],
  },
  {
    id: 'goboult-fluid-x-pro',
    label: 'GOBOULT Fluid X Pro (3.5mm Aux)',
    description: 'Harman target: tightens mid-bass warmth & opens vocal clarity over aux',
    bands: [1.0, -1.5, -2.5, -1.0, 0.5, 1.5, 2.5, 2.0, 0.5, 1.0],
  },
  {
    id: 'goboult-fluid-x-pro-anc',
    label: 'GOBOULT Fluid X Pro (Wireless ANC)',
    description: 'Cuts ANC mid-bass bloom & restores SBC/AAC upper air over Bluetooth',
    bands: [1.0, -2.5, -3.0, -1.5, 0.5, 1.5, 2.5, 2.5, 1.5, 2.0],
  },
  {
    id: 'bass-boost',
    label: 'Deep Bass',
    description: 'Clean sub-bass & punch without muddying vocals',
    bands: [4.5, 4.0, 2.5, 0.5, -0.5, 0, 0.5, 1.0, 1.0, 0.5],
  },
  {
    id: 'vocal-clarity',
    label: 'Vocal Clarity',
    description: 'Brings lead vocals & acoustic detail forward',
    bands: [-1.5, -1.0, -1.0, -0.5, 1.5, 2.5, 3.0, 2.0, 1.0, 0.5],
  },
  {
    id: 'cafe-warm',
    label: 'Café Warm (Room)',
    description: 'Gentle 250 Hz mud cut & soft vocal dip so music stays under conversation',
    bands: [-0.5, 0.5, 0.5, -2.0, -1.0, -0.5, -1.5, -1.5, 0.5, 0.5],
  },
  {
    id: 'bar-bass',
    label: 'Bar & Lounge Bass',
    description: 'Warm sub-bass & tight low-end lift for low-ceiling bars and lounges',
    bands: [3.5, 3.0, 1.5, -0.5, -0.5, 0, 0.5, 1.0, 1.5, 1.0],
  },
];

export interface DspSettings {
  eqEnabled: boolean;
  eqPreset: EqPresetId;
  eqBands: number[];
  crossfeed: boolean;
  spatialStage: boolean;
  nightMode: boolean;
  /** 0 (off) to 1 (full mid-side vocal cancellation). */
  vocalReduction: number;
  /** True when Bit-Perfect Direct Mode forces a pure unity bypass of all DSP stages. */
  bitPerfect?: boolean;
}

export const DEFAULT_DSP_SETTINGS: DspSettings = {
  eqEnabled: false,
  eqPreset: 'flat',
  eqBands: [...ZERO_EQ_BANDS],
  crossfeed: false,
  spatialStage: false,
  nightMode: false,
  vocalReduction: 0,
  bitPerfect: false,
};

export function clampEqGainDb(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(-12, Math.min(12, Math.round(db * 2) / 2));
}

export function normalizeEqBands(bands: readonly number[] | undefined | null): number[] {
  return EQ_BAND_FREQUENCIES.map((_, i) => clampEqGainDb(bands?.[i] ?? 0));
}

export function presetBandsFor(preset: EqPresetId): number[] {
  const found = EQ_PRESETS.find((p) => p.id === preset);
  return found ? [...found.bands] : [...ZERO_EQ_BANDS];
}

/**
 * Matches a connected audio output device name to its Harman-target AutoEQ preset.
 */
export function detectAutoEqPreset(deviceName: string | null | undefined, isAirPods = false): EqPresetId | null {
  const name = (deviceName ?? '').trim();
  if (isAirPods || /\bairpods\b/i.test(name)) {
    return /\bmax\b/i.test(name) ? 'airpods-max' : 'airpods-pro-2';
  }
  if (!name) return null;
  if (/\b(?:wh|wf)-?1000xm[345]|sony\b.*\bxm[345]\b/i.test(name)) return 'sony-xm5';
  if (/\b(?:hd\s?600|hd\s?650|hd\s?6xx)\b/i.test(name)) return 'hd600';
  if (/\bbose\b.*\b(?:quietcomfort|qc\s?\d+|ultra)\b/i.test(name)) return 'bose-qc';
  if (/\bbeats\b.*\b(?:studio|solo)\b/i.test(name)) return 'beats-studio';
  if (/\b(?:goboult|boult)\b.*\bfluid\s?x\b|\bfluid\s?x\s?pro\b/i.test(name)) {
    return /\banc\b/i.test(name) ? 'goboult-fluid-x-pro-anc' : 'goboult-fluid-x-pro';
  }
  return null;
}

export interface OutputDeviceProfile {
  deviceId: string;
  deviceName?: string;
  eqEnabled: boolean;
  eqPreset: EqPresetId;
  eqBands?: number[];
  bitPerfect: boolean;
  updatedAt: number;
}

const OUTPUT_PROFILES_KEY = 'bitchord:output-device-profiles';
const MAX_OUTPUT_PROFILES = 32;

export function loadOutputDeviceProfiles(): Record<string, OutputDeviceProfile> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(OUTPUT_PROFILES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, OutputDeviceProfile>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveOutputDeviceProfiles(profiles: Record<string, OutputDeviceProfile>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(OUTPUT_PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Stores or updates an output device's AutoEQ & bit-perfect preference,
 * capping persisted history to the 32 most recently updated devices.
 */
export function upsertOutputDeviceProfile(
  profiles: Record<string, OutputDeviceProfile>,
  profile: Omit<OutputDeviceProfile, 'updatedAt'> & { updatedAt?: number },
): Record<string, OutputDeviceProfile> {
  const id = profile.deviceId.trim();
  if (!id) return profiles;
  const next: Record<string, OutputDeviceProfile> = {
    ...profiles,
    [id]: {
      deviceId: id,
      ...(profile.deviceName ? { deviceName: profile.deviceName.trim() } : {}),
      eqEnabled: Boolean(profile.eqEnabled),
      eqPreset: profile.eqPreset,
      ...(profile.eqBands ? { eqBands: normalizeEqBands(profile.eqBands) } : {}),
      bitPerfect: Boolean(profile.bitPerfect),
      updatedAt: profile.updatedAt ?? Date.now(),
    },
  };
  const entries = Object.entries(next);
  if (entries.length <= MAX_OUTPUT_PROFILES) return next;
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  return Object.fromEntries(entries.slice(0, MAX_OUTPUT_PROFILES));
}

/**
 * Resolves the DSP profile for the active audio output: checks exact saved `deviceId`
 * first, then falls back to Harman-target `detectAutoEqPreset` auto-matching.
 */
export function resolveOutputDeviceProfile(
  profiles: Record<string, OutputDeviceProfile>,
  deviceName: string | null | undefined,
  isAirPods = false,
  deviceId?: string | null,
): { source: 'saved' | 'autoeq' | 'none'; eqEnabled: boolean; eqPreset: EqPresetId; eqBands: number[]; bitPerfect: boolean } {
  const key = (deviceId ?? '').trim();
  if (key && profiles[key]) {
    const saved = profiles[key]!;
    return {
      source: 'saved',
      eqEnabled: saved.bitPerfect ? false : saved.eqEnabled,
      eqPreset: saved.eqPreset,
      eqBands: saved.eqBands ? normalizeEqBands(saved.eqBands) : presetBandsFor(saved.eqPreset),
      bitPerfect: saved.bitPerfect,
    };
  }
  const autoPreset = detectAutoEqPreset(deviceName, isAirPods);
  if (autoPreset) {
    return {
      source: 'autoeq',
      eqEnabled: true,
      eqPreset: autoPreset,
      eqBands: presetBandsFor(autoPreset),
      bitPerfect: false,
    };
  }
  return {
    source: 'none',
    eqEnabled: false,
    eqPreset: 'flat',
    eqBands: [...ZERO_EQ_BANDS],
    bitPerfect: false,
  };
}

export function isDspActive(settings: DspSettings): boolean {
  if (settings.bitPerfect) return false;
  return (
    settings.eqEnabled ||
    settings.crossfeed ||
    settings.spatialStage ||
    settings.nightMode ||
    settings.vocalReduction > 0.01
  );
}

export function isDspBypassed(settings: DspSettings): boolean {
  return Boolean(settings.bitPerfect) || !isDspActive(settings);
}

export interface DspChain {
  input: GainNode;
  output: GainNode;
  analyser: AnalyserNode;
  isBypassed: () => boolean;
  apply: (settings: DspSettings) => void;
  dispose: () => void;
}

function createRoomImpulse(ctx: AudioContext): AudioBuffer {
  const durationSec = 0.085;
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    data[0] = 0.72;
    const tapOffsets = ch === 0 ? [0.009, 0.017, 0.029, 0.044, 0.063] : [0.011, 0.021, 0.033, 0.049, 0.068];
    for (let i = 0; i < tapOffsets.length; i += 1) {
      const idx = Math.floor(tapOffsets[i]! * ctx.sampleRate);
      if (idx > 0 && idx < length) {
        data[idx] = (i % 2 === 0 ? 1 : -1) * 0.24 * Math.exp(-i * 0.45);
      }
    }
  }
  return buffer;
}

/**
 * Real-time WebAudio audiophile DSP chain:
 * Input -> 10-Band Parametric EQ -> Night Mode Compressor -> Headphone Crossfeed -> Vocal Remover (Mid-Side) -> Spatial Stage -> Analyser -> Output.
 */
export function createDspChain(ctx: AudioContext, destination: AudioNode): DspChain {
  const input = new GainNode(ctx, { gain: 1 });
  const output = new GainNode(ctx, { gain: 1 });
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.82;

  // 1. 10-Band Parametric EQ
  const eqFilters = EQ_BAND_FREQUENCIES.map((freq, idx) => {
    const filter = ctx.createBiquadFilter();
    filter.type = idx === 0 ? 'lowshelf' : idx === EQ_BAND_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
    filter.frequency.value = freq;
    filter.Q.value = EQ_BAND_Q[idx] ?? 1.2;
    filter.gain.value = 0;
    return filter;
  });

  // 2. Night Mode Dynamic Range Compressor (bypassed via dry/wet or gentle ratio)
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -24;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.008;
  compressor.release.value = 0.22;
  const compMakeup = new GainNode(ctx, { gain: 1.28 });
  const compWet = new GainNode(ctx, { gain: 0 });
  const compDry = new GainNode(ctx, { gain: 1 });
  const compSum = new GainNode(ctx, { gain: 1 });

  // 3. Headphone Crossfeed (subtle 0.3ms delayed low-passed opposite channel bleed)
  const cfSplitter = ctx.createChannelSplitter(2);
  const cfMerger = ctx.createChannelMerger(2);
  const cfLowL = ctx.createBiquadFilter();
  cfLowL.type = 'lowpass';
  cfLowL.frequency.value = 700;
  const cfLowR = ctx.createBiquadFilter();
  cfLowR.type = 'lowpass';
  cfLowR.frequency.value = 700;
  const cfDelayL = ctx.createDelay(0.01);
  cfDelayL.delayTime.value = 0.0003;
  const cfDelayR = ctx.createDelay(0.01);
  cfDelayR.delayTime.value = 0.0003;
  const cfDirectGain = new GainNode(ctx, { gain: 1 });
  const cfCrossGain = new GainNode(ctx, { gain: 0 });
  const cfSum = new GainNode(ctx, { gain: 1 });

  // 4. Real-Time Vocal Remover (True stereo Mid-Side L-R in vocal band 260Hz+, preserving mono sub-bass)
  const vrDry = new GainNode(ctx, { gain: 1 });
  const vrWet = new GainNode(ctx, { gain: 0 });
  const vrSplitter = ctx.createChannelSplitter(2);
  const vrInvR = new GainNode(ctx, { gain: -1 });
  const vrInvL = new GainNode(ctx, { gain: -1 });
  const vrMidHighpassL = ctx.createBiquadFilter();
  vrMidHighpassL.type = 'highpass';
  vrMidHighpassL.frequency.value = 260;
  const vrMidHighpassR = ctx.createBiquadFilter();
  vrMidHighpassR.type = 'highpass';
  vrMidHighpassR.frequency.value = 260;
  const vrSideDiffL = new GainNode(ctx, { gain: 0.72 });
  const vrSideDiffR = new GainNode(ctx, { gain: 0.72 });
  const vrBassLowpass = ctx.createBiquadFilter();
  vrBassLowpass.type = 'lowpass';
  vrBassLowpass.frequency.value = 240;
  const vrBassGain = new GainNode(ctx, { gain: 0.5 });
  const vrMerger = ctx.createChannelMerger(2);
  const vrSum = new GainNode(ctx, { gain: 1 });

  // 5. Spatial Stage (Binaural early-reflection virtualizer)
  const spConvolver = ctx.createConvolver();
  spConvolver.normalize = true;
  spConvolver.buffer = createRoomImpulse(ctx);
  const spDry = new GainNode(ctx, { gain: 1 });
  const spWet = new GainNode(ctx, { gain: 0 });
  const spSum = new GainNode(ctx, { gain: 1 });

  // True hardware-style unity bypass path vs. 5-stage FX path
  let bypassed = true;
  const bypassGain = new GainNode(ctx, { gain: 1 });
  const fxInputGain = new GainNode(ctx, { gain: 0 });

  // Wire Input -> bypassGain -> Analyser (pure unity path)
  input.connect(bypassGain);
  bypassGain.connect(analyser);

  // Wire Input -> fxInputGain -> EQ chain -> compSum
  input.connect(fxInputGain);
  let prev: AudioNode = fxInputGain;
  for (const filter of eqFilters) {
    prev.connect(filter);
    prev = filter;
  }
  prev.connect(compDry);
  prev.connect(compressor);
  compressor.connect(compMakeup);
  compMakeup.connect(compWet);
  compDry.connect(compSum);
  compWet.connect(compSum);

  // Wire compSum -> Crossfeed -> cfSum
  compSum.connect(cfSplitter);
  cfSplitter.connect(cfDirectGain, 0); // L direct
  cfDirectGain.connect(cfMerger, 0, 0);
  // Wait: we want separate L & R direct gains, so let's route direct L->L and R->R via two gains or direct unity when crossfeed off
  const cfDirectR = new GainNode(ctx, { gain: 1 });
  cfSplitter.connect(cfDirectR, 1);
  cfDirectR.connect(cfMerger, 0, 1);
  // Crossfeed L -> R and R -> L
  cfSplitter.connect(cfLowL, 0);
  cfLowL.connect(cfDelayL);
  cfDelayL.connect(cfCrossGain);
  cfCrossGain.connect(cfMerger, 0, 1);

  const cfCrossGainR = new GainNode(ctx, { gain: 0 });
  cfSplitter.connect(cfLowR, 1);
  cfLowR.connect(cfDelayR);
  cfDelayR.connect(cfCrossGainR);
  cfCrossGainR.connect(cfMerger, 0, 0);
  cfMerger.connect(cfSum);

  // Wire cfSum -> Vocal Remover -> vrSum
  cfSum.connect(vrDry);
  vrDry.connect(vrSum);

  cfSum.connect(vrSplitter);
  // L - R -> Side L (dedicated highpass so L-R and R-L never cancel each other)
  vrSplitter.connect(vrSideDiffL, 0);
  vrSplitter.connect(vrInvR, 1);
  vrInvR.connect(vrSideDiffL);
  // R - L -> Side R
  vrSplitter.connect(vrSideDiffR, 1);
  vrSplitter.connect(vrInvL, 0);
  vrInvL.connect(vrSideDiffR);
  // Preserve mono sub-bass (<240Hz) so kick & bassline stay intact
  cfSum.connect(vrBassLowpass);
  vrBassLowpass.connect(vrBassGain);

  vrSideDiffL.connect(vrMidHighpassL);
  vrMidHighpassL.connect(vrMerger, 0, 0);
  vrSideDiffR.connect(vrMidHighpassR);
  vrMidHighpassR.connect(vrMerger, 0, 1);
  vrBassGain.connect(vrMerger, 0, 0);
  vrBassGain.connect(vrMerger, 0, 1);
  vrMerger.connect(vrWet);
  vrWet.connect(vrSum);

  // Wire vrSum -> Spatial Stage -> Analyser -> Output
  vrSum.connect(spDry);
  vrSum.connect(spConvolver);
  spConvolver.connect(spWet);
  spDry.connect(spSum);
  spWet.connect(spSum);

  spSum.connect(analyser);
  analyser.connect(output);
  output.connect(destination);

  const apply = (settings: DspSettings) => {
    const now = ctx.currentTime;
    bypassed = isDspBypassed(settings);
    const bands = normalizeEqBands(settings.eqBands);
    const maxBoostDb = !bypassed && settings.eqEnabled ? Math.max(0, ...bands) : 0;
    const preampLinear = maxBoostDb > 0 ? Math.pow(10, -maxBoostDb / 20) : 1;
    bypassGain.gain.setTargetAtTime(bypassed ? 1 : 0, now, 0.015);
    fxInputGain.gain.setTargetAtTime(bypassed ? 0 : preampLinear, now, 0.015);

    eqFilters.forEach((filter, i) => {
      const targetGain = !bypassed && settings.eqEnabled ? (bands[i] ?? 0) : 0;
      filter.gain.setTargetAtTime(targetGain, now, 0.02);
    });

    const night = !bypassed && settings.nightMode ? 1 : 0;
    compWet.gain.setTargetAtTime(night, now, 0.03);
    compDry.gain.setTargetAtTime(1 - night, now, 0.03);

    const cross = !bypassed && settings.crossfeed ? 0.24 : 0;
    const direct = !bypassed && settings.crossfeed ? 0.86 : 1;
    cfDirectGain.gain.setTargetAtTime(direct, now, 0.025);
    cfDirectR.gain.setTargetAtTime(direct, now, 0.025);
    cfCrossGain.gain.setTargetAtTime(cross, now, 0.025);
    cfCrossGainR.gain.setTargetAtTime(cross, now, 0.025);

    const vr = bypassed ? 0 : Math.max(0, Math.min(1, settings.vocalReduction));
    vrWet.gain.setTargetAtTime(vr, now, 0.025);
    vrDry.gain.setTargetAtTime(1 - vr, now, 0.025);

    const spatial = !bypassed && settings.spatialStage ? 0.42 : 0;
    spWet.gain.setTargetAtTime(spatial, now, 0.03);
    spDry.gain.setTargetAtTime(!bypassed && settings.spatialStage ? 0.68 : 1, now, 0.03);
  };

  const dispose = () => {
    try {
      input.disconnect();
      output.disconnect();
      analyser.disconnect();
    } catch {
      // Ignore already-disconnected nodes.
    }
  };

  return { input, output, analyser, isBypassed: () => bypassed, apply, dispose };
}
