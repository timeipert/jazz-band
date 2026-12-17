// Moving music by a number of half steps: the sounding key of a piece, and the
// written pitch for transposing instruments. Pure functions.

import { SYMBOL } from "./chords";
import type { Bars, Edits, Melody } from "./score";

/** The spelling of each pitch class that lead sheets usually use for a root. */
const ROOTS = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Moves the root a symbol or key name starts with; anything else is returned as it is. */
export function transposeSymbol(symbol: string, by: number): string {
  const match = SYMBOL.exec(symbol);
  if (!match || by % 12 === 0) return symbol;
  const [, letter, accidental, rest, bass, bassAccidental] = match;
  const move = (l: string, a: string) => ROOTS[(((LETTERS[l] + (a === "#" ? 1 : a === "b" ? -1 : 0) + by) % 12) + 12) % 12];
  return move(letter, accidental) + rest + (bass ? `/${move(bass, bassAccidental)}` : "");
}

const transposeBars = (bars: Bars, by: number): Bars =>
  Object.fromEntries(
    Object.entries(bars).map(([key, entries]) => [
      key,
      entries.map((e) => ({ ...e, midis: e.midis.map((m) => Math.min(108, Math.max(24, m + by))) })),
    ]),
  );

export const transposeMelody = (melody: Melody, by: number): Melody => ({ ...melody, bars: transposeBars(melody.bars, by) });
export const transposeEdits = (edits: Edits, by: number): Edits => ({ piano: transposeBars(edits.piano, by), bass: transposeBars(edits.bass, by) });

/** What a player reads, in half steps above the sounding pitch. */
export const READINGS = [
  { id: "c", label: "C (as it sounds)", shift: 0 },
  { id: "bb", label: "B♭ instrument", shift: 2 },
  { id: "eb", label: "E♭ instrument", shift: 9 },
];

/** The key signature name of a key such as "Bb" or "G-" moved by some half steps; undefined if it is none. */
export function keySignature(key: string | undefined, by = 0): string | undefined {
  const match = /^([A-G][#b]?)(-|m(?!aj))?/.exec(key ?? "");
  if (!match) return undefined;
  const root = transposeSymbol(match[1], by);
  if (!match[2]) return { "D#": "Eb", "G#": "Ab", "A#": "Bb" }[root] ?? root;
  // These minor keys are written from the other side of the circle of fifths.
  return ({ Db: "C#", Gb: "F#" }[root] ?? root) + "m";
}
