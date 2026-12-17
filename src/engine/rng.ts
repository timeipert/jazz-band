// Seeded random numbers. The same seed always gives the same accompaniment,
// so two versions of an algorithm can be compared on identical material.

/** Mulberry32: small, fast, good enough for musical decisions. */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    chance: (p) => next() < p,
    range: (lo, hi) => lo + next() * (hi - lo),
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (items) => items[Math.floor(next() * items.length)],
    weighted: (items, weight) => {
      const total = items.reduce((sum, item) => sum + Math.max(0, weight(item)), 0);
      let r = next() * total;
      for (const item of items) {
        r -= Math.max(0, weight(item));
        if (r <= 0) return item;
      }
      return items[items.length - 1];
    },
  };
}

export interface Rng {
  next(): number;
  chance(p: number): boolean;
  range(lo: number, hi: number): number;
  int(lo: number, hi: number): number;
  pick<T>(items: readonly T[]): T;
  weighted<T>(items: readonly T[], weight: (item: T) => number): T;
}

/**
 * Each musician draws from a stream of their own. A change in the piano code
 * then leaves the bass line and the drums of the same seed unchanged.
 */
export function streamSeed(seed: number, stream: "bass" | "drums" | "piano" | "plan"): number {
  const salt = { bass: 0x9e3779b1, drums: 0x85ebca6b, piano: 0xc2b2ae35, plan: 0x165667b1 }[stream];
  return (Math.imul(seed ^ salt, 0x27d4eb2d) ^ (seed >>> 3)) >>> 0;
}
