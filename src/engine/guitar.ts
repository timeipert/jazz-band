// Guitar fretboard mapping and playable jazz guitar voicings (Shell, Drop-2, Drop-3).

import { CHORD_TONES, colored } from "./chords";
import type { Chord, ChordQuality } from "./types";

export type GuitarString = 1 | 2 | 3 | 4 | 5 | 6;

export interface GuitarPos {
  str: GuitarString;
  fret: number;
  midi: number;
}

/** Standard tuning from 6th string (low E) to 1st string (high e). */
export const GUITAR_TUNING: readonly { str: GuitarString; midi: number; name: string }[] = [
  { str: 6, midi: 40, name: "E" },
  { str: 5, midi: 45, name: "A" },
  { str: 4, midi: 50, name: "D" },
  { str: 3, midi: 55, name: "G" },
  { str: 2, midi: 59, name: "B" },
  { str: 1, midi: 64, name: "e" },
];

const MAX_FRET = 17;

/**
 * Finds the most comfortable 6-string fingering for an ascending list of MIDI notes,
 * or returns `null` if the chord cannot be played cleanly on a guitar.
 */
export function fretAssignment(notes: number[]): GuitarPos[] | null {
  const sorted = [...new Set(notes)].sort((a, b) => a - b);
  if (sorted.length === 0 || sorted.length > 6) return null;

  let best: GuitarPos[] | null = null;
  let bestScore = Infinity;

  const chosen: GuitarPos[] = [];
  function search(noteIdx: number, stringIdx: number) {
    if (noteIdx === sorted.length) {
      const score = gripScore(chosen);
      if (score < bestScore) {
        bestScore = score;
        best = [...chosen];
      }
      return;
    }
    const remaining = sorted.length - noteIdx;
    const midi = sorted[noteIdx];
    for (let s = stringIdx; s <= 6 - remaining; s++) {
      const open = GUITAR_TUNING[s].midi;
      const fret = midi - open;
      if (fret < 0 || fret > MAX_FRET) continue;
      chosen.push({ str: GUITAR_TUNING[s].str, fret, midi });
      search(noteIdx + 1, s + 1);
      chosen.pop();
    }
  }

  search(0, 0);
  return best;
}

function gripScore(pos: GuitarPos[]): number {
  const fretted = pos.filter((p) => p.fret > 0).map((p) => p.fret);
  const hasOpen = fretted.length < pos.length;
  const minFret = fretted.length ? Math.min(...fretted) : 0;
  const maxFret = fretted.length ? Math.max(...fretted) : 0;
  const span = fretted.length ? maxFret - minFret : 0;

  // Reject awkward stretches or open strings combined with high-neck positions.
  const maxSpan = minFret >= 7 ? 5 : 4;
  if (span > maxSpan) return Infinity;
  if (hasOpen && minFret > 4) return Infinity;

  // String indices (0 = 6th string .. 5 = 1st string) are ordered low-to-high.
  const firstIdx = 6 - pos[0].str;
  const lastIdx = 6 - pos[pos.length - 1].str;
  const skips = lastIdx - firstIdx + 1 - pos.length;
  if (skips > 2) return Infinity;

  const midFret = (minFret + maxFret) / 2;
  const skipCost = skips === 0 ? 0 : skips === 1 ? 1.4 : 7;
  const openCost = hasOpen ? 1.4 : 0;
  const zoneCost = Math.abs(midFret - 5.5) * 0.12 + maxFret * 0.03;
  return span * 0.65 + skipCost + openCost + zoneCost;
}

/** Compact fretboard text like "x 8 x 8 9 10" from 6th string to 1st string. */
export function chordTabSummary(pos: GuitarPos[]): string {
  const byString = new Map(pos.map((p) => [p.str, p.fret]));
  return GUITAR_TUNING.map((s) => {
    const f = byString.get(s.str);
    return f === undefined ? "x" : String(f);
  }).join(" ");
}

// ---------------------------------------------------------------------------
// Jazz guitar voicing vocabulary:
// - Freddie Green / 3-note shells (R-7-3, R-3-7, and upper guide+colour grips)
// - Drop-2 4-note voicings (close inversion with 2nd-highest voice down an octave)
// - Drop-3 4-note voicings (close inversion with 3rd-highest voice down an octave)

/** Standard 4-note chord with root (ideal for Drop-3 grips on [6,4,3,2] and [5,3,2,1]). */
const GUITAR_DROP3: Record<ChordQuality, number[][]> = {
  dom7: [[0, 4, 7, 10]],
  min7: [[0, 3, 7, 10]],
  maj7: [[0, 4, 7, 11]],
  maj6: [[0, 4, 7, 9]],
  dim7: [[0, 3, 6, 9]],
  min7b5: [[0, 3, 6, 10]],
  sus7: [[0, 5, 7, 10]],
  aug7: [[0, 4, 8, 10]],
  min6: [[0, 3, 7, 9]],
  minMaj7: [[0, 3, 7, 11]],
};

/** Colourful rootless 4-note shapes (ideal for Drop-2 grips on [4,3,2,1] and [5,4,3,2]). */
const GUITAR_COLOR_DROP2: Record<ChordQuality, number[][]> = {
  dom7: [[4, 9, 10, 14]], // 3 13 b7 9
  min7: [[3, 7, 10, 14]], // b3 5 b7 9
  maj7: [[4, 7, 11, 14]], // 3 5 7 9
  maj6: [[4, 7, 9, 14]], // 3 5 6 9
  dim7: [[3, 6, 9, 12]],
  min7b5: [[3, 6, 10, 14]], // b3 b5 b7 9
  sus7: [[5, 7, 10, 14]], // 4 5 b7 9
  aug7: [[4, 8, 10, 14]], // 3 #5 b7 9
  min6: [[3, 7, 9, 14]], // b3 5 6 9
  minMaj7: [[3, 7, 11, 14]], // b3 5 7 9
};

const GUITAR_ALTERED_DOM: number[][] = [
  [4, 8, 10, 13], // 3 b13 b7 b9
  [4, 10, 13, 15], // 3 b7 b9 #9
];

function closeInversions(intervals: number[]): number[][] {
  const base = [...intervals].sort((a, b) => a - b);
  const out = [base];
  let cur = base;
  for (let i = 1; i < base.length; i++) {
    cur = [...cur.slice(1), cur[0] + 12].sort((a, b) => a - b);
    out.push(cur);
  }
  return out;
}

function drop2Shapes(fourNoteShapes: number[][]): number[][] {
  const out: number[][] = [];
  for (const shape of fourNoteShapes) {
    for (const inv of closeInversions(shape)) {
      if (inv.length < 4) continue;
      out.push([inv[2] - 12, inv[0], inv[1], inv[3]].sort((a, b) => a - b));
    }
  }
  return out;
}

function drop3Shapes(fourNoteShapes: number[][]): number[][] {
  const out: number[][] = [];
  for (const shape of fourNoteShapes) {
    for (const inv of closeInversions(shape)) {
      if (inv.length < 4) continue;
      out.push([inv[1] - 12, inv[0], inv[2], inv[3]].sort((a, b) => a - b));
    }
  }
  return out;
}

function placePlayable(chord: Chord, shapes: number[][], minMidi = 46, maxMidi = 81): number[][] {
  const seen = new Set<string>();
  const out: number[][] = [];
  for (const shape of shapes) {
    const pcs = [...new Set(colored(chord, shape))].sort((a, b) => a - b);
    for (let octave = 1; octave <= 5; octave++) {
      const notes = pcs.map((i) => octave * 12 + chord.root + i);
      if (notes[0] < minMidi || notes[notes.length - 1] > maxMidi) continue;
      // Avoid muddy minor/major 2nds at the bottom of a guitar chord.
      if (notes.length >= 2 && notes[1] - notes[0] <= 2 && notes[0] < 57) continue;
      if (!fretAssignment(notes)) continue;
      const key = notes.join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(notes);
    }
  }
  return out;
}

function guideIntervals(chord: Chord): [number, number] {
  const third = chord.quality === "sus7" ? 5 : ["dom7", "maj7", "maj6", "aug7"].includes(chord.quality) ? 4 : 3;
  const seventh = CHORD_TONES[chord.quality][3];
  return [chord.color?.swap[third] ?? third, chord.color?.swap[seventh] ?? seventh];
}

function tensionDropShapes(chord: Chord): number[][] {
  const add = chord.color?.add ?? [];
  if (add.length === 0) return [];
  const [third, seventh] = guideIntervals(chord);
  const usedMod = new Set([third % 12, seventh % 12]);
  const tensions = add.filter((i) => !usedMod.has(i % 12)).map((i) => (i < 5 ? i + 12 : i));
  if (tensions.length === 0) return [];
  const fill = tensions.length >= 2 ? [] : [0];
  const base = [third, seventh, ...fill, ...tensions].slice(0, 4);
  return base.length === 4 ? [...drop2Shapes([base]), ...drop3Shapes([base])] : [base, [base[1] - 12, base[0], base[2]].sort((a, b) => a - b)];
}

const shellCache = new Map<string, number[][]>();
const drop3Cache = new Map<string, number[][]>();
const richDropCache = new Map<string, number[][]>();
const funkGripCache = new Map<string, number[][]>();

function cached(cache: Map<string, number[][]>, key: string, compute: () => number[][]): number[][] {
  let hit = cache.get(key);
  if (!hit) {
    hit = compute();
    if (cache.size > 512) cache.clear();
    cache.set(key, hit);
  }
  return hit;
}

/** 3-note Freddie Green / jazz-guitar shell voicings (Root + 3rd + 7th). */
export function guitarShellCandidates(chord: Chord, _alteredDom = false): number[][] {
  return cached(shellCache, `${chord.symbol}|shell`, () => {
    const [third, seventh] = guideIntervals(chord);
    const shapes = [
      [0, seventh, third + 12], // 6-4-3 or 5-3-2 Freddie Green shell
      [0, third, seventh], // 6-5-4 or 5-4-3 shell
      ...(chord.color?.add.length ? tensionDropShapes(chord) : []),
    ];
    return placePlayable(chord, shapes, 46, 76);
  });
}

/** Playable 4-note Drop-3 voicings with chord foundation (plus Drop-2 fallback). */
export function guitarCandidates(chord: Chord, alteredDom = false): number[][] {
  return cached(drop3Cache, `${chord.symbol}|${alteredDom}`, () => {
    const shapes = alteredDom ? GUITAR_ALTERED_DOM : GUITAR_DROP3[chord.quality];
    const drops = [...drop3Shapes(shapes), ...tensionDropShapes(chord)];
    const placed = placePlayable(chord, drops, 46, 79);
    if (placed.length > 0) return placed;
    const d2 = placePlayable(chord, drop2Shapes(shapes), 46, 81);
    return d2.length > 0 ? d2 : guitarShellCandidates(chord, alteredDom);
  });
}

/** Playable colourful rootless Drop-2 jazz guitar voicings (with 9ths, 13ths, and alterations). */
export function guitarRichCandidates(chord: Chord, alteredDom = false): number[][] {
  return cached(richDropCache, `${chord.symbol}|${alteredDom}`, () => {
    const shapes = alteredDom ? GUITAR_ALTERED_DOM : GUITAR_COLOR_DROP2[chord.quality];
    const drops = [...drop2Shapes(shapes), ...tensionDropShapes(chord)];
    const placed = placePlayable(chord, drops, 52, 81);
    return placed.length > 0 ? placed : guitarCandidates(chord, alteredDom);
  });
}

/**
 * High-mid 3-note and 4-note Jimmy Nolen / Cory Wong funk guitar grips on the top strings
 * (always keeping 3rd and 7th, avoiding muddy low strings).
 */
export function guitarFunkCandidates(chord: Chord, alteredDom = false): number[][] {
  return cached(funkGripCache, `${chord.symbol}|${alteredDom}`, () => {
    const [third, seventh] = guideIntervals(chord);
    const ninth = chord.quality === "min7b5" ? 17 : alteredDom ? 13 : 14;
    const upper = chord.quality === "dom7" && !alteredDom ? 21 : CHORD_TONES[chord.quality][2] + 12;
    const triadShapes = [
      [third, seventh, ninth],
      [seventh, third + 12, upper],
      [seventh, ninth, third + 12],
      [0, third, seventh],
      ...(chord.color?.add.length ? tensionDropShapes(chord) : []),
    ];
    const dropShapes = drop2Shapes(alteredDom ? GUITAR_ALTERED_DOM : GUITAR_COLOR_DROP2[chord.quality]);
    const placed = placePlayable(chord, [...triadShapes, ...dropShapes], 55, 82);
    return placed.length > 0 ? placed : guitarRichCandidates(chord, alteredDom);
  });
}
