import { describe, expect, it } from 'vitest';
import { parseAutoEqText } from './autoeqImport';

describe('parseAutoEqText', () => {
  it('parses GraphicEQ AutoEQ profiles onto 10 octave bands', () => {
    const sample = 'GraphicEQ: 25 3.0; 64 2.0; 250 -1.5; 1000 0.0; 4000 2.5; 16000 1.0';
    const bands = parseAutoEqText(sample);
    expect(bands).not.toBeNull();
    expect(bands).toHaveLength(10);
    expect(bands![1]).toBe(2); // 64 Hz
    expect(bands![5]).toBe(0); // 1000 Hz
  });

  it('parses ParametricEQ Filter lines onto 10 octave bands', () => {
    const sample = [
      'Preamp: -4.2 dB',
      'Filter 1: ON PK Fc 64 Hz Gain 4.0 dB Q 1.0',
      'Filter 2: ON PK Fc 2000 Hz Gain -2.5 dB Q 1.4',
    ].join('\n');
    const bands = parseAutoEqText(sample);
    expect(bands).not.toBeNull();
    expect(bands![1]).toBeGreaterThan(2.5);
    expect(bands![6]).toBeLessThan(-1.5);
  });

  it('returns null for empty or invalid text', () => {
    expect(parseAutoEqText('')).toBeNull();
    expect(parseAutoEqText('not an autoeq file')).toBeNull();
  });
});
