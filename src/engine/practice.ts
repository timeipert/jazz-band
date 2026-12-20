// Pure musical analysis for piece-based practice exercises:
// - Extracts key chord transitions (ii-V-I, ii-V, V-I, and unique changes) with exact bar ranges to loop.
// - Collects the chord scales used by the piece, ordered by frequency, with scale notes and guide tones (3 & 7).
// - Builds smooth guide-tone voice-leading hints across transitions.

import { CHORD_SCALES, chordTones, parseChord } from "./chords";
import type { Chord, ChordQuality } from "./types";

const NOTE_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const noteOf = (pc: number) => NOTE_NAMES[((pc % 12) + 12) % 12];

export interface ScaleInfo {
  symbol: string;
  scaleName: string;
  notes: string[];
  guideTones: [string, string];
  count: number;
  firstBar: number;
}

export interface TransitionExercise {
  label: string;
  kind: "ii–V–I" | "ii–V" | "V–I" | "change";
  chords: string[];
  fromBar: number;
  toBar: number;
  guideLine: string;
}

const SCALE_NAMES: Record<ChordQuality, string> = {
  dom7: "Mixolydian",
  min7: "Dorian",
  maj7: "Ionian (Major)",
  maj6: "Major Pentatonic / Ionian",
  dim7: "Diminished (W–H)",
  min7b5: "Locrian",
  sus7: "Mixolydian (Sus)",
  aug7: "Whole-Tone",
  min6: "Dorian / Melodic Minor",
  minMaj7: "Melodic Minor",
};

/** Returns the idiomatic scale name, note names, and 3rd/7th guide tones for a chord. */
export function chordScaleInfo(chord: Chord): { scaleName: string; notes: string[]; guideTones: [string, string] } {
  const tones = chordTones(chord);
  const third = noteOf((chord.root + (tones[1] ?? 4)) % 12);
  const seventh = noteOf((chord.root + (tones[3] ?? 10)) % 12);
  let intervals = CHORD_SCALES[chord.quality];
  let scaleName = SCALE_NAMES[chord.quality];

  // Respect altered dominant / Lydian dominant written colors when present.
  const sym = chord.symbol;
  if (chord.quality === "dom7" && /alt|7b9#5|7#9b5|7b9b13/.test(sym)) {
    intervals = [0, 1, 3, 4, 6, 8, 10];
    scaleName = "Altered (Super Locrian)";
  } else if (chord.quality === "dom7" && /#11|b5/.test(sym)) {
    intervals = [0, 2, 4, 6, 7, 9, 10];
    scaleName = "Lydian Dominant";
  } else if (chord.quality === "maj7" && /#11/.test(sym)) {
    intervals = [0, 2, 4, 6, 7, 9, 11];
    scaleName = "Lydian";
  }

  return {
    scaleName,
    notes: intervals.map((i) => noteOf((chord.root + i) % 12)),
    guideTones: [third, seventh],
  };
}

/** Builds a compact 3rd/7th guide-tone voice-leading string across a chord sequence. */
export function guideTonePath(symbols: string[]): string {
  const parts: string[] = [];
  for (const sym of symbols) {
    try {
      const chord = parseChord(sym);
      const { guideTones } = chordScaleInfo(chord);
      parts.push(`${guideTones[0]}/${guideTones[1]}`);
    } catch {
      parts.push("–");
    }
  }
  return parts.join(" → ");
}

/** Returns all unique chord scales appearing in `form`, ordered by frequency (most common first). */
export function extractPieceScales(form: string[][], max = 8): ScaleInfo[] {
  const seen = new Map<string, ScaleInfo>();
  form.forEach((bar, barIdx) => {
    const formBar = barIdx + 1;
    bar.forEach((sym) => {
      try {
        const chord = parseChord(sym);
        const key = `${chord.root}:${chord.quality}:${/alt/.test(sym) ? "alt" : /#11/.test(sym) ? "#11" : ""}`;
        const existing = seen.get(key);
        if (existing) {
          existing.count++;
          return;
        }
        const info = chordScaleInfo(chord);
        seen.set(key, {
          symbol: sym,
          scaleName: info.scaleName,
          notes: info.notes,
          guideTones: info.guideTones,
          count: 1,
          firstBar: formBar,
        });
      } catch {
        // Ignore unparseable symbols safely.
      }
    });
  });
  return [...seen.values()].sort((a, b) => b.count - a.count || a.firstBar - b.firstBar).slice(0, max);
}

const isFifthUp = (a: Chord, b: Chord) => ((b.root - a.root) % 12 + 12) % 12 === 5;
const isMinorFamily = (q: ChordQuality) => q === "min7" || q === "min7b5" || q === "min6";
const isMajorOrMinorTonic = (q: ChordQuality) => q === "maj7" || q === "maj6" || q === "min7" || q === "min6" || q === "minMaj7";

/**
 * Extracts high-value chord transitions from `form` (ii–V–I cadences, ii–V pairs,
 * V–I resolutions, and distinct 2-bar changes), each tied to exact 1-based bar ranges
 * so the player can loop and practice them in one tap.
 */
export function extractTransitions(form: string[][], max = 8): TransitionExercise[] {
  interface FlatChord {
    chord: Chord;
    symbol: string;
    bar: number;
  }
  const flat: FlatChord[] = [];
  form.forEach((bar, i) => {
    bar.forEach((symbol) => {
      const prev = flat[flat.length - 1];
      if (prev && prev.symbol === symbol && prev.bar === i + 1) return;
      try {
        flat.push({ chord: parseChord(symbol), symbol, bar: i + 1 });
      } catch {
        // Skip unknown symbol.
      }
    });
  });

  const out: TransitionExercise[] = [];
  const usedKeys = new Set<string>();
  const push = (ex: Omit<TransitionExercise, "label" | "guideLine">) => {
    const key = `${ex.kind}:${ex.chords.join(">")}`;
    if (usedKeys.has(key)) return;
    usedKeys.add(key);
    out.push({
      ...ex,
      label: ex.chords.join(" → "),
      guideLine: guideTonePath(ex.chords),
    });
  };

  // 1. ii–V–I cadences
  for (let i = 0; i + 2 < flat.length; i++) {
    const [a, b, c] = [flat[i], flat[i + 1], flat[i + 2]];
    if (
      isMinorFamily(a.chord.quality) &&
      (b.chord.quality === "dom7" || b.chord.quality === "aug7" || b.chord.quality === "sus7") &&
      isMajorOrMinorTonic(c.chord.quality) &&
      isFifthUp(a.chord, b.chord) &&
      isFifthUp(b.chord, c.chord) &&
      c.bar - a.bar <= 3
    ) {
      push({ kind: "ii–V–I", chords: [a.symbol, b.symbol, c.symbol], fromBar: a.bar, toBar: c.bar });
    }
  }

  // 2. ii–V pairs
  for (let i = 0; i + 1 < flat.length; i++) {
    const [a, b] = [flat[i], flat[i + 1]];
    if (
      isMinorFamily(a.chord.quality) &&
      (b.chord.quality === "dom7" || b.chord.quality === "aug7" || b.chord.quality === "sus7") &&
      isFifthUp(a.chord, b.chord) &&
      b.bar - a.bar <= 2
    ) {
      push({ kind: "ii–V", chords: [a.symbol, b.symbol], fromBar: a.bar, toBar: b.bar });
    }
  }

  // 3. V–I resolutions
  for (let i = 0; i + 1 < flat.length; i++) {
    const [a, b] = [flat[i], flat[i + 1]];
    if (
      (a.chord.quality === "dom7" || a.chord.quality === "aug7") &&
      isMajorOrMinorTonic(b.chord.quality) &&
      isFifthUp(a.chord, b.chord) &&
      b.bar - a.bar <= 2
    ) {
      push({ kind: "V–I", chords: [a.symbol, b.symbol], fromBar: a.bar, toBar: b.bar });
    }
  }

  // 4. Fallback: notable chord changes (for modal/funk/slash tunes without ii–V–I)
  if (out.length < 4) {
    for (let i = 0; i + 1 < flat.length && out.length < max; i++) {
      const [a, b] = [flat[i], flat[i + 1]];
      if (a.symbol === b.symbol || b.bar - a.bar > 1) continue;
      push({ kind: "change", chords: [a.symbol, b.symbol], fromBar: a.bar, toBar: b.bar });
    }
  }

  return out.slice(0, max);
}
