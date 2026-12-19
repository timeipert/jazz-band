// Chord voicings and voice leading.
// "Rootless" means the pianist leaves the root to the bass and plays the
// 3rd, 7th and colour tones (9th, 13th). Form A starts on the 3rd, form B on the 7th.

import { CHORD_TONES, colored } from "./chords";
import { guitarCandidates as playableGuitarDrops, guitarFunkCandidates, guitarRichCandidates, guitarShellCandidates } from "./guitar";
import { DEFAULT_WEIGHTS, total } from "./rules";
import type { Penalties, RuleId, RuleWeights } from "./rules";
import type { Chord, ChordQuality, Feel } from "./types";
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
  sus7: [
    [5, 7, 10, 14], // 4 5 b7 9
    [10, 14, 17, 19], // b7 9 4 5
    [5, 10, 14, 21], // 4 b7 9 13
  ],
  aug7: [
    [4, 8, 10, 14], // 3 #5 b7 9
    [10, 14, 16, 20], // b7 9 3 #5
  ],
  min6: [
    [3, 7, 9, 14], // b3 5 6 9
    [9, 14, 15, 19], // 6 9 b3 5
  ],
  minMaj7: [
    [3, 7, 11, 14], // b3 5 7 9
    [11, 14, 15, 19], // 7 9 b3 5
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
  return fifthDown && ["min7", "min7b5", "min6", "minMaj7"].includes(target.quality);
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
      const notes = colored(chord, shape).map((i) => octave * 12 + chord.root + i);
      if (notes[0] >= LOWEST_MIN && notes[0] <= LOWEST_MAX && notes[notes.length - 1] <= HIGHEST) out.push(notes);
    }
  }
  return out;
}

export function voicingCandidates(chord: Chord, next?: Chord): number[][] {
  return place(chord, [...shapesFor(chord, next), ...tensionShapes(chord)]);
}

/** Guide tones with everything the symbol writes, for tensions the usual shapes lack. */
function tensionShapes(chord: Chord): number[][] {
  if (!chord.color?.add.length) return [];
  const [third, seventh] = colored(chord, guideTones(chord)).sort((a, b) => a - b);
  const above = chord.color.add.map((i) => i + 12).filter((i) => i % 12 !== third && i % 12 !== seventh);
  return [
    [third, seventh, ...above].sort((a, b) => a - b),
    [seventh, third + 12, ...above.map((i) => i + 12)].sort((a, b) => a - b),
    // Close position with the ninth, for a tension that would otherwise stick out.
    colored(chord, [seventh, 14, third + 12, ...above]),
    colored(chord, [third, ...above.map((i) => i - 12), seventh, 14]),
  ];
}

/** Penalty points of a voicing that leaves out what the symbol writes. */
function unwritten(chord: Chord, notes: number[]): number {
  const missing = chord.color?.add.filter((i) => !notes.some((n) => (n - chord.root + 120) % 12 === i)).length ?? 0;
  return missing * 3;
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
    case "sus7":
      return [
        [10, 14, 17, 21], // b7 9 4 13
        [5, 10, 14, 19, 21],
      ];
    case "aug7":
      return [[4, 10, 14, 18, 20]]; // 3 b7 9 #11 b13
    case "min6":
      return [[3, 9, 14, 19, 24]];
    case "minMaj7":
      return [[3, 11, 14, 19, 21]];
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
  sus7: [14, 19, 21], // 9 5 13
  aug7: [14, 20, 24], // 9 #5 R
  min6: [14, 19, 24], // 9 5 R
  minMaj7: [14, 19, 26], // 9 5 9
};
const UPPER_ALTERED = [13, 20, 28]; // b9 b13 3

/** Guide tones as intervals above the root: [3rd, 7th] (the 6th on a maj6 or dim7 chord). */
function guideTones(chord: Chord): [number, number] {
  const third = chord.quality === "sus7" ? 5 : ["dom7", "maj7", "maj6", "aug7"].includes(chord.quality) ? 4 : 3;
  const seventh = { dom7: 10, min7: 10, maj7: 11, maj6: 9, dim7: 9, min7b5: 10, sus7: 10, aug7: 10, min6: 9, minMaj7: 11 }[chord.quality];
  return [chord.color?.swap[third] ?? third, chord.color?.swap[seventh] ?? seventh];
}

const LH_LOWEST_MIN = 46; // Bb2
const LH_LOWEST_MAX = 57; // A3

export function spreadCandidates(chord: Chord, next?: Chord): number[][] {
  const [third, seventh] = guideTones(chord);
  const usual = colored(chord, chord.quality === "dom7" && next && resolvesToMinor(chord, next) ? UPPER_ALTERED : UPPER[chord.quality]);
  // What the symbol writes takes the first places of the right hand.
  const written = (chord.color?.add ?? []).filter((i) => i !== third && i !== seventh);
  const upper = written.length ? [...written, ...usual.filter((i) => !written.includes(i % 12))].slice(0, 3) : usual;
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
  /** Sounding melody MIDI notes at this stroke, if a melody is present. */
  melody?: number[];
  /** Musical feel of the phrase, used to bias register, density, and grip style. */
  feel?: Feel;
}

export type Family = "shell" | "rootless" | "rich" | "spread";

export interface Candidate {
  notes: number[];
  family: Family;
  /** How badly this kind of voicing fits the requested colour and loudness. */
  style: number;
}

/**
 * All voicings that may be used for a request. The families are not switched on
 * and off by the curves: each gets a cost that depends on colour and loudness,
 * so the sound changes gradually. A family whose rule has weight 0 is left out;
 * if that leaves nothing, the rootless voicings are used.
 */
export function candidatesFor(request: VoiceRequest, weights: RuleWeights = DEFAULT_WEIGHTS): Candidate[] {
  const { chord, next, color, intensity, feel } = request;
  // A family with a weight below 1 is chosen less readily, above 1 more readily.
  const family = (name: Family, list: number[][], style: number) =>
    weights[name] > 0 ? list.map((notes) => ({ notes, family: name, style: style + (1 - weights[name]) * 5 + unwritten(chord, notes) })) : [];
  const rootless = voicingCandidates(chord, next);
  const alteredDom = chord.quality === "dom7" && !!next && resolvesToMinor(chord, next);
  const funk = feel === "funk";
  const ballad = feel === "ballad";
  const afro = feel === "afro";
  const latin = feel === "bossa" || feel === "samba";

  const guitarDrops = request.guitar ? playableGuitarDrops(chord, alteredDom) : [];
  const guitarShells = request.guitar ? guitarShellCandidates(chord, alteredDom) : [];
  const guitarFunk = request.guitar && funk ? guitarFunkCandidates(chord, alteredDom) : [];

  const keysShellRaw = !request.guitar ? place(chord, shellShapes(chord, next)) : [];
  const keysRootless = !request.guitar ? rootless : [];
  const keysRich = !request.guitar && color > 0.3 ? place(chord, richShapes(chord, next)) : [];
  const keysUpper = (list: number[][]) => {
    if (!funk && !afro) return list;
    const tight = funk ? list.filter((notes) => notes.length <= 4 && notes[0] >= 52) : list.filter((notes) => notes[0] >= 52);
    if (tight.length > 0) return tight;
    const high = list.filter((notes) => notes[0] >= 52);
    return high.length > 0 ? high : list;
  };
  const keysShell = keysUpper(keysShellRaw);
  const keysRoot = keysUpper(keysRootless);
  const keysRichUpper = funk
    ? keysRich.filter((notes) => notes.length <= 4 && notes[0] >= 52)
    : keysUpper(keysRich);

  const spreadPenalty = funk ? 14 : afro ? 8 : latin ? 5 : 0;
  const spreadStyle = ballad
    ? Math.abs(intensity - 0.45) * 2.5 + (1 - color) * 1.5
    : Math.abs(intensity - 0.7) * 5 + (1 - color) * 2 + spreadPenalty;
  const richStyle = ballad
    ? (1 - color) * 4
    : latin
      ? (1 - color) * 5.5
      : (1 - color) * 8;

  const all = request.guitar
    ? funk
      ? [
          ...family("shell", guitarFunk.filter((n) => n.length <= 3), Math.max(0, color * 2 - 0.5)),
          ...family("rootless", guitarFunk, Math.abs(color - 0.5) * 2.5),
          ...family("shell", guitarShells, 9),
          ...family("rootless", guitarDrops, 10),
        ]
      : [
          ...family("shell", guitarShells, color * 8 + intensity * 2.5),
          ...family("rootless", guitarDrops, Math.abs(color - 0.5) * 4),
          ...(color > 0.3 ? family("rich", guitarRichCandidates(chord, alteredDom), (1 - color) * 6) : []),
        ]
    : [
        ...family("shell", keysShell, funk ? color * 3 + intensity : color * 11 + intensity * 4),
        ...family("rootless", keysRoot, funk ? Math.abs(color - 0.45) * 2.5 : latin ? Math.abs(color - 0.45) * 3.5 : Math.abs(color - 0.45) * 5),
        ...(color > 0.3 ? family("rich", keysRichUpper, richStyle) : []),
        ...(funk ? [] : family("spread", spreadCandidates(chord, next), spreadStyle)),
      ];
  // Voicings with none of what the symbol writes are only a last resort.
  const wanted = chord.color?.add ?? [];
  const faithful = wanted.length ? all.filter((c) => c.notes.some((n) => wanted.includes((n - chord.root + 120) % 12))) : all;
  if (faithful.length > 0) return faithful;
  if (all.length > 0) return all;
  return (request.guitar ? guitarDrops : rootless).map((notes) => ({ notes, family: "rootless", style: 0 }));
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

/** Top voice above this note (D5) sounds thin and shrill in comping. */
const TOP_CEILING = 74;

/** Keeps the terms that count and multiplies them by their weights. */
function weighted(terms: Penalties, weights: RuleWeights): Penalties {
  const out: Penalties = {};
  for (const [id, points] of Object.entries(terms) as [RuleId, number][]) {
    const value = points * weights[id];
    if (value > 0) out[id] = value;
  }
  return out;
}

/**
 * What makes a voicing sound hollow, crowded or shrill. The rules come from the
 * listening marks of 2026-12-17: spots judged good were close four-note
 * voicings in the middle register; spots judged odd had holes between the
 * voices, doubled notes, three notes within a few steps, or a very high top.
 */
function shapeTerms(notes: number[]): Penalties {
  let gaps = 0;
  let cluster = 0;
  for (let i = 1; i < notes.length; i++) {
    const gap = notes[i] - notes[i - 1];
    // The two hands may sit a little further apart at the bottom than higher up.
    gaps += Math.max(0, gap - (i === 1 ? 9 : 7)) * 1.5;
    if (i >= 2 && gap <= 2 && notes[i - 1] - notes[i - 2] <= 2) cluster += 3;
  }
  return {
    gaps,
    cluster,
    ceiling: Math.max(0, notes[notes.length - 1] - TOP_CEILING) * 1.5,
    doubled: (notes.length - new Set(notes.map((n) => n % 12)).size) * 2.5,
  };
}

export const shapeCost = (notes: number[]): number => total(shapeTerms(notes));

/** Penalty points of one voicing on its own. */
export function placeTerms(candidate: Candidate, request: VoiceRequest, weights: RuleWeights = DEFAULT_WEIGHTS): Penalties {
  const { notes } = candidate;
  const top = notes[notes.length - 1];
  const tooThinHigh = notes.length === 2 && request.target > 67 ? 2 : 0;
  let melodyPenalty = 0;
  if (request.melody?.length) {
    for (const m of request.melody) {
      if (top >= m) melodyPenalty += (top - m + 1) * 2.5;
      for (const n of notes) {
        const diff = Math.abs(m - n);
        if (diff === 1 || diff === 13) melodyPenalty += 4.5;
      }
    }
  }
  return {
    ...weighted(
      {
        register: Math.abs(top - request.target) * 0.7 + tooThinHigh,
        muddy: muddyIntervals(notes) * 6,
        semitoneTop: top - notes[notes.length - 2] === 1 ? 3 : 0, // harsh under the melody
        melody: melodyPenalty,
        ...shapeTerms(notes),
      },
      weights,
    ),
    // How well the family fits the colour and loudness lines is listed under its name.
    ...(candidate.style > 0 ? { [candidate.family]: candidate.style } : {}),
  };
}

// The terms of a step from one voicing to the next. The search evaluates many
// millions of steps, so the numbers are written into one reused array.
const STEP_RULES = ["stepTop", "bottom", "inner", "noRepeat", "thickness", "jumps", "guideLine"] as const;
const terms = new Float64Array(STEP_RULES.length);

/**
 * The cost of not connecting the guide tones of two chords: the 7th of the old chord should
 * move by a step (or stay) to the 3rd of the new one, or the 3rd to the 7th (ii-V: the same note).
 * Looks only at the notes of the two voicings; 0 when either chord is unknown.
 */
function guideLineCost(from: number[], to: number[], chords?: [Chord, Chord]): number {
  if (!chords || chords[0].symbol === chords[1].symbol) return 0;
  const [oldThird, oldSeventh] = guideTones(chords[0]);
  const [newThird, newSeventh] = guideTones(chords[1]);
  const pick = (notes: number[], root: number, interval: number) => notes.filter((n) => (n - root - interval + 120) % 12 === 0);
  let best = 12;
  for (const [a, b] of [
    [pick(from, chords[0].root, oldSeventh), pick(to, chords[1].root, newThird)],
    [pick(from, chords[0].root, oldThird), pick(to, chords[1].root, newSeventh)],
  ]) {
    for (const x of a) for (const y of b) best = Math.min(best, Math.abs(x - y));
  }
  return best <= 2 ? 0 : Math.min(4, (best - 2) * 0.8);
}

function measureStep(from: number[], to: number[], leap: boolean, sameChord: boolean, weights: RuleWeights, chords?: [Chord, Chord]): void {
  const top = Math.abs(to[to.length - 1] - from[from.length - 1]);
  // Each new note is compared with the closest old one: held notes cost nothing.
  let inner = 0;
  for (const note of to) {
    let nearest = 128;
    for (const old of from) nearest = Math.min(nearest, Math.abs(note - old));
    inner += nearest;
  }
  inner /= to.length;
  // Striking the same chord again, the pianist moves something: an identical
  // voicing, or even an unchanged top note, sounds mechanical.
  let identical = sameChord && from.length === to.length;
  for (let i = 0; identical && i < to.length; i++) identical = from[i] === to[i];
  const noRepeat = identical ? 7 : sameChord && top === 0 ? 1.2 : 0;
  // The thickness of the sound changes gradually, not from two notes to five.
  const thickness = Math.abs(to.length - from.length) * 1.5;
  // With a wanted jump, staying put is what costs.
  const jump = leap && weights.jumps > 0;
  terms[0] = jump ? 0 : (top <= 2 ? top * 0.25 : 0.5 + (top - 2) * 1.8) * weights.stepTop;
  terms[1] = jump ? 0 : Math.max(0, Math.abs(to[0] - from[0]) - 4) * 0.5 * weights.bottom;
  terms[2] = inner * (jump ? 0.3 : 0.9) * weights.inner;
  terms[3] = noRepeat * weights.noRepeat;
  terms[4] = thickness * weights.thickness;
  terms[5] = jump && top < 3 ? 2 * weights.jumps : 0;
  terms[6] = weights.guideLine > 0 ? guideLineCost(from, to, chords) * weights.guideLine : 0;
}

/** Penalty points for going from one voicing to the next, as one sum. */
export function transitionCost(from: number[], to: number[], leap = false, sameChord = false, weights: RuleWeights = DEFAULT_WEIGHTS, chords?: [Chord, Chord]): number {
  measureStep(from, to, leap, sameChord, weights, chords);
  return terms[0] + terms[1] + terms[2] + terms[3] + terms[4] + terms[5] + terms[6];
}

/** The same points listed per rule. */
export function transitionTerms(from: number[], to: number[], leap = false, sameChord = false, weights: RuleWeights = DEFAULT_WEIGHTS, chords?: [Chord, Chord]): Penalties {
  measureStep(from, to, leap, sameChord, weights, chords);
  const out: Penalties = {};
  STEP_RULES.forEach((id, i) => {
    if (terms[i] > 0) out[id] = terms[i];
  });
  return out;
}

/** How the voicing of one stroke came about, for the page to show. */
export interface Choice {
  notes: number[];
  family: Family;
  /** Penalty points per rule, including those of the step from the chord before. */
  penalties: Penalties;
  /** The best other voicings for this spot, between the same neighbours. Computed when asked for. */
  alternatives(): { notes: number[]; family: Family; penalties: Penalties }[];
}

const ALTERNATIVES = 4;

export function voicePhrase(
  requests: VoiceRequest[],
  previous: number[] | undefined,
  rng: Rng,
  weights: RuleWeights = DEFAULT_WEIGHTS,
): Choice[] {
  if (requests.length === 0) return [];
  const options = requests.map((r) => candidatesFor(r, weights));
  // Chance, so two passes over the same chords are not identical.
  const own = options.map((list, i) => list.map((c) => total(placeTerms(c, requests[i], weights)) + rng.next() * 2.2 * weights.chance));
  const sameAsBefore = (i: number) => i > 0 && requests[i - 1].chord.symbol === requests[i].chord.symbol;
  const step = (i: number, old: number[], notes: number[]) =>
    transitionTerms(old, notes, requests[i].leap, sameAsBefore(i), weights, i > 0 ? [requests[i - 1].chord, requests[i].chord] : undefined);
  const stepSum = (i: number, old: number[], notes: number[]) =>
    transitionCost(old, notes, requests[i].leap, sameAsBefore(i), weights, i > 0 ? [requests[i - 1].chord, requests[i].chord] : undefined);

  let best = options[0].map((c, j) => own[0][j] + (previous ? stepSum(0, previous, c.notes) : 0));
  const from: number[][] = [];
  for (let i = 1; i < options.length; i++) {
    const back: number[] = [];
    best = options[i].map((c, j) => {
      let cheapest = Infinity;
      options[i - 1].forEach((old, k) => {
        const cost = best[k] + stepSum(i, old.notes, c.notes);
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
  const path: Candidate[] = [];
  for (let i = options.length - 1; i >= 0; i--) {
    path[i] = options[i][j];
    if (i > 0) j = from[i - 1][j];
  }

  return path.map((chosen, i) => {
    const before = i > 0 ? path[i - 1].notes : previous;
    const points = (c: Candidate): Penalties => {
      const out = placeTerms(c, requests[i], weights);
      if (before) {
        for (const [id, x] of Object.entries(step(i, before, c.notes)) as [RuleId, number][]) out[id] = (out[id] ?? 0) + x;
      }
      return out;
    };
    // Alternatives are ranked including the way on to the next chord.
    const alternatives = () => {
    const onward = (c: Candidate) => (i + 1 < path.length ? total(step(i + 1, c.notes, path[i + 1].notes)) : 0);
    return options[i]
      .filter((c) => c.notes.join() !== chosen.notes.join())
      .map((c) => ({ c, cost: total(points(c)) + onward(c) }))
      .sort((a, b) => a.cost - b.cost)
      .filter((a, k, all) => all.findIndex((b) => b.c.notes.join() === a.c.notes.join()) === k)
      .slice(0, ALTERNATIVES)
      .map(({ c }) => ({ notes: c.notes, family: c.family, penalties: points(c) }));
    };
    return { notes: chosen.notes, family: chosen.family, penalties: points(chosen), alternatives };
  });
}

// ---------------------------------------------------------------------------
// Guitar: physically playable 3-note shells, Drop-2 and Drop-3 voicings (guitar.ts).
export function guitarCandidates(chord: Chord, next?: Chord): number[][] {
  return playableGuitarDrops(chord, chord.quality === "dom7" && !!next && resolvesToMinor(chord, next));
}
