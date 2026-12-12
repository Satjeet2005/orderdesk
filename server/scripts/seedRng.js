import mongoose from 'mongoose';

// Small seeded PRNG (mulberry32): the same seed always yields the same sequence, which is what
// makes the seed data reproducible. Math.random is deliberately not used anywhere in the seed.
export function createRng(seed) {
  let state = seed >>> 0;

  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // [0, 1)
  };

  const int = (min, max) => min + Math.floor(next() * (max - min + 1)); // inclusive
  const chance = (p) => next() < p;
  const pick = (items) => items[int(0, items.length - 1)];

  const weighted = (items, weights) => {
    const total = weights.reduce((a, b) => a + b, 0);
    let roll = next() * total;
    for (let i = 0; i < items.length; i++) {
      roll -= weights[i];
      if (roll < 0) return items[i];
    }
    return items[items.length - 1];
  };

  // Box-Muller transform: normally distributed value.
  const normal = (mean, sd) => {
    const u1 = 1 - next();
    const u2 = next();
    return mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  return { next, int, chance, pick, weighted, normal };
}

// Deterministic ObjectIds, so a re-seed with the same seed and `now` reproduces identical documents.
export function makeObjectId(rng) {
  return new mongoose.Types.ObjectId(
    Buffer.from(Array.from({ length: 12 }, () => rng.int(0, 255))),
  );
}
