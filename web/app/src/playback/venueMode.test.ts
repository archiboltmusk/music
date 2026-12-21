import { describe, expect, it } from 'vitest';
import {
  evaluatePinAttempt,
  KIOSK_LOCKOUT_MS,
  KIOSK_MAX_ATTEMPTS,
  normalizeKioskPin,
  verifyKioskPin,
} from './venueMode';

describe('venueMode kiosk PIN guard', () => {
  it('normalizes and verifies 4-digit kiosk PINs strictly', () => {
    expect(normalizeKioskPin('12a34-5')).toBe('1234');
    expect(verifyKioskPin({ kioskPin: '4829' }, '4829')).toBe(true);
    expect(verifyKioskPin({ kioskPin: '4829' }, '4820')).toBe(false);
    expect(verifyKioskPin({ kioskPin: '48' }, '48')).toBe(false);
    expect(verifyKioskPin({ kioskPin: '' }, '')).toBe(false);
  });

  it('locks out unlock attempts for 30s after 5 consecutive failures and resets on success', () => {
    let state = { failedAttempts: 0, lockedUntilMs: 0 };
    const cfg = { kioskPin: '9021' };
    const t0 = 1_000_000;

    for (let i = 0; i < KIOSK_MAX_ATTEMPTS - 1; i += 1) {
      const res = evaluatePinAttempt(state, cfg, '0000', t0 + i * 1000);
      expect(res.unlocked).toBe(false);
      expect(res.remainingLockMs).toBe(0);
      state = res.nextState;
    }

    const locked = evaluatePinAttempt(state, cfg, '0000', t0 + 5000);
    expect(locked.unlocked).toBe(false);
    expect(locked.remainingLockMs).toBe(KIOSK_LOCKOUT_MS);
    state = locked.nextState;

    const duringCooldown = evaluatePinAttempt(state, cfg, '9021', t0 + 10_000);
    expect(duringCooldown.unlocked).toBe(false);
    expect(duringCooldown.remainingLockMs).toBe(25_000);

    const afterCooldown = evaluatePinAttempt(state, cfg, '9021', t0 + 5000 + KIOSK_LOCKOUT_MS + 1);
    expect(afterCooldown.unlocked).toBe(true);
    expect(afterCooldown.nextState).toEqual({ failedAttempts: 0, lockedUntilMs: 0 });
  });
});
