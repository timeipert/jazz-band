// Note names for a pitch in the context of a chord, for notation: the third of
// Ab7 is written C, its seventh Gb, not F#.

import type { Chord, ChordQuality } from "./types";

export interface SpelledNote {
  /** "C" to "B". */
  letter: string;
  /** -2 to 2: double flat to double sharp. */
  alter: number;
  /** Octave as written: middle C is C4, and B#3 sounds like it. */
  octave: number;
}

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
/** How a single accidental or none is written when the chord gives no better name. */
const PLAIN: [number, number][] = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];

/** Scale degree (0 = root, 1 = second …) for each interval above the root. */
function degree(interval: number, quality: ChordQuality): number {
  const minor = ["min7", "min7b5", "dim7", "min6", "minMaj7"].includes(quality);
  if (interval === 3) return minor ? 2 : 1; // minor third or raised ninth
  if (interval === 6) return quality === "min7b5" || quality === "dim7" ? 4 : 3; // diminished fifth or raised eleventh
  if (interval === 8) return quality === "aug7" ? 4 : 5; // raised fifth or lowered thirteenth
  if (interval === 9 && quality === "dim7") return 6; // diminished seventh
  return [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6][interval];
}

/** The letter index of the root as written in the chord symbol. */
function rootLetter(chord: Chord): number {
  return LETTERS.indexOf(chord.symbol[0]);
}

export function spell(midi: number, chord: Chord): SpelledNote {
  const pitchClass = ((midi % 12) + 12) % 12;
  const interval = (pitchClass - chord.root + 12) % 12;
  let step = (rootLetter(chord) + degree(interval, chord.quality)) % 7;
  let alter = ((pitchClass - NATURAL[step] + 18) % 12) - 6;
  // Avoid double accidentals: they are correct but slow to read.
  if (Math.abs(alter) > 1) {
    const [plainStep, plainAlter] = PLAIN[pitchClass];
    step = plainStep;
    alter = plainAlter;
  }
  return { letter: LETTERS[step], alter, octave: Math.floor((midi - alter) / 12) - 1 };
}
