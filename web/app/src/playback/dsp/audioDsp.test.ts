import { describe, expect, it } from 'vitest';
import {
  clampEqGainDb,
  DEFAULT_DSP_SETTINGS,
  detectAutoEqPreset,
  EQ_BAND_FREQUENCIES,
  EQ_PRESETS,
  isDspActive,
  isDspBypassed,
  normalizeEqBands,
  presetBandsFor,
  resolveOutputDeviceProfile,
  upsertOutputDeviceProfile,
} from './audioDsp';

describe('audioDsp', () => {
  it('exposes 10 standard octave EQ bands and valid presets', () => {
    expect(EQ_BAND_FREQUENCIES).toHaveLength(10);
    for (const preset of EQ_PRESETS) {
      expect(preset.bands).toHaveLength(10);
      for (const db of preset.bands) {
        expect(db).toBeGreaterThanOrEqual(-12);
        expect(db).toBeLessThanOrEqual(12);
      }
    }
  });

  it('clamps and normalizes EQ gains to 0.5 dB steps within [-12, 12]', () => {
    expect(clampEqGainDb(25)).toBe(12);
    expect(clampEqGainDb(-20)).toBe(-12);
    expect(clampEqGainDb(1.3)).toBe(1.5);
    expect(clampEqGainDb(Number.NaN)).toBe(0);
    expect(normalizeEqBands([20, -20])).toEqual([12, -12, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('returns preset curves and detects active DSP state accurately', () => {
    expect(presetBandsFor('airpods-max')).toHaveLength(10);
    expect(isDspActive(DEFAULT_DSP_SETTINGS)).toBe(false);
    expect(isDspBypassed(DEFAULT_DSP_SETTINGS)).toBe(true);
    expect(isDspActive({ ...DEFAULT_DSP_SETTINGS, eqEnabled: true })).toBe(true);
    expect(isDspBypassed({ ...DEFAULT_DSP_SETTINGS, eqEnabled: true })).toBe(false);
    expect(isDspActive({ ...DEFAULT_DSP_SETTINGS, eqEnabled: true, bitPerfect: true })).toBe(false);
    expect(isDspBypassed({ ...DEFAULT_DSP_SETTINGS, eqEnabled: true, bitPerfect: true })).toBe(true);
    expect(isDspActive({ ...DEFAULT_DSP_SETTINGS, crossfeed: true })).toBe(true);
    expect(isDspActive({ ...DEFAULT_DSP_SETTINGS, spatialStage: true })).toBe(true);
    expect(isDspActive({ ...DEFAULT_DSP_SETTINGS, nightMode: true })).toBe(true);
    expect(isDspActive({ ...DEFAULT_DSP_SETTINGS, vocalReduction: 0.5 })).toBe(true);
  });

  it('auto-detects Harman AutoEQ presets for supported headphones', () => {
    expect(detectAutoEqPreset('Anupam AirPods Max', true)).toBe('airpods-max');
    expect(detectAutoEqPreset('AirPods Pro', true)).toBe('airpods-pro-2');
    expect(detectAutoEqPreset('WH-1000XM5')).toBe('sony-xm5');
    expect(detectAutoEqPreset('Sennheiser HD 650')).toBe('hd600');
    expect(detectAutoEqPreset('Bose QuietComfort Ultra')).toBe('bose-qc');
    expect(detectAutoEqPreset('Beats Studio Pro')).toBe('beats-studio');
    expect(detectAutoEqPreset('MacBook Pro Speakers')).toBeNull();
  });

  it('persists and resolves per-output device AutoEQ and bit-perfect profiles', () => {
    const profiles = upsertOutputDeviceProfile({}, {
      deviceId: 'dac-fiio-btr5',
      deviceName: 'FiiO BTR5',
      eqEnabled: true,
      eqPreset: 'hd600',
      bitPerfect: true,
      updatedAt: 100,
    });

    expect(resolveOutputDeviceProfile(profiles, 'FiiO BTR5', false, 'dac-fiio-btr5')).toMatchObject({
      source: 'saved',
      bitPerfect: true,
      eqEnabled: false,
      eqPreset: 'hd600',
    });

    expect(resolveOutputDeviceProfile(profiles, 'WH-1000XM5', false, 'bt-xm5')).toMatchObject({
      source: 'autoeq',
      bitPerfect: false,
      eqEnabled: true,
      eqPreset: 'sony-xm5',
    });

    expect(resolveOutputDeviceProfile(profiles, 'MacBook Pro Speakers', false, 'builtin')).toMatchObject({
      source: 'none',
      bitPerfect: false,
      eqEnabled: false,
      eqPreset: 'flat',
    });
  });
});
