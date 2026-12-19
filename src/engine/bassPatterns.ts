// Styled bass patterns for non-walking grooves (funk, bossa, samba, afro,
// halftime, ballad). Each pattern stores scale/chord-degree steps on an 8th or
// 16th grid so it transposes cleanly across chord changes and can be played
// faithfully first, then varied with ghost notes, octave pops, and fills.

import { chordTones } from "./chords";
import type { Rng } from "./rng";
import type { Articulation, Chord } from "./types";
import type { Phrasing } from "./bassPhrasing";
import { defaultOrnamentSettings, deriveRun, readOrnamentSettings } from "./bassOrnaments";
import type { OrnamentKind, OrnamentSettings } from "./bassOrnaments";

export type BassPatternStyle = "funk" | "bossa" | "samba" | "afro" | "halftime" | "ballad";

/**
 * A note of a pattern, as an interval above the root of the chord. "3", "5" and "b7" are the third, fifth
 * and seventh this chord has; the others are fixed intervals ("M3" is the major third even over a minor
 * chord, "b3" the minor third). "8" is the octave and "x" a dead (ghost) note.
 */
export type BassDegree = "1" | "b2" | "2" | "b3" | "3" | "M3" | "4" | "#4" | "5" | "b6" | "6" | "b7" | "7" | "8" | "x";

export type BassEvolution = "exact-then-vary" | "strict" | "free";

export interface BassStep {
  /**
   * 0-based grid step from the start of bar 1 (0 .. bars * stepsPerBar - 1).
   * A negative step is a pickup (anacrusis): -1 is the last step before bar 1.
   */
  step: number;
  /** Duration in grid steps. */
  len: number;
  degree: BassDegree;
  /** Optional octave offset relative to the bass root register (-1, 0, +1). */
  octave?: -1 | 0 | 1;
  accent?: boolean;
  /** How the note is played, where the pattern says so; the phrasing decides the rest. */
  art?: Articulation;
  /** Semitones added to the pitch the degree has over the chord: how ornaments (approach, neighbour, passing notes) are written. */
  shift?: number;
}

export const ARTICULATIONS: Articulation[] = ["stac", "ten", "ghost", "dead", "slide", "pop"];

export interface BassPattern {
  id: string;
  name: string;
  style: BassPatternStyle;
  /** Length of the pattern in bars, 1 to MAX_PATTERN_BARS. */
  bars: number;
  stepsPerBar: 8 | 16;
  /** Number of steps of pickup before bar 1; the notes with a negative step lie in them. */
  pickup?: number;
  notes: BassStep[];
  evolution?: BassEvolution;
  /** The chord of each bar the pattern is written over, for showing it as notation. Playing does not use it: there the chord of the piece decides. */
  chords?: string[];
}

export const MAX_PATTERN_BARS = 8;

/** Steps of one run through the pattern, pickup not counted. */
export const cycleLength = (p: Pick<BassPattern, "bars" | "stepsPerBar">) => p.bars * p.stepsPerBar;

/** A note of a pattern placed on the cycle: a pickup note sits at the end of the cycle, ahead of the next run. */
export interface CycleNote extends BassStep {
  /** Position in the cycle, 0 .. cycleLength - 1. */
  pos: number;
  pickup: boolean;
  /** Set on a note that an ornament added to the riff (see bassOrnaments.ts). */
  origin?: OrnamentKind;
}

export function cycleNotes(p: BassPattern): CycleNote[] {
  const length = cycleLength(p);
  return p.notes
    .map((n) => ({ ...n, pos: ((n.step % length) + length) % length, pickup: n.step < 0 }))
    .sort((a, b) => a.pos - b.pos);
}

export interface BassPatternSettings {
  weights: Record<string, number>;
  own: BassPattern[];
  evolution: BassEvolution;
  /** How much the player does with the notes: slides, falls, ghost and dead notes, note lengths. */
  phrasing: Phrasing;
  /** How the riff is varied and ornamented from run to run (bassOrnaments.ts). */
  ornaments: OrnamentSettings;
}

export const BASS_DEGREES: BassDegree[] = ["1", "b2", "2", "b3", "3", "M3", "4", "#4", "5", "b6", "6", "b7", "7", "8", "x"];

export const stepsPerBarOf = (style: BassPatternStyle): 8 | 16 => (style === "funk" || style === "samba" ? 16 : 8);

export const BASS_PATTERNS: BassPattern[] = [
  // --- Jazz-Funk (16th grid) ------------------------------------------------
  {
    // Hancock, "Chameleon" (1973): the line Paul Jackson plays over Bbm7 and Eb7, after a transcription of
    // the bassline in sixteenths. Each chord is led into by three chromatic eighth notes on the last half
    // of beat 3 and on beat 4; those before bar 1 are the pickup and are played again at the end of each run.
    id: "funk-chameleon",
    name: "Chameleon Riff (2-bar, pickup)",
    style: "funk",
    bars: 2,
    stepsPerBar: 16,
    pickup: 6,
    chords: ["Bbm7", "Eb7"],
    evolution: "exact-then-vary",
    notes: [
      // pickup: G, Ab, A natural up into the Bb
      { step: -6, len: 2, degree: "6", octave: -1 },
      { step: -4, len: 2, degree: "b7", octave: -1 },
      { step: -2, len: 2, degree: "7", octave: -1 },
      // bar 1, Bbm7: the root, the flat seventh a sixteenth later, the octave on the "and" of 2, then C, Db, D up into the Eb
      { step: 0, len: 3, degree: "1", accent: true },
      { step: 3, len: 1, degree: "b7" },
      { step: 6, len: 2, degree: "8" },
      { step: 10, len: 2, degree: "2" },
      { step: 12, len: 2, degree: "b3" },
      { step: 14, len: 2, degree: "M3" },
      // bar 2, Eb7: the root, the fifth a sixteenth later, the seventh on the "and" of 2; its tail is the pickup
      { step: 16, len: 3, degree: "1", accent: true },
      { step: 19, len: 1, degree: "5" },
      { step: 22, len: 2, degree: "b7" },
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
    id: "funk-louis-cole",
    name: "Louis Cole 16th Pocket (2-bar)",
    style: "funk",
    bars: 2,
    stepsPerBar: 16,
    evolution: "exact-then-vary",
    notes: [
      { step: 0, len: 2, degree: "1", accent: true },
      { step: 2, len: 1, degree: "x" },
      { step: 3, len: 2, degree: "8", accent: true },
      { step: 6, len: 1, degree: "x" },
      { step: 7, len: 2, degree: "1" },
      { step: 10, len: 2, degree: "5", octave: -1 },
      { step: 12, len: 1, degree: "x" },
      { step: 14, len: 1, degree: "7", octave: -1 },
      { step: 15, len: 1, degree: "1", accent: true },
      { step: 18, len: 1, degree: "x" },
      { step: 19, len: 2, degree: "8", accent: true },
      { step: 22, len: 2, degree: "b7", octave: -1 },
      { step: 24, len: 2, degree: "1" },
      { step: 27, len: 1, degree: "x" },
      { step: 28, len: 2, degree: "5", octave: -1 },
      { step: 30, len: 1, degree: "b7", octave: -1 },
      { step: 31, len: 1, degree: "8", accent: true },
    ],
  },
  {
    id: "funk-f-it-up",
    name: "F It Up 16th Rake (2-bar)",
    style: "funk",
    bars: 2,
    stepsPerBar: 16,
    evolution: "exact-then-vary",
    notes: [
      { step: 0, len: 1, degree: "1", accent: true },
      { step: 1, len: 1, degree: "x" },
      { step: 2, len: 2, degree: "1" },
      { step: 4, len: 1, degree: "x" },
      { step: 5, len: 1, degree: "8", accent: true },
      { step: 6, len: 2, degree: "b7", octave: -1 },
      { step: 8, len: 2, degree: "1", accent: true },
      { step: 10, len: 1, degree: "x" },
      { step: 11, len: 1, degree: "5", octave: -1 },
      { step: 12, len: 2, degree: "b7", octave: -1 },
      { step: 14, len: 1, degree: "7", octave: -1 },
      { step: 15, len: 1, degree: "1", accent: true },
      { step: 16, len: 2, degree: "1", accent: true },
      { step: 18, len: 1, degree: "x" },
      { step: 19, len: 2, degree: "8", accent: true },
      { step: 22, len: 1, degree: "x" },
      { step: 23, len: 2, degree: "5", octave: -1 },
      { step: 26, len: 2, degree: "4" },
      { step: 28, len: 1, degree: "b3" },
      { step: 29, len: 1, degree: "x" },
      { step: 30, len: 2, degree: "b7", octave: -1 },
    ],
  },
  {
    id: "funk-overtime-wilkes",
    name: "Sam Wilkes 16th Run (2-bar)",
    style: "funk",
    bars: 2,
    stepsPerBar: 16,
    evolution: "exact-then-vary",
    notes: [
      { step: 0, len: 2, degree: "1", accent: true },
      { step: 2, len: 1, degree: "1" },
      { step: 3, len: 1, degree: "x" },
      { step: 4, len: 2, degree: "5", octave: -1 },
      { step: 6, len: 2, degree: "b7", octave: -1 },
      { step: 8, len: 2, degree: "1", accent: true },
      { step: 10, len: 1, degree: "x" },
      { step: 11, len: 1, degree: "8", accent: true },
      { step: 12, len: 2, degree: "b7" },
      { step: 14, len: 2, degree: "5" },
      { step: 16, len: 2, degree: "1", accent: true },
      { step: 18, len: 1, degree: "x" },
      { step: 19, len: 2, degree: "8", accent: true },
      { step: 22, len: 1, degree: "b7", octave: -1 },
      { step: 23, len: 1, degree: "1" },
      { step: 24, len: 1, degree: "8", accent: true },
      { step: 25, len: 1, degree: "b7" },
      { step: 26, len: 1, degree: "5" },
      { step: 27, len: 1, degree: "4" },
      { step: 28, len: 2, degree: "b3" },
      { step: 30, len: 2, degree: "1" },
    ],
  },
  {
    id: "funk-weird-night",
    name: "Weird Night Octave Bounce",
    style: "funk",
    bars: 1,
    stepsPerBar: 16,
    notes: [
      { step: 0, len: 2, degree: "1", accent: true },
      { step: 3, len: 2, degree: "8", accent: true },
      { step: 6, len: 2, degree: "5", octave: -1 },
      { step: 8, len: 2, degree: "1" },
      { step: 10, len: 1, degree: "x" },
      { step: 11, len: 2, degree: "2" },
      { step: 14, len: 2, degree: "5", octave: -1 },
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
  phrasing: "normal",
  ornaments: defaultOrnamentSettings(),
});

export function patternsOfStyle(settings: BassPatternSettings | undefined, style: BassPatternStyle): BassPattern[] {
  const own = settings?.own.filter((p) => p.style === style) ?? [];
  return [...BASS_PATTERNS.filter((p) => p.style === style), ...own];
}

export function chooseBassPattern(
  settings: BassPatternSettings | undefined,
  style: BassPatternStyle,
  rng: Rng,
  /** Length of the phrase it is chosen for; a pattern longer than that would be cut off. */
  maxBars = MAX_PATTERN_BARS,
): BassPattern | undefined {
  const all = patternsOfStyle(settings, style);
  const weights = settings?.weights ?? {};
  const enabled = all.filter((p) => (weights[p.id] ?? 1) > 0);
  if (enabled.length === 0) return undefined;
  const fitting = enabled.filter((p) => p.bars <= maxBars);
  return rng.weighted(fitting.length ? fitting : enabled, (p) => weights[p.id] ?? 1);
}

/** Resolves a pattern degree against `chord` into a MIDI pitch within `[lo, hi]`: the interval above the root nearest to `anchor`, plus the octaves. */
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
    b2: 1,
    "2": 2,
    b3: 3,
    "3": tones[1] ?? 4,
    M3: 4,
    "4": 5,
    "#4": 6,
    "5": tones[2] ?? 7,
    b6: 8,
    "6": 9,
    // The seventh the chord has: a major seventh over Fmaj7, where a flat seventh would clash.
    b7: tones[3] === 11 || tones[3] === 10 || tones[3] === 9 ? tones[3] : 10,
    "7": 11,
    "8": 12,
  };
  // The root next to the anchor; the notes lie above it, an octave lower or higher where the pattern says so.
  const effectiveRoot = degree === "1" && chord.bass !== undefined ? chord.bass : chord.root;
  const root = anchor + ((((effectiveRoot - anchor) % 12) + 18) % 12) - 6;
  let midi = root + semitones[degree] + 12 * octaveShift;
  while (midi > hi) midi -= 12;
  while (midi < lo) midi += 12;
  return midi;
}

/**
 * The notes of one run through the pattern, varied the way a bass player varies a riff: the
 * first run states it, later runs keep the downbeats and the accents and change or ornament a few
 * of the rest (see bassOrnaments.ts for the levels). A run changes at most about a third of the
 * notes, so the riff stays recognisable.
 * @param amount 0 (exact) to 1 (as much as the style asks for)
 * @param runCount number of runs in the phrase, where known: the last one leads into the cadence
 */
export function varyCycle(
  pattern: BassPattern,
  runIndex: number,
  amount: number,
  rng: Rng,
  ornaments: OrnamentSettings = defaultOrnamentSettings(),
  runCount?: number,
): CycleNote[] {
  const shape = { notes: cycleNotes(pattern), perBar: pattern.stepsPerBar, length: cycleLength(pattern) };
  return deriveRun(shape, runIndex, runCount, amount, rng, ornaments).notes;
}

/** Moves the notes of a pattern to the other grid: eighths to sixteenths doubles the steps; back, odd steps are rounded. */
export function convertGrid(notes: BassStep[], from: 8 | 16, to: 8 | 16): BassStep[] {
  if (from === to) return notes.map((n) => ({ ...n }));
  const k = to / from;
  return notes.map((n) => ({ ...n, step: Math.floor(n.step * k), len: Math.max(1, Math.round(n.len * k)) }));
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
        Number.isInteger(p.bars) &&
        p.bars >= 1 &&
        p.bars <= MAX_PATTERN_BARS &&
        (p.stepsPerBar === 8 || p.stepsPerBar === 16) &&
        (p.pickup === undefined || (Number.isInteger(p.pickup) && p.pickup >= 0 && p.pickup <= p.stepsPerBar)) &&
        (p.chords === undefined || (Array.isArray(p.chords) && p.chords.every((c) => typeof c === "string"))) &&
        Array.isArray(p.notes) &&
        p.notes.every(
          (n) =>
            !!n &&
            Number.isInteger(n.step) &&
            n.step >= -(p.pickup ?? 0) &&
            n.step < p.bars * p.stepsPerBar &&
            Number.isInteger(n.len) &&
            n.len >= 1 &&
            n.len <= 32 &&
            (n.art === undefined || ARTICULATIONS.includes(n.art)) &&
            (n.shift === undefined || (Number.isInteger(n.shift) && Math.abs(n.shift) <= 12)) &&
            BASS_DEGREES.includes(n.degree),
        ),
    );
    const evolution: BassEvolution =
      raw.evolution === "strict" || raw.evolution === "free" || raw.evolution === "exact-then-vary"
        ? raw.evolution
        : "exact-then-vary";
    const phrasing: Phrasing =
      raw.phrasing === "off" || raw.phrasing === "light" || raw.phrasing === "normal" || raw.phrasing === "rich" ? raw.phrasing : "normal";
    return { weights, own, evolution, phrasing, ornaments: readOrnamentSettings(raw.ornaments) };
  } catch {
    return defaults;
  }
}
