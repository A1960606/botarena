// Deterministic pseudo-random helpers for BotArena.
// No global Math.random is used by the game engine or built-in bots.

/** Convert common seed values to a stable unsigned 32-bit integer. */
export function normalizeSeed(seed = 0) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return seed >>> 0;
  const text = String(seed ?? '0');
  // FNV-1a gives string seeds useful, repeatable integer values.
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value >>> 0;
}

/** Return a Mulberry32 PRNG function yielding values in [0, 1). */
export function mulberry32(seed = 0) {
  let state = normalizeSeed(seed);
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export const createRng = mulberry32;
export const seededRng = mulberry32;

/** Inclusive random integer using a PRNG returned by mulberry32. */
export function randomInt(rng, minimum, maximum) {
  if (typeof rng !== 'function') throw new TypeError('rng must be a function');
  const min = Math.ceil(minimum);
  const max = Math.floor(maximum);
  if (max < min) throw new RangeError('maximum must be >= minimum');
  return min + Math.floor(rng() * (max - min + 1));
}

/** Stable 32-bit hash useful when deriving independent streams. */
export function hashSeed(...parts) {
  let value = 0x811c9dc5;
  for (const part of parts) {
    const text = String(part ?? '');
    for (let i = 0; i < text.length; i += 1) {
      value ^= text.charCodeAt(i);
      value = Math.imul(value, 0x01000193) >>> 0;
    }
    value ^= 0xff;
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value >>> 0;
}

export default mulberry32;
