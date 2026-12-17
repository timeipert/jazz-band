// Rootless piano voicings with voice leading.
// "Rootless" means the pianist leaves the root to the bass and plays the
// 3rd, 7th and colour tones (9th, 13th). Form A starts on the 3rd, form B on the 7th.

import type { Chord, ChordQuality } from "./types";
import type { Rng } from "./rng";

/** Intervals above the root, low to high, for forms A and B. */
const SHAPES: Record<ChordQuality, number[][]> = {
  dom7: [
    [4, 9, 10, 14], // 3 13 b7 9
    [10, 14, 16, 21], // b7 9 3 13
  ],
  min7: [
    [3, 7, 10, 14], // b3 5 b7 9
    [10, 14, 15, 19], // b7 9 b3 5
  ],
  maj7: [
    [4, 7, 11, 14], // 3 5 7 9
    [11, 14, 16, 19], // 7 9 3 5
  ],
  maj6: [
    [4, 7, 9, 14], // 3 5 6 9
    [9, 14, 16, 19], // 6 9 3 5
  ],
  dim7: [
    [3, 6, 9, 12],
    [6, 9, 12, 15],
  ],
  min7b5: [
    [3, 6, 10, 12], // b3 b5 b7 R
    [10, 12, 15, 18], // b7 R b3 b5
  ],
};

/** Dominant chords that resolve to a minor chord get b9 and b13 instead of 9 and 13. */
const ALTERED_DOM: number[][] = [
  [4, 8, 10, 13], // 3 b13 b7 b9
  [10, 13, 16, 20], // b7 b9 3 b13
];

/** Lowest note of a voicing stays in this range, so it neither muddies nor floats away. */
const LOWEST_MIN = 50; // D3
const LOWEST_MAX = 62; // D4
const CENTER = 60;

export interface VoicingContext {
  /** The chord that follows, used to choose altered tensions on a dominant. */
  next?: Chord;
  /** The voicing played before, for voice leading. */
  previous?: number[];
  /** When set, a voicing identical to this one is not chosen (a fresh shape on a repeated chord). */
  avoid?: number[];
}

const same = (a: number[], b?: number[]) => !!b && a.length === b.length && a.every((n, i) => n === b[i]);

function shapesFor(chord: Chord, next?: Chord): number[][] {
  if (chord.quality === "dom7" && next && resolvesToMinor(chord, next)) return ALTERED_DOM;
  return SHAPES[chord.quality];
}

/** V7 → i (down a fifth into a minor or half-diminished chord). */
function resolvesToMinor(dom: Chord, target: Chord): boolean {
  const fifthDown = (dom.root + 5) % 12 === target.root;
  return fifthDown && (target.quality === "min7" || target.quality === "min7b5");
}

/**
 * Voice leading between two chords. The ear follows the top voice as a melody,
 * so a jump there counts much more than movement inside the chord. A step of a
 * second is the smoothest; standing still is fine but a little dull.
 */
function leadCost(previous: number[], notes: number[]): number {
  const before = previous[previous.length - 1];
  const after = notes[notes.length - 1];
  const leap = Math.abs(after - before);
  const top = leap === 0 ? 1 : leap <= 2 ? 0 : (leap - 2) * 2.5;
  return top + movement(previous.slice(-4), notes.slice(-4)) * 0.3;
}

/** Three-note sets and their inversions: each rotation moves the lowest note up an octave. */
function inversions(intervals: number[]): number[][] {
  const out = [intervals];
  let current = intervals;
  for (let i = 1; i < intervals.length; i++) {
    current = [...current.slice(1), current[0] + 12].sort((a, b) => a - b);
    out.push(current);
  }
  return out;
}

/** All placements of all shapes inside the allowed range. */
export function voicingCandidates(chord: Chord, next?: Chord): number[][] {
  const out: number[][] = [];
  for (const shape of shapesFor(chord, next)) {
    for (let octave = 2; octave <= 6; octave++) {
      const notes = shape.map((i) => octave * 12 + chord.root + i);
      if (notes[0] >= LOWEST_MIN && notes[0] <= LOWEST_MAX) out.push(notes);
    }
  }
  return out;
}

/** Sum of the distances each voice moves. */
export function movement(a: number[], b: number[]): number {
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  let sum = 0;
  for (let i = 0; i < Math.min(x.length, y.length); i++) sum += Math.abs(x[i] - y[i]);
  return sum;
}

/**
 * Picks the voicing that moves least from the previous one, with a small random
 * term so repeated passages do not sound identical, and a pull towards the centre
 * so the hands do not drift up or down over a long tune.
 */
export function chooseVoicing(chord: Chord, ctx: VoicingContext, rng: Rng): number[] {
  const candidates = voicingCandidates(chord, ctx.next);
  let best = candidates[0];
  let bestCost = Infinity;
  for (const notes of candidates) {
    if (candidates.length > 1 && same(notes, ctx.avoid)) continue;
    const mean = notes.reduce((s, n) => s + n, 0) / notes.length;
    const lead = ctx.previous ? leadCost(ctx.previous, notes) : 0;
    const cost = lead + Math.abs(mean - CENTER - 4) * 0.5 + rng.next() * 1.5;
    if (cost < bestCost) {
      bestCost = cost;
      best = notes;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Two-handed "spread" voicings, used for held chords, accents and hits.
// The left hand plays the guide tones (3rd and 7th) in the low-middle register,
// the right hand three colour tones above them.

/** Right-hand intervals above the root (9, 11, 13 and doublings), low to high. */
const UPPER: Record<ChordQuality, number[]> = {
  dom7: [14, 21, 28], // 9 13 3
  min7: [17, 22, 26], // 11 b7 9: fourths, "So What"-like colour
  maj7: [14, 19, 23], // 9 5 7
  maj6: [14, 19, 21], // 9 5 6
  dim7: [14, 18, 21], // 9 b5 bb7
  min7b5: [17, 20, 24], // 11 b13 R
};
const UPPER_ALTERED = [13, 20, 28]; // b9 b13 3

/** Guide tones as intervals above the root: [3rd, 7th] (the 6th on a maj6 or dim7 chord). */
function guideTones(chord: Chord): [number, number] {
  const third = chord.quality === "dom7" || chord.quality === "maj7" || chord.quality === "maj6" ? 4 : 3;
  const seventh = { dom7: 10, min7: 10, maj7: 11, maj6: 9, dim7: 9, min7b5: 10 }[chord.quality];
  return [third, seventh];
}

const LH_LOWEST_MIN = 46; // Bb2
const LH_LOWEST_MAX = 57; // A3

export function spreadCandidates(chord: Chord, next?: Chord): number[][] {
  const [third, seventh] = guideTones(chord);
  const upper = chord.quality === "dom7" && next && resolvesToMinor(chord, next) ? UPPER_ALTERED : UPPER[chord.quality];
  const out: number[][] = [];
  for (const [a, b] of [
    [third, seventh],
    [seventh, third + 12],
  ]) {
    for (let octave = 2; octave <= 5; octave++) {
      const lh = [octave * 12 + chord.root + a, octave * 12 + chord.root + b];
      if (lh[0] < LH_LOWEST_MIN || lh[0] > LH_LOWEST_MAX) continue;
      for (const shape of inversions(upper.map((i) => i % 12).sort((x, y) => x - y))) {
        for (let up = octave; up <= octave + 2; up++) {
          const rh = shape.map((i) => up * 12 + chord.root + i);
          const gap = rh[0] - lh[1];
          if (gap >= 1 && gap <= 11 && rh[rh.length - 1] <= 81) out.push([...lh, ...rh]);
        }
      }
    }
  }
  return out;
}

export function chooseSpread(chord: Chord, ctx: VoicingContext, rng: Rng): number[] {
  const candidates = spreadCandidates(chord, ctx.next);
  if (candidates.length === 0) return chooseVoicing(chord, ctx, rng);
  let best = candidates[0];
  let bestCost = Infinity;
  for (const notes of candidates) {
    if (candidates.length > 1 && same(notes, ctx.avoid)) continue;
    const top = notes[notes.length - 1];
    const lead = ctx.previous ? leadCost(ctx.previous, notes) : 0;
    const cost = lead + Math.abs(top - 71) * 0.5 + rng.next() * 1.5;
    if (cost < bestCost) {
      bestCost = cost;
      best = notes;
    }
  }
  return best;
}
