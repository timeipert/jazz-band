// Chord voicings and voice leading.
// "Rootless" means the pianist leaves the root to the bass and plays the
// 3rd, 7th and colour tones (9th, 13th). Form A starts on the 3rd, form B on the 7th.

import { CHORD_TONES } from "./chords";
import type { Chord, ChordQuality } from "./types";
import type { Rng } from "./rng";

/** Intervals above the root, low to high, for forms A and B. */
const SHAPES: Record<ChordQuality, number[][]> = {
  dom7: [
    [4, 9, 10, 14], // 3 13 b7 9
    [10, 14, 16, 21], // b7 9 3 13
    [4, 10, 14, 21], // 3 b7 9 13
    [10, 16, 21, 26], // b7 3 13 9
  ],
  min7: [
    [3, 7, 10, 14], // b3 5 b7 9
    [10, 14, 15, 19], // b7 9 b3 5
    [3, 10, 14, 19], // b3 b7 9 5
    [10, 15, 19, 26], // b7 b3 5 9
  ],
  maj7: [
    [4, 7, 11, 14], // 3 5 7 9
    [11, 14, 16, 19], // 7 9 3 5
    [4, 11, 14, 19], // 3 7 9 5
  ],
  maj6: [
    [4, 7, 9, 14], // 3 5 6 9
    [9, 14, 16, 19], // 6 9 3 5
    [4, 9, 14, 19], // 3 6 9 5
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

/** Voicings stay in this range, so they neither muddy nor float away. */
const LOWEST_MIN = 46; // Bb2
const LOWEST_MAX = 67; // G4
const HIGHEST = 84; // C6

function shapesFor(chord: Chord, next?: Chord): number[][] {
  if (chord.quality === "dom7" && next && resolvesToMinor(chord, next)) return ALTERED_DOM;
  return SHAPES[chord.quality];
}

/** V7 → i (down a fifth into a minor or half-diminished chord). */
function resolvesToMinor(dom: Chord, target: Chord): boolean {
  const fifthDown = (dom.root + 5) % 12 === target.root;
  return fifthDown && (target.quality === "min7" || target.quality === "min7b5");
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

/** All octave placements of the shapes that fit into the allowed range. */
function place(chord: Chord, shapes: number[][]): number[][] {
  const out: number[][] = [];
  for (const shape of shapes) {
    for (let octave = 2; octave <= 6; octave++) {
      const notes = shape.map((i) => octave * 12 + chord.root + i);
      if (notes[0] >= LOWEST_MIN && notes[0] <= LOWEST_MAX && notes[notes.length - 1] <= HIGHEST) out.push(notes);
    }
  }
  return out;
}

export function voicingCandidates(chord: Chord, next?: Chord): number[][] {
  return place(chord, shapesFor(chord, next));
}

/** Guide tones only, or with one colour tone: the lean sound of sparse playing. */
function shellShapes(chord: Chord, next?: Chord): number[][] {
  const [third, seventh] = guideTones(chord);
  const altered = chord.quality === "dom7" && !!next && resolvesToMinor(chord, next);
  const ninth = chord.quality === "min7b5" ? 17 : altered ? 13 : 14;
  return [
    [third, seventh],
    [seventh, third + 12],
    [third, seventh, ninth],
    [seventh, third + 12, ninth + 12],
  ];
}

/** Colourful shapes: quartal stacks, upper-structure triads, #11 and altered tensions. */
function richShapes(chord: Chord, next?: Chord): number[][] {
  switch (chord.quality) {
    case "dom7": {
      // Alterations belong to a dominant that resolves down a fifth or a half step.
      const resolves = !!next && ((chord.root + 5) % 12 === next.root || (chord.root + 11) % 12 === next.root);
      const altered = [
        [4, 10, 15, 20], // 3 b7 #9 b13
        [4, 10, 13, 16, 20], // 3 b7 b9 3 b13
        [10, 16, 20, 25], // b7 3 b13 b9
      ];
      if (next && resolvesToMinor(chord, next)) return altered;
      return [
        [4, 10, 14, 18, 21], // 3 b7 9 #11 13: the major triad on the 9th
        [10, 14, 16, 18, 21], // b7 9 3 #11 13
        [4, 9, 10, 14, 19], // 3 13 b7 9 5
        ...(resolves ? altered : []),
      ];
    }
    case "min7":
      return [
        [5, 10, 15, 19], // 11 b7 b3 5: the "So What" shape
        [3, 10, 14, 17], // b3 b7 9 11
        [10, 14, 15, 17, 19], // b7 9 b3 11 5
        [3, 10, 14, 17, 19],
      ];
    case "maj7":
      return [
        [4, 11, 14, 18], // 3 7 9 #11
        [4, 9, 11, 14], // 3 6 7 9
        [11, 16, 21, 26], // 7 3 6 9
      ];
    case "maj6":
      return [
        [4, 9, 14, 19, 23],
        [9, 14, 16, 19, 23],
      ];
    case "min7b5":
      return [
        [3, 6, 10, 14], // b3 b5 b7 9
        [10, 14, 15, 18, 20],
      ];
    case "dim7":
      return [[3, 9, 12, 14, 18]];
  }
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
          if (gap >= 1 && gap <= 11 && rh[rh.length - 1] <= HIGHEST) out.push([...lh, ...rh]);
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Voice leading over a whole phrase. Choosing chord by chord is short-sighted:
// a good choice now can force a jump two chords later. Here all chords of a
// phrase are chosen together (dynamic programming, "Viterbi"), so that the top
// line follows a planned contour and the lower voices move as little as possible.

export interface VoiceRequest {
  chord: Chord;
  next: Chord;
  guitar: boolean;
  /** 0 = plain shells, 1 = the richest shapes. */
  color: number;
  intensity: number;
  /** A deliberate jump is allowed here: the top voice may move far to open a new register. */
  leap?: boolean;
  /** Where the top voice of the phrase should be at this moment (MIDI note). */
  target: number;
}

export interface Candidate {
  notes: number[];
  /** How badly this kind of voicing fits the requested style. */
  style: number;
}

/**
 * All voicings that may be used for a request. The families are not switched on
 * and off: each gets a cost that depends on colour and loudness, so the sound
 * changes gradually along the curves.
 */
export function candidatesFor(request: VoiceRequest): Candidate[] {
  const { chord, next, color, intensity } = request;
  const family = (list: number[][], style: number) => list.map((notes) => ({ notes, style }));
  if (request.guitar) {
    return [
      ...family(place(chord, shellShapes(chord, next).slice(0, 2)), color * 6 + intensity * 2),
      ...family(guitarCandidates(chord, next), Math.abs(color - 0.6) * 3),
    ];
  }
  const rootless = voicingCandidates(chord, next);
  // Block chords: a rootless voicing with its top note doubled an octave lower.
  const block = rootless
    .map((notes) => [...new Set([notes[notes.length - 1] - 12, ...notes])].sort((a, b) => a - b))
    .filter((notes) => notes.length === 5 && notes[0] >= LOWEST_MIN);
  return [
    ...family(place(chord, shellShapes(chord, next)), color * 9 + intensity * 4),
    ...family(rootless, Math.abs(color - 0.45) * 4),
    ...(color > 0.3 ? family(place(chord, richShapes(chord, next)), (1 - color) * 6) : []),
    ...family(spreadCandidates(chord, next), Math.abs(intensity - 0.7) * 5 + (1 - color) * 2),
    ...(intensity > 0.5 ? family(block, (1 - intensity) * 9) : []),
  ];
}

/** Cost of going from one voicing to the next. */
export function transitionCost(from: number[], to: number[], leap = false, sameChord = false): number {
  const top = Math.abs(to[to.length - 1] - from[from.length - 1]);
  const low = Math.abs(to[0] - from[0]);
  // Each new note is compared with the closest old one: held notes cost nothing.
  const inner = to.reduce((sum, note) => sum + Math.min(...from.map((old) => Math.abs(note - old))), 0) / to.length;
  // Striking the same chord again, the pianist moves something: an identical
  // voicing, or even an unchanged top note, sounds mechanical.
  const identical = sameChord && from.length === to.length && from.every((n, i) => n === to[i]);
  const repeat = identical ? 5 : sameChord && top === 0 ? 1.2 : 0;
  if (leap) return inner * 0.3 + (top < 3 ? 2 : 0) + repeat; // a wanted jump: staying put is what costs
  return (
    (top <= 2 ? top * 0.25 : 0.5 + (top - 2) * 1.8) + // the top line moves by step
    Math.max(0, low - 4) * 0.5 + // the bottom of the hand does not jump
    inner * 0.9 +
    repeat
  );
}

/**
 * Low interval limits of arranging practice: the lowest note at which two
 * neighbouring voices at this interval still sound clear (scientific pitch,
 * C4 = MIDI 60). Below it the interval turns muddy. Sources name the octaves
 * differently; the values follow the common arranging table.
 */
const LOW_INTERVAL_LIMIT: Record<number, number> = {
  1: 52, // minor 2nd: E3
  2: 51, // major 2nd: Eb3
  3: 48, // minor 3rd: C3
  4: 46, // major 3rd: Bb2
  5: 45, // perfect 4th: A2
  6: 47, // tritone: B2
  7: 34, // perfect 5th: Bb1
};

/** Number of neighbouring voices that lie below their low interval limit. */
export function muddyIntervals(notes: number[]): number {
  let count = 0;
  for (let i = 1; i < notes.length; i++) {
    const limit = LOW_INTERVAL_LIMIT[notes[i] - notes[i - 1]];
    if (limit !== undefined && notes[i - 1] < limit) count++;
  }
  return count;
}

/** Cost of one voicing on its own. */
function placeCost(candidate: Candidate, request: VoiceRequest): number {
  const { notes } = candidate;
  const top = notes[notes.length - 1];
  const semitoneOnTop = top - notes[notes.length - 2] === 1 ? 3 : 0; // harsh under the melody
  const tooThinHigh = notes.length === 2 && request.target > 72 ? 2 : 0;
  return Math.abs(top - request.target) * 0.7 + candidate.style + semitoneOnTop + tooThinHigh + muddyIntervals(notes) * 6;
}

export function voicePhrase(requests: VoiceRequest[], previous: number[] | undefined, rng: Rng): number[][] {
  if (requests.length === 0) return [];
  const options = requests.map(candidatesFor);
  // Noise, so two passes over the same chords are not identical.
  const own = options.map((list, i) => list.map((c) => placeCost(c, requests[i]) + rng.next() * 2.2));
  const step = (i: number, old: number[], notes: number[]) =>
    transitionCost(old, notes, requests[i].leap, i > 0 && requests[i - 1].chord.symbol === requests[i].chord.symbol);

  let best = options[0].map((c, j) => own[0][j] + (previous ? step(0, previous, c.notes) : 0));
  const from: number[][] = [];
  for (let i = 1; i < options.length; i++) {
    const back: number[] = [];
    best = options[i].map((c, j) => {
      let cheapest = Infinity;
      options[i - 1].forEach((old, k) => {
        const cost = best[k] + step(i, old.notes, c.notes);
        if (cost < cheapest) {
          cheapest = cost;
          back[j] = k;
        }
      });
      return cheapest + own[i][j];
    });
    from.push(back);
  }

  let j = best.indexOf(Math.min(...best));
  const out: number[][] = [];
  for (let i = options.length - 1; i >= 0; i--) {
    out[i] = options[i][j].notes;
    if (i > 0) j = from[i - 1][j];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Guitar: three notes, the guide tones plus one colour tone, in the middle
// register, as on the middle strings of the instrument.

export function guitarCandidates(chord: Chord, next?: Chord): number[][] {
  const [third, seventh] = guideTones(chord);
  const altered = chord.quality === "dom7" && !!next && resolvesToMinor(chord, next);
  const fifth = CHORD_TONES[chord.quality][2];
  const ninth = chord.quality === "min7b5" ? 17 : altered ? 13 : 14;
  const thirteenth = chord.quality === "dom7" ? (altered ? 20 : 21) : fifth + 12;
  const shapes = [
    [third, seventh, ninth],
    [third, seventh, thirteenth],
    [seventh, third + 12, thirteenth],
    [seventh, third + 12, fifth + 12],
    [third, fifth, seventh],
    [seventh, ninth, third + 12],
  ];
  const out: number[][] = [];
  for (const shape of shapes) {
    const notes = [...shape].sort((a, b) => a - b);
    for (let octave = 2; octave <= 5; octave++) {
      const placed = notes.map((i) => octave * 12 + chord.root + i);
      if (placed[0] >= 46 && placed[0] <= 60) out.push(placed);
    }
  }
  return out;
}
