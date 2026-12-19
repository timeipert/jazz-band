// Styled bass patterns for non-walking grooves (funk, bossa, samba, afro,
// halftime, ballad). Each pattern stores scale/chord-degree steps on an 8th or
// 16th grid so it transposes cleanly across chord changes and can be played
// faithfully first, then varied with ghost notes, octave pops, and fills.

import { chordTones } from "./chords";
import type { Rng } from "./rng";
import type { Chord } from "./types";

export type BassPatternStyle = "funk" | "bossa" | "samba" | "afro" | "halftime" | "ballad";

export type BassDegree = "1" | "b3" | "3" | "4" | "#4" | "5" | "6" | "b7" | "7" | "8" | "x";

export type BassEvolution = "exact-then-vary" | "strict" | "free";

export interface BassStep {
  /** 0-based grid step from start of bar 1 (0 .. bars * stepsPerBar - 1). */
  step: number;
  /** Duration in grid steps. */
  len: number;
  degree: BassDegree;
  /** Optional octave offset relative to the bass root register (-1, 0, +1). */
  octave?: -1 | 0 | 1;
  accent?: boolean;
}

export interface BassPattern {
  id: string;
  name: string;
  style: BassPatternStyle;
  bars: 1 | 2;
  stepsPerBar: 8 | 16;
  notes: BassStep[];
  evolution?: BassEvolution;
}

export interface BassPatternSettings {
  weights: Record<string, number>;
  own: BassPattern[];
  evolution: BassEvolution;
}

export const BASS_DEGREES: BassDegree[] = ["1", "b3", "3", "4", "#4", "5", "6", "b7", "7", "8", "x"];

export const stepsPerBarOf = (style: BassPatternStyle): 8 | 16 => (style === "funk" || style === "samba" ? 16 : 8);

export const BASS_PATTERNS: BassPattern[] = [
  // --- Jazz-Funk (16th grid) ------------------------------------------------
  {
    id: "funk-chameleon",
    name: "Chameleon Riff (2-bar)",
    style: "funk",
    bars: 2,
    stepsPerBar: 16,
    evolution: "exact-then-vary",
    notes: [
      { step: 0, len: 2, degree: "6", octave: -1 },
      { step: 3, len: 1, degree: "b7", octave: -1 },
      { step: 5, len: 1, degree: "7", octave: -1 },
      { step: 6, len: 4, degree: "1", accent: true },
      { step: 12, len: 2, degree: "b7", octave: -1 },
      { step: 14, len: 2, degree: "1" },
      { step: 16, len: 2, degree: "6", octave: -1 },
      { step: 19, len: 1, degree: "b7", octave: -1 },
      { step: 21, len: 1, degree: "7", octave: -1 },
      { step: 22, len: 4, degree: "1", accent: true },
      { step: 27, len: 2, degree: "5", octave: -1 },
      { step: 30, len: 2, degree: "b7", octave: -1 },
    ],
  },
  {
    id: "funk-jb-box",
    name: "JB / Cold Sweat Box",
    style: "funk",
    bars: 1,
    stepsPerBar: 16,
    notes: [
      { step: 0, len: 3, degree: "1", accent: true },
      { step: 3, len: 1, degree: "x" },
      { step: 6, len: 2, degree: "8" },
      { step: 8, len: 2, degree: "1" },
      { step: 10, len: 2, degree: "b7", octave: -1 },
      { step: 12, len: 1, degree: "x" },
      { step: 14, len: 1, degree: "5", octave: -1 },
      { step: 15, len: 1, degree: "b7", octave: -1 },
    ],
  },
  {
    id: "funk-vulf-16",
    name: "Vulf 16th Pocket",
    style: "funk",
    bars: 1,
    stepsPerBar: 16,
    notes: [
      { step: 0, len: 2, degree: "1", accent: true },
      { step: 2, len: 1, degree: "x" },
      { step: 3, len: 2, degree: "1" },
      { step: 6, len: 1, degree: "b7", octave: -1 },
      { step: 7, len: 1, degree: "8", accent: true },
      { step: 10, len: 2, degree: "5", octave: -1 },
      { step: 12, len: 1, degree: "x" },
      { step: 14, len: 2, degree: "b7", octave: -1 },
    ],
  },
  {
    id: "funk-push-2",
    name: "Syncopated Push (2-bar)",
    style: "funk",
    bars: 2,
    stepsPerBar: 16,
    notes: [
      { step: 0, len: 3, degree: "1", accent: true },
      { step: 6, len: 2, degree: "5", octave: -1 },
      { step: 8, len: 2, degree: "b7", octave: -1 },
      { step: 11, len: 1, degree: "x" },
      { step: 14, len: 2, degree: "1", accent: true },
      { step: 19, len: 1, degree: "x" },
      { step: 22, len: 2, degree: "8" },
      { step: 24, len: 2, degree: "b7", octave: -1 },
      { step: 27, len: 2, degree: "5", octave: -1 },
      { step: 30, len: 2, degree: "b7", octave: -1 },
    ],
  },

  // --- Bossa Nova (8th grid) ------------------------------------------------
  {
    id: "bossa-classic",
    name: "Classic Bossa 1–5",
    style: "bossa",
    bars: 1,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 3, degree: "1" },
      { step: 3, len: 1, degree: "5", octave: -1 },
      { step: 4, len: 3, degree: "5", octave: -1 },
      { step: 7, len: 1, degree: "1" },
    ],
  },
  {
    id: "bossa-sway",
    name: "Two-Bar Bossa Sway",
    style: "bossa",
    bars: 2,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 3, degree: "1" },
      { step: 3, len: 1, degree: "5", octave: -1 },
      { step: 4, len: 3, degree: "5", octave: -1 },
      { step: 7, len: 1, degree: "8" },
      { step: 8, len: 3, degree: "1" },
      { step: 11, len: 1, degree: "3" },
      { step: 12, len: 3, degree: "5", octave: -1 },
      { step: 15, len: 1, degree: "1" },
    ],
  },

  // --- Samba (16th grid) ----------------------------------------------------
  {
    id: "samba-surdo",
    name: "Surdo Bounce",
    style: "samba",
    bars: 1,
    stepsPerBar: 16,
    notes: [
      { step: 0, len: 5, degree: "1" },
      { step: 7, len: 1, degree: "5", octave: -1 },
      { step: 8, len: 5, degree: "5", octave: -1, accent: true },
      { step: 15, len: 1, degree: "1" },
    ],
  },
  {
    id: "samba-partido",
    name: "Partido Alto (2-bar)",
    style: "samba",
    bars: 2,
    stepsPerBar: 16,
    notes: [
      { step: 0, len: 3, degree: "1" },
      { step: 4, len: 2, degree: "5", octave: -1 },
      { step: 7, len: 1, degree: "1" },
      { step: 10, len: 3, degree: "5", octave: -1, accent: true },
      { step: 15, len: 1, degree: "1" },
      { step: 16, len: 4, degree: "1" },
      { step: 22, len: 2, degree: "3" },
      { step: 24, len: 4, degree: "5", octave: -1, accent: true },
      { step: 30, len: 2, degree: "1" },
    ],
  },

  // --- Afro-Cuban (8th grid) ------------------------------------------------
  {
    id: "afro-tumbao",
    name: "Son Tumbao",
    style: "afro",
    bars: 1,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 3, degree: "1" },
      { step: 3, len: 3, degree: "5", octave: -1, accent: true },
      { step: 6, len: 2, degree: "1", accent: true },
    ],
  },
  {
    id: "afro-songo",
    name: "Songo Tumbao (2-bar)",
    style: "afro",
    bars: 2,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 3, degree: "1" },
      { step: 3, len: 3, degree: "5", octave: -1, accent: true },
      { step: 6, len: 2, degree: "8" },
      { step: 11, len: 3, degree: "5", octave: -1, accent: true },
      { step: 14, len: 2, degree: "1", accent: true },
    ],
  },

  // --- Two-Feel / Ballad (8th grid) -----------------------------------------
  {
    id: "halftime-anchor",
    name: "Two-Feel 1–5",
    style: "halftime",
    bars: 1,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 4, degree: "1" },
      { step: 4, len: 4, degree: "5", octave: -1 },
    ],
  },
  {
    id: "ballad-warm",
    name: "Warm Sustain 1–5",
    style: "ballad",
    bars: 1,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 4, degree: "1" },
      { step: 4, len: 4, degree: "5", octave: -1 },
    ],
  },
];

export const defaultBassPatternSettings = (): BassPatternSettings => ({
  weights: {},
  own: [],
  evolution: "exact-then-vary",
});

export function patternsOfStyle(settings: BassPatternSettings | undefined, style: BassPatternStyle): BassPattern[] {
  const own = settings?.own.filter((p) => p.style === style) ?? [];
  return [...BASS_PATTERNS.filter((p) => p.style === style), ...own];
}

export function chooseBassPattern(
  settings: BassPatternSettings | undefined,
  style: BassPatternStyle,
  rng: Rng,
): BassPattern | undefined {
  const all = patternsOfStyle(settings, style);
  const weights = settings?.weights ?? {};
  const enabled = all.filter((p) => (weights[p.id] ?? 1) > 0);
  if (enabled.length === 0) return undefined;
  return rng.weighted(enabled, (p) => weights[p.id] ?? 1);
}

/** Resolves a pattern degree against `chord` into a MIDI pitch within `[lo, hi]`. */
export function resolveDegreeMidi(
  degree: BassDegree,
  chord: Chord,
  octaveShift: number,
  lo: number,
  hi: number,
  anchor = 38,
): number {
  if (degree === "x") return Math.max(lo, Math.min(hi, anchor));
  const tones = chordTones(chord);
  const semitones: Record<Exclude<BassDegree, "x">, number> = {
    "1": 0,
    b3: 3,
    "3": tones[1] ?? 4,
    "4": 5,
    "#4": 6,
    "5": tones[2] ?? 7,
    "6": 9,
    b7: 10,
    "7": 11,
    "8": 12,
  };
  const pc = (chord.root + semitones[degree]) % 12;
  const target = anchor + octaveShift * 12;
  let best = lo;
  let bestDist = Infinity;
  for (let m = lo; m <= hi; m++) {
    if (((m % 12) + 12) % 12 !== pc) continue;
    const d = Math.abs(m - target);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

export function readBassPatterns(stored: string | null): BassPatternSettings {
  const defaults = defaultBassPatternSettings();
  if (!stored) return defaults;
  try {
    const raw = JSON.parse(stored) as Partial<BassPatternSettings>;
    const weights: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.weights ?? {})) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 5) weights[k] = v;
    }
    const validStyle = (s: unknown): s is BassPatternStyle =>
      s === "funk" || s === "bossa" || s === "samba" || s === "afro" || s === "halftime" || s === "ballad";
    const own = (raw.own ?? []).filter(
      (p): p is BassPattern =>
        !!p &&
        typeof p.id === "string" &&
        typeof p.name === "string" &&
        validStyle(p.style) &&
        (p.bars === 1 || p.bars === 2) &&
        (p.stepsPerBar === 8 || p.stepsPerBar === 16) &&
        Array.isArray(p.notes) &&
        p.notes.every(
          (n) =>
            !!n &&
            Number.isInteger(n.step) &&
            n.step >= 0 &&
            n.step < p.bars * p.stepsPerBar &&
            Number.isInteger(n.len) &&
            n.len >= 1 &&
            n.len <= 16 &&
            BASS_DEGREES.includes(n.degree),
        ),
    );
    const evolution: BassEvolution =
      raw.evolution === "strict" || raw.evolution === "free" || raw.evolution === "exact-then-vary"
        ? raw.evolution
        : "exact-then-vary";
    return { weights, own, evolution };
  } catch {
    return defaults;
  }
}
