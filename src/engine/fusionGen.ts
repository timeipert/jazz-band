// Procedural Neo-Soul / Modern Alto-Sax Fusion line generator (Casey Benjamin inspired).
// Builds original, playable 4-bar phrases featuring half-step pentatonic siding
// (outside -> inside tension), m9/m11 upper-structure sweeps, sax breath gaps,
// and wide G/C-string intervals tailored for 6-string bass, guitar, and Eb/Bb horns.

import { PITCH_NAMES } from "./melodicMinor";
import type { SoloNote, SoloPhrase } from "./transcriptions";

export type FusionFlavor = "siding" | "m11-sweep" | "breath-pocket" | "wide-leaps";

export const FUSION_FLAVORS: readonly { id: FusionFlavor; label: string; desc: string }[] = [
  { id: "siding", label: "Pentatonic Siding", desc: "Slips +1 st outside in bar 2, then snaps back to m9/11" },
  { id: "m11-sweep", label: "m9 / m11 Sweeps", desc: "Lush upper-structure stacks across high G/C strings" },
  { id: "breath-pocket", label: "Sax Breath Pocket", desc: "Syncopated off-beats with genuine air & silence" },
  { id: "wide-leaps", label: "Wide Fusion Leaps", desc: "4ths, 7ths & octaves — zero box-pattern running" },
];

const ASCII_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

// Minor pentatonic + lush extensions (9th, 11th) relative to root
const MIN_PENT = [0, 3, 5, 7, 10, 12, 14, 15, 17, 19] as const;
const M11_STACK = [0, 3, 7, 10, 14, 17, 19, 22] as const;

/** Simple deterministic PRNG (mulberry32) so generated lines are reproducible & testable. */
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface FusionGenOptions {
  rootPc: number;
  flavor: FusionFlavor;
  seed: number;
  /** Octave shift in semitones (-12 = deep bass, 0 = mid, +12 = alto sax range on high C-string). */
  octaveShift?: number;
}

/**
 * Generates an original 4-bar Neo-Soul / Fusion sax-style solo phrase
 * over a static `m7 / m9` vamp (or `m7 → IV7` pocket) in `rootPc`.
 */
export function generateFusionLine(opts: FusionGenOptions): SoloPhrase {
  const r = ((opts.rootPc % 12) + 12) % 12;
  const shift = opts.octaveShift ?? 0;
  const rng = makeRng(opts.seed);
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rng() * arr.length)];

  // Default alto-sax / high C-string friendly base octave (F3=53 .. E4=64)
  const baseMidi = 50 + r + shift;
  const chordHome = `${ASCII_ROOTS[r]}m7`;
  const chordAlt = `${ASCII_ROOTS[(r + 5) % 12]}7`;
  const rootName = PITCH_NAMES[r];
  const chords = opts.flavor === "siding" ? [chordHome, chordHome, chordHome, chordHome] : [chordHome, chordHome, chordAlt, chordHome];

  const notes: SoloNote[] = [];
  const push = (bar: number, beat: number, dur: number, midi: number, chord: string) => {
    notes.push({ bar, beat, dur, midi: Math.max(23, Math.min(84, midi)), chord });
  };

  if (opts.flavor === "siding") {
    // Bar 1: clean inside minor pentatonic pickup
    const b1Start = pick([0, 2, 3]);
    push(1, 0.5, 0.5, baseMidi + MIN_PENT[b1Start], chordHome);
    push(1, 1.0, 0.5, baseMidi + MIN_PENT[b1Start + 1], chordHome);
    push(1, 1.5, 0.5, baseMidi + MIN_PENT[b1Start + 2], chordHome);
    push(1, 2.0, 1.0, baseMidi + MIN_PENT[b1Start + 3], chordHome);
    push(1, 3.5, 0.5, baseMidi + MIN_PENT[b1Start + 2] + 1, chordHome); // lead into outside bar

    // Bar 2: +1 semitone OUTSIDE pentatonic siding!
    const out = pick([2, 3, 4]);
    push(2, 0.0, 0.5, baseMidi + MIN_PENT[out] + 1, chordHome);
    push(2, 0.5, 0.5, baseMidi + MIN_PENT[out + 1] + 1, chordHome);
    push(2, 1.0, 0.5, baseMidi + MIN_PENT[out + 2] + 1, chordHome);
    push(2, 1.5, 0.5, baseMidi + MIN_PENT[out + 1] + 1, chordHome);
    push(2, 2.0, 0.5, baseMidi + MIN_PENT[out] + 1, chordHome);
    push(2, 2.5, 0.5, baseMidi + MIN_PENT[out - 1] + 1, chordHome);
    // Air gap before snapping back inside on beat 3.5

    // Bar 3: snap back inside on juicy 9th/11th!
    push(3, 0.0, 1.0, baseMidi + 14, chordHome); // 9th
    push(3, 1.5, 0.5, baseMidi + 10, chordHome); // b7
    push(3, 2.0, 0.5, baseMidi + 7, chordHome); // 5th
    push(3, 2.5, 0.5, baseMidi + 5, chordHome); // 11th
    push(3, 3.0, 1.0, baseMidi + 3, chordHome); // b3

    // Bar 4: relaxed resolution with space
    const endTarget = pick([0, 7, 14]);
    push(4, 0.5, 0.5, baseMidi + endTarget + 1, chordHome);
    push(4, 1.0, 0.5, baseMidi + endTarget - 1, chordHome);
    push(4, 1.5, 1.5, baseMidi + endTarget, chordHome);
  } else if (opts.flavor === "m11-sweep") {
    // Bar 1: lush rising m9/m11 arpeggio
    const startIdx = pick([0, 1]);
    [0, 0.5, 1, 1.5, 2, 2.5].forEach((beat, i) => {
      push(1, beat, 0.5, baseMidi + M11_STACK[(startIdx + i) % M11_STACK.length], chordHome);
    });
    push(1, 3.0, 1.0, baseMidi + M11_STACK[(startIdx + 5) % M11_STACK.length], chordHome);

    // Bar 2: descending upper-structure dyads/triad echo
    const hi = pick([5, 6, 7]);
    push(2, 0.5, 0.5, baseMidi + M11_STACK[hi], chordHome);
    push(2, 1.0, 0.5, baseMidi + M11_STACK[hi - 2], chordHome);
    push(2, 1.5, 0.5, baseMidi + M11_STACK[hi - 1], chordHome);
    push(2, 2.0, 1.0, baseMidi + M11_STACK[hi - 3], chordHome);

    // Bar 3: IV7 color shift (e.g. Dorian ♮6 / Mixolydian)
    push(3, 0.0, 0.5, baseMidi + 5, chordAlt);
    push(3, 0.5, 0.5, baseMidi + 9, chordAlt);
    push(3, 1.0, 0.5, baseMidi + 12, chordAlt);
    push(3, 1.5, 0.5, baseMidi + 15, chordAlt);
    push(3, 2.0, 1.0, baseMidi + 14, chordAlt);

    // Bar 4: breath + high 9th / root landing
    push(4, 0.5, 0.5, baseMidi + 17, chordHome);
    push(4, 1.0, 0.5, baseMidi + 14, chordHome);
    push(4, 1.5, 1.5, baseMidi + 12, chordHome);
  } else if (opts.flavor === "breath-pocket") {
    // Sparse sax phrasing with real air between ideas
    push(1, 0.5, 0.5, baseMidi + pick([3, 7, 10]), chordHome);
    push(1, 1.5, 1.0, baseMidi + pick([10, 14]), chordHome);
    // Rest through beat 4 of bar 1

    push(2, 1.0, 0.5, baseMidi + pick([12, 15]), chordHome);
    push(2, 1.5, 0.5, baseMidi + pick([10, 14]), chordHome);
    push(2, 2.0, 1.0, baseMidi + pick([7, 12]), chordHome);

    // Repeat rhythm on bar 3 over IV7
    push(3, 0.5, 0.5, baseMidi + pick([9, 12]), chordAlt);
    push(3, 1.5, 1.0, baseMidi + pick([15, 17]), chordAlt);

    // Bar 4 answer
    push(4, 0.5, 0.5, baseMidi + 14, chordHome);
    push(4, 1.0, 0.5, baseMidi + 10, chordHome);
    push(4, 2.0, 1.5, baseMidi + 7, chordHome);
  } else {
    // Wide Fusion Leaps: 4ths, 7ths, octaves
    const leap = pick([5, 7, 10, 12]);
    push(1, 0.0, 0.5, baseMidi + 3, chordHome);
    push(1, 0.5, 0.5, baseMidi + 3 + leap, chordHome);
    push(1, 1.5, 1.0, baseMidi + 14, chordHome);
    push(1, 3.0, 0.5, baseMidi + 7, chordHome);

    push(2, 0.0, 0.5, baseMidi + 7 + 12, chordHome);
    push(2, 1.0, 0.5, baseMidi + 10, chordHome);
    push(2, 2.0, 1.0, baseMidi + 17, chordHome);

    push(3, 0.5, 0.5, baseMidi + 5, chordAlt);
    push(3, 1.0, 0.5, baseMidi + 15, chordAlt);
    push(3, 2.0, 0.5, baseMidi + 9, chordAlt);
    push(3, 2.5, 1.0, baseMidi + 14, chordAlt);

    push(4, 0.5, 0.5, baseMidi + 12, chordHome);
    push(4, 1.0, 0.5, baseMidi + 19, chordHome);
    push(4, 2.0, 1.5, baseMidi + 14, chordHome);
  }

  const flavorMeta = FUSION_FLAVORS.find((f) => f.id === opts.flavor) ?? FUSION_FLAVORS[0];
  return {
    id: `fusion:${opts.flavor}:${r}:${opts.seed}:${shift}`,
    title: `${rootName}m9 ${flavorMeta.label} #${(opts.seed % 99) + 1}`,
    barStart: 1,
    barEnd: 4,
    chords,
    focus: `${flavorMeta.desc} · Octave: ${shift === 0 ? "Mid" : shift > 0 ? "High C-str / Sax" : "Low Bass"}`,
    notes,
  };
}
