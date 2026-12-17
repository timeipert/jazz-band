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
  "9": "dom7",
  "13": "dom7",
  "7b9": "dom7",
  "7#9": "dom7",
  "7#11": "dom7",
  "7b13": "dom7",
  "7alt": "dom7",
  m: "min7",
  "-": "min7",
  m9: "min7",
  m11: "min7",
  maj9: "maj7",
  "Δ": "maj7",
  "Δ7": "maj7",
  "69": "maj6",
};

/** Parses symbols such as "F7", "Bbm7", "Bdim7", "Ebmaj7", "Em7b5". */
export function parseChord(symbol: string): Chord {
  const match = /^([A-G])([#b]?)(.*)$/.exec(symbol.trim());
  if (!match) throw new Error(`Unknown chord symbol: ${symbol}`);
  const [, letter, accidental, suffix] = match;
  const quality = SUFFIX_QUALITY[suffix];
  if (!quality) throw new Error(`Unknown chord quality "${suffix}" in ${symbol}`);
  const shift = accidental === "#" ? 1 : accidental === "b" ? -1 : 0;
  return { symbol, root: (LETTER_PC[letter] + shift + 12) % 12, quality };
}

/** Chord tones as intervals above the root. */
export const CHORD_TONES: Record<ChordQuality, number[]> = {
  dom7: [0, 4, 7, 10],
  min7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
  maj6: [0, 4, 7, 9],
  dim7: [0, 3, 6, 9],
  min7b5: [0, 3, 6, 10],
};

/** The scale a bass player walks in over each chord (mixolydian, dorian, ionian, diminished, locrian). */
export const CHORD_SCALES: Record<ChordQuality, number[]> = {
  dom7: [0, 2, 4, 5, 7, 9, 10],
  min7: [0, 2, 3, 5, 7, 9, 10],
  maj7: [0, 2, 4, 5, 7, 9, 11],
  maj6: [0, 2, 4, 5, 7, 9, 11],
  dim7: [0, 2, 3, 5, 6, 8, 9, 11],
  min7b5: [0, 1, 3, 5, 6, 8, 10],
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
