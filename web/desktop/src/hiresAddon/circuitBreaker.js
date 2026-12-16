const cooldownUntil = new Map();

/**
 * Returns true if the given provider key is currently in cooldown.
 */
export function isCoolingDown(key) {
  const until = cooldownUntil.get(key) || 0;
  return until > Date.now();
}

/**
 * Puts a provider key on cooldown for `ms` milliseconds (default 60s).
 */
export function tripBreaker(key, ms = 60_000) {
  cooldownUntil.set(key, Date.now() + ms);
}

/**
 * Clears any active cooldown on success.
 */
export function resetBreaker(key) {
  cooldownUntil.delete(key);
}
