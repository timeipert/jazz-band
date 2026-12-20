// Chord symbols, chord tones and chord scales.

import type { Chord, ChordQuality } from "./types";

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const SUFFIX_QUALITY: Record<string, ChordQuality> = {
  "7": "dom7",
  m7: "min7",
  "-7": "min7",
  maj7: "maj7",
  "^7": "maj7",
  "": "maj6",
  "6": "maj6",
  dim7: "dim7",
  o7: "dim7",
  m7b5: "min7b5",
  "ø7": "min7b5",
  "ø": "min7b5",
  // Common spellings for the same families; the players choose the tensions.
  m: "min7",
  "-": "min7",
  "Δ": "maj7",
  "Δ7": "maj7",
  "7sus": "sus7",
  "7sus4": "sus7",
  sus: "sus7",
  sus4: "sus7",
  "7#5": "aug7",
  "7+": "aug7",
  aug: "aug7",
  "+": "aug7",
  m6: "min6",
  "-6": "min6",
  "m^7": "minMaj7",
  mmaj7: "minMaj7",
  mMaj7: "minMaj7",
  "-^7": "minMaj7",
};

// Written tensions and alterations. Each names an interval the players should use
// and the plain intervals it replaces (a b9 replaces the natural 9, and so on).
type Modifier = { add: number[]; swap: Record<number, number> };
const MODIFIERS: Record<string, Modifier> = {
  "9": { add: [2], swap: { 1: 2, 3: 2 } },
  b9: { add: [1], swap: { 2: 1 } },
  "#9": { add: [3], swap: { 2: 3 } },
  "11": { add: [5], swap: {} },
  "#11": { add: [6], swap: { 5: 6 } },
  b5: { add: [6], swap: { 7: 6, 5: 6 } },
  "#5": { add: [8], swap: { 7: 8 } },
  b13: { add: [8], swap: { 9: 8 } },
  "13": { add: [9], swap: { 8: 9 } },
  alt: { add: [1, 8], swap: { 2: 1, 5: 6, 7: 8, 9: 8 } },
  // On minor chords the third is interval 3 and stays.
  m9: { add: [2], swap: {} },
  add9: { add: [2], swap: { 9: 7 } },
  // A "5" chord has no third.
  five: { add: [], swap: { 4: 2, 9: 7 } },
};

/** Symbols with written colour: the family of the chord and what is written on top of it. */
const COLORED: Record<string, [ChordQuality, ...string[]]> = {
  "9": ["dom7", "9"],
  "13": ["dom7", "13"],
  "7b9": ["dom7", "b9"],
  "7#9": ["dom7", "#9"],
  "7#11": ["dom7", "#11"],
  "7b13": ["dom7", "b13"],
  "7b5": ["dom7", "b5"],
  "7alt": ["dom7", "alt"],
  "9#11": ["dom7", "9", "#11"],
  "9b5": ["dom7", "9", "b5"],
  "13b9": ["dom7", "13", "b9"],
  "13#9": ["dom7", "13", "#9"],
  "13#11": ["dom7", "13", "#11"],
  "7b9#11": ["dom7", "b9", "#11"],
  "7#9#11": ["dom7", "#9", "#11"],
  "7b9b5": ["dom7", "b9", "b5"],
  "7#9b5": ["dom7", "#9", "b5"],
  "7b9b13": ["dom7", "b9", "b13"],
  "7b9#5": ["aug7", "b9"],
  "7#9#5": ["aug7", "#9"],
  "9#5": ["aug7", "9"],
  "9sus": ["sus7", "9"],
  "13sus": ["sus7", "13"],
  "7b9sus": ["sus7", "b9"],
  maj9: ["maj7", "9"],
  maj13: ["maj7", "13"],
  "maj7#11": ["maj7", "#11"],
  "maj9#11": ["maj7", "9", "#11"],
  "maj7#5": ["maj7", "#5"],
  "69": ["maj6", "9"],
  add9: ["maj6", "add9"],
  "5": ["maj6", "five"],
  m9: ["min7", "m9"],
  m11: ["min7", "11"],
  m69: ["min6", "m9"],
  mb6: ["min6", "b13"],
  "m^9": ["minMaj7", "m9"],
  mMaj9: ["minMaj7", "m9"],
};

function colorOf(modifiers: string[]) {
  const add = [...new Set(modifiers.flatMap((m) => MODIFIERS[m].add))];
  const swap = Object.assign({}, ...modifiers.map((m) => MODIFIERS[m].swap)) as Record<number, number>;
  // What one modifier writes, another may not take away.
  for (const interval of add) delete swap[interval];
  return { add, swap };
}

/** Intervals above the root with the written alterations applied, low to high and without doubles. */
export function colored(chord: Chord, intervals: number[]): number[] {
  const swap = chord.color?.swap;
  if (!swap) return intervals;
  const out = intervals.map((i) => i - (i % 12) + (swap[i % 12] ?? i % 12));
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Root, third, fifth and seventh (or sixth) as this chord has them. */
export function chordTones(chord: Chord): number[] {
  return CHORD_TONES[chord.quality].map((i) => chord.color?.swap[i] ?? i);
}

/** The scale to walk over this chord. */
export function chordScale(chord: Chord): number[] {
  return [...new Set(CHORD_SCALES[chord.quality].map((i) => chord.color?.swap[i] ?? i))].sort((a, b) => a - b);
}

/** A chord symbol in its parts: root, kind and the bass note of a slash chord. */
export const SYMBOL = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/;

const pitchClass = (letter: string, accidental: string) => (LETTER_PC[letter] + (accidental === "#" ? 1 : accidental === "b" ? -1 : 0) + 12) % 12;

/** Parses symbols such as "F7", "Bbm7", "Bdim7", "Ebmaj7", "Em7b5", "G7sus", "C/E". */
export function parseChord(symbol: string): Chord {
  const match = SYMBOL.exec(symbol.trim());
  if (!match) throw new Error(`Unknown chord symbol: ${symbol}`);
  const [, letter, accidental, suffix, bass, bassAccidental] = match;
  const written = Object.hasOwn(COLORED, suffix) ? COLORED[suffix] : undefined;
  const quality = written?.[0] ?? (Object.hasOwn(SUFFIX_QUALITY, suffix) ? SUFFIX_QUALITY[suffix] : undefined);
  if (!quality) throw new Error(`Unknown chord quality "${suffix}" in ${symbol}`);
  const chord: Chord = { symbol, root: pitchClass(letter, accidental), quality };
  if (written) chord.color = colorOf(written.slice(1));
  if (bass) chord.bass = pitchClass(bass, bassAccidental);
  return chord;
}

/** Chord tones as intervals above the root. */
export const CHORD_TONES: Record<ChordQuality, number[]> = {
  dom7: [0, 4, 7, 10],
  min7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
  maj6: [0, 4, 7, 9],
  dim7: [0, 3, 6, 9],
  min7b5: [0, 3, 6, 10],
  sus7: [0, 5, 7, 10],
  aug7: [0, 4, 8, 10],
  min6: [0, 3, 7, 9],
  minMaj7: [0, 3, 7, 11],
};

/** The scale a bass player walks in over each chord (mixolydian, dorian, ionian, diminished, locrian). */
export const CHORD_SCALES: Record<ChordQuality, number[]> = {
  dom7: [0, 2, 4, 5, 7, 9, 10],
  min7: [0, 2, 3, 5, 7, 9, 10],
  maj7: [0, 2, 4, 5, 7, 9, 11],
  maj6: [0, 2, 4, 5, 7, 9, 11],
  dim7: [0, 2, 3, 5, 6, 8, 9, 11],
  min7b5: [0, 1, 3, 5, 6, 8, 10],
  sus7: [0, 2, 4, 5, 7, 9, 10],
  aug7: [0, 2, 4, 6, 8, 10],
  min6: [0, 2, 3, 5, 7, 9, 11],
  minMaj7: [0, 2, 3, 5, 7, 9, 11],
};

export function pitchClassesOf(chord: Chord, intervals: number[]): Set<number> {
  return new Set(intervals.map((i) => (chord.root + i) % 12));
}

/** All MIDI notes in [lo, hi] whose pitch class is in the set. */
export function notesInRange(pcs: Set<number>, lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) if (pcs.has(m % 12)) out.push(m);
  return out;
}

/** The MIDI note with pitch class pc closest to `near`, kept inside [lo, hi]. */
export function nearest(pc: number, near: number, lo: number, hi: number): number {
  let best = -1;
  for (let m = lo; m <= hi; m++) {
    if (m % 12 !== pc) continue;
    if (best < 0 || Math.abs(m - near) < Math.abs(best - near)) best = m;
  }
  return best;
}
