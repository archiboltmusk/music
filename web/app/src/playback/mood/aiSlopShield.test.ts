import { describe, expect, it } from 'vitest';
import { aiSlopPenalty } from './aiSlopShield';

describe('aiSlopPenalty', () => {
  it('penalizes 30-second streaming-bait tracks that are not interludes', () => {
    expect(aiSlopPenalty({ title: 'Viral Hook Loop', durationSec: 32, artists: [{ name: 'Unknown', id: null }] })).toBeGreaterThan(0.5);
    expect(aiSlopPenalty({ title: 'Album Intro (Interlude)', durationSec: 32, artists: [{ name: 'Artist', id: null }] })).toBe(0);
  });

  it('penalizes obvious AI-generated filler tags and leaves normal songs at 0', () => {
    expect(aiSlopPenalty({ title: 'Chill Beat (Suno AI)', durationSec: 180, artists: [{ name: 'Bot', id: null }] })).toBeGreaterThan(0.5);
    expect(aiSlopPenalty({ title: 'Dekho Ekhono Tomar Katha', durationSec: 210, artists: [{ name: 'Anupam Roy', id: null }] })).toBe(0);
  });
});
