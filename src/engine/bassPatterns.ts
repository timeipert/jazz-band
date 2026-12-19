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

export type BassPatternStyle = "funk" | "bossa" | "samba" | "afro" | "halftime" | "ballad" | "blues";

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

export const ARTICULATIONS: Articulation[] = ["stac", "ten", "ghost", "dead", "slide", "pop", "slap"];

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
  /** Words the library can be searched and filtered by (a mood, a player, a song); the library adds some of its own, see `patternTags`. */
  tags?: string[];
  /** Where the pattern comes from, for a person to read: a record, a transcription, a book. */
  source?: string;
  /** The player whose way of playing the pattern follows or is written after; the library can be browsed by it. */
  player?: string;
}

export const MAX_PATTERN_BARS = 8;

/** The words a pattern is found by: its own tags and the ones the library reads from its notes. */
export function patternTags(p: BassPattern): string[] {
  const tags = new Set<string>();
  tags.add(`${p.bars} ${p.bars === 1 ? "bar" : "bars"}`);
  if (p.pickup) tags.add("pickup");
  tags.add(p.stepsPerBar === 16 ? "sixteenths" : "eighths");
  if (p.notes.some((n) => n.degree === "x" || n.art === "ghost" || n.art === "dead")) tags.add("ghost notes");
  if (p.notes.some((n) => n.art === "slap" || n.art === "pop")) tags.add("slap");
  if (p.notes.some((n) => n.octave === 1 || n.degree === "8")) tags.add("octaves");
  if (p.notes.some((n) => n.degree === "b2" || n.degree === "#4" || n.shift)) tags.add("chromatic");
  for (const tag of p.tags ?? []) tags.add(tag);
  return [...tags];
}

/** The players the library has patterns of, the ones with most patterns first. */
export function playersOf(patterns: BassPattern[]): string[] {
  const count = new Map<string, number>();
  for (const p of patterns) if (p.player) count.set(p.player, (count.get(p.player) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
}

/** All patterns of the library: the built-in ones, then the user's own. */
export function allPatterns(settings: BassPatternSettings | undefined): BassPattern[] {
  return [...BASS_PATTERNS, ...(settings?.own ?? [])];
}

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
  /**
   * How strongly the band leans toward a player: a factor on the weight of every pattern of that player,
   * 0 (never) to 3, 1 where it is not set. Used when `activePlayer` is unset.
   */
  playerLean: Record<string, number>;
  /**
   * Single-player focus mode: "neutral" plays only style classics, a player name plays neutral
   * patterns enriched with ONLY that player's riffs (no musician blender).
   */
  activePlayer?: string;
  /** Blend between neutral style patterns (0) and the active player's riffs (1). Default 0.5. */
  playerMix?: number;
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
    player: "Paul Jackson",
    tags: ["hancock", "classic", "riff"],
    source: "Herbie Hancock, Chameleon (1973), the line of Paul Jackson, after a transcription",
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
    player: "James Brown band",
    tags: ["james brown", "one-bar", "groove"],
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
    player: "Vulfpeck",
    tags: ["pocket", "groove"],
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
    tags: ["syncopated", "push"],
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

  // --- Blues and soul (8th grid, the eighths are swung: a shuffle) --------------------------------
  {
    id: "blues-boogie",
    source: "The traditional boogie-woogie figure, set down as a pattern",
    tags: ["boogie", "shuffle", "classic", "twelve-bar"],
    name: "Boogie Walk",
    style: "blues",
    bars: 1,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 1, degree: "1", accent: true },
      { step: 1, len: 1, degree: "3" },
      { step: 2, len: 1, degree: "5" },
      { step: 3, len: 1, degree: "6" },
      { step: 4, len: 1, degree: "b7", accent: true },
      { step: 5, len: 1, degree: "6" },
      { step: 6, len: 1, degree: "5" },
      { step: 7, len: 1, degree: "3" },
    ],
  },
  {
    id: "blues-chicago-shuffle",
    source: "The traditional Chicago shuffle figure (root, fifth, sixth, seventh in pairs), set down as a pattern",
    tags: ["shuffle", "classic", "twelve-bar"],
    name: "Chicago Shuffle",
    style: "blues",
    bars: 1,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 1, degree: "1", accent: true },
      { step: 1, len: 1, degree: "1" },
      { step: 2, len: 1, degree: "5" },
      { step: 3, len: 1, degree: "5" },
      { step: 4, len: 1, degree: "6", accent: true },
      { step: 5, len: 1, degree: "6" },
      { step: 6, len: 1, degree: "b7" },
      { step: 7, len: 1, degree: "6" },
    ],
  },
  {
    id: "blues-walking",
    tags: ["walking", "slow", "twelve-bar"],
    name: "Walking Blues (2-bar)",
    style: "blues",
    bars: 2,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 2, degree: "1", accent: true },
      { step: 2, len: 2, degree: "3" },
      { step: 4, len: 2, degree: "5" },
      { step: 6, len: 2, degree: "6" },
      { step: 8, len: 2, degree: "b7", accent: true },
      { step: 10, len: 2, degree: "6" },
      { step: 12, len: 2, degree: "5" },
      { step: 14, len: 2, degree: "3" },
    ],
  },
  {
    id: "blues-stop-time",
    tags: ["stop-time", "space", "texas"],
    name: "Stop-time Lick",
    style: "blues",
    bars: 1,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 3, degree: "1", accent: true },
      { step: 3, len: 1, degree: "x" },
      { step: 6, len: 1, degree: "b7", octave: -1 },
      { step: 7, len: 1, degree: "x" },
    ],
  },
  {
    id: "blues-minor-vamp",
    tags: ["minor", "vamp", "twelve-bar"],
    name: "Minor Blues Vamp (2-bar)",
    style: "blues",
    bars: 2,
    stepsPerBar: 8,
    notes: [
      { step: 0, len: 2, degree: "1", accent: true },
      { step: 3, len: 1, degree: "5", octave: -1 },
      { step: 4, len: 1, degree: "b7", octave: -1 },
      { step: 5, len: 1, degree: "1" },
      { step: 6, len: 1, degree: "3" },
      { step: 7, len: 1, degree: "5" },
      { step: 8, len: 2, degree: "1", accent: true },
      { step: 10, len: 1, degree: "x" },
      { step: 11, len: 1, degree: "5" },
      { step: 12, len: 2, degree: "b7" },
      { step: 14, len: 1, degree: "5" },
      { step: 15, len: 1, degree: "3" },
    ],
  },

  // --- Bossa Nova (8th grid) ------------------------------------------------
  {
    id: "bossa-classic",
    tags: ["root-fifth", "classic"],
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
    tags: ["sway", "classic"],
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
    tags: ["surdo", "classic"],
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
    tags: ["partido alto"],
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
    tags: ["son", "tumbao", "classic"],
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
    tags: ["songo", "tumbao"],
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
    tags: ["two-feel", "root-fifth", "classic"],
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
    tags: ["sustain", "root-fifth"],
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
  playerLean: {},
  activePlayer: "neutral",
  playerMix: 0.5,
  own: [],
  evolution: "exact-then-vary",
  phrasing: "normal",
  ornaments: defaultOrnamentSettings(),
});

export function patternsOfStyle(settings: BassPatternSettings | undefined, style: BassPatternStyle): BassPattern[] {
  const own = settings?.own.filter((p) => p.style === style) ?? [];
  return [...BASS_PATTERNS.filter((p) => p.style === style), ...own];
}

/**
 * How likely a pattern is chosen.
 * - When `activePlayer === "neutral"`: only neutral style patterns (`!p.player`).
 * - When `activePlayer` is a player name: neutral patterns enriched with THAT player's riffs (0 for other musicians).
 * - When `activePlayer` is undefined: falls back to legacy `playerLean` weights.
 */
export function patternWeight(settings: BassPatternSettings | undefined, p: BassPattern): number {
  const base = settings?.weights[p.id] ?? 1;
  if (base <= 0) return 0;
  const active = settings?.activePlayer;
  if (active === "neutral") return p.player ? 0 : base;
  if (active) {
    const mix = Math.max(0, Math.min(1, settings?.playerMix ?? 0.5));
    if (!p.player) return base * Math.max(0, 1 - mix);
    return p.player === active ? base * (mix * 2) : 0;
  }
  return base * (p.player ? (settings?.playerLean?.[p.player] ?? 1) : 1);
}

export function chooseBassPattern(
  settings: BassPatternSettings | undefined,
  style: BassPatternStyle,
  rng: Rng,
  /** Length of the phrase it is chosen for; a pattern longer than that would be cut off. */
  maxBars = MAX_PATTERN_BARS,
): BassPattern | undefined {
  const all = patternsOfStyle(settings, style);
  const weight = (p: BassPattern) => patternWeight(settings, p);
  let enabled = all.filter((p) => weight(p) > 0);
  // If a style has no neutral patterns yet, fall back to any pattern explicitly enabled by base weight.
  if (enabled.length === 0 && settings?.activePlayer) {
    enabled = all.filter((p) => (settings.weights[p.id] ?? 1) > 0);
    if (enabled.length === 0) return undefined;
    const fittingFallback = enabled.filter((p) => p.bars <= maxBars);
    return rng.weighted(fittingFallback.length ? fittingFallback : enabled, (p) => settings.weights[p.id] ?? 1);
  }
  if (enabled.length === 0) return undefined;
  const fitting = enabled.filter((p) => p.bars <= maxBars);
  return rng.weighted(fitting.length ? fitting : enabled, weight);
}

/** The interval above the root that a degree has over `chord`; 3, 5 and b7 are the ones this chord has. */
export function degreeSemitones(degree: Exclude<BassDegree, "x">, chord: Chord): number {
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
  return semitones[degree];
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
  // The root next to the anchor; the notes lie above it, an octave lower or higher where the pattern says so.
  const root = anchor + ((((chord.root - anchor) % 12) + 18) % 12) - 6;
  let midi = root + degreeSemitones(degree, chord) + 12 * octaveShift;
  while (midi > hi) midi -= 12;
  while (midi < lo) midi += 12;
  return midi;
}

/**
 * The octave in which a pattern is played over a chord. A pattern reaches from below its root (a fifth
 * under it) to an octave above it; for some roots that does not fit between `lo` and `hi`, and the notes
 * that stick out would be folded an octave, so that "octave" lands on the root again. Of the places the
 * root can take, the one that folds the fewest notes is chosen, the one nearest the middle of the bass range among equals.
 * Pass the result as the anchor of `resolveDegreeMidi`.
 */
export function chooseRoot(chord: Chord, notes: Pick<BassStep, "degree" | "octave">[], lo: number, hi: number): number {
  const offsets = notes.filter((n) => n.degree !== "x").map((n) => degreeSemitones(n.degree as Exclude<BassDegree, "x">, chord) + 12 * (n.octave ?? 0));
  let best = lo + ((((chord.root - lo) % 12) + 12) % 12);
  let bestCost = Infinity;
  for (let root = lo + ((((chord.root - lo) % 12) + 12) % 12); root <= hi; root += 12) {
    // A note that sticks out is folded an octave, which costs more than any distance by which it sticks out.
    const cost = offsets.reduce((sum, o) => (root + o < lo || root + o > hi ? sum + 12 + Math.max(lo - (root + o), root + o - hi) : sum), 0);
    if (cost < bestCost || (cost === bestCost && Math.abs(root - 34) < Math.abs(best - 34))) {
      best = root;
      bestCost = cost;
    }
  }
  return best;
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

const isStyle = (s: unknown): s is BassPatternStyle =>
  s === "funk" || s === "bossa" || s === "samba" || s === "afro" || s === "halftime" || s === "ballad" || s === "blues";

/** Whether stored or imported data is a pattern the engine can play. */
export function isValidPattern(p: unknown): p is BassPattern {
  const q = p as BassPattern | null | undefined;
  return (
    !!q &&
    typeof q.id === "string" &&
    typeof q.name === "string" &&
    isStyle(q.style) &&
    Number.isInteger(q.bars) &&
    q.bars >= 1 &&
    q.bars <= MAX_PATTERN_BARS &&
    (q.stepsPerBar === 8 || q.stepsPerBar === 16) &&
    (q.pickup === undefined || (Number.isInteger(q.pickup) && q.pickup >= 0 && q.pickup <= q.stepsPerBar)) &&
    (q.chords === undefined || (Array.isArray(q.chords) && q.chords.every((c) => typeof c === "string"))) &&
    Array.isArray(q.notes) &&
    q.notes.length > 0 &&
    q.notes.every(
      (n) =>
        !!n &&
        Number.isInteger(n.step) &&
        n.step >= -(q.pickup ?? 0) &&
        n.step < q.bars * q.stepsPerBar &&
        Number.isInteger(n.len) &&
        n.len >= 1 &&
        n.len <= 32 &&
        (n.art === undefined || ARTICULATIONS.includes(n.art)) &&
        (n.shift === undefined || (Number.isInteger(n.shift) && Math.abs(n.shift) <= 12)) &&
        BASS_DEGREES.includes(n.degree),
    )
  );
}

/** A valid pattern with its free text cleaned: tags are trimmed, unique and few, the source is a short text. */
function cleanPattern(p: BassPattern): BassPattern {
  const { tags, source, player, ...rest } = p as BassPattern & { tags?: unknown; source?: unknown; player?: unknown };
  const cleanTags = Array.isArray(tags)
    ? [...new Set(tags.filter((t): t is string => typeof t === "string").map((t) => t.trim().toLowerCase()).filter((t) => t.length > 0 && t.length <= 24))].slice(0, 12)
    : [];
  return { ...rest, ...(cleanTags.length ? { tags: cleanTags } : {}), ...(typeof source === "string" && source.trim() ? { source: source.trim().slice(0, 160) } : {}),
    ...(typeof player === "string" && player.trim() ? { player: player.trim().slice(0, 40) } : {}),
  };
}

const PACK_FORMAT = "jazz-band-bass-patterns";

/** The patterns as a file a person can keep or hand on: JSON, readable and one pattern after the other. */
export function exportPatterns(patterns: BassPattern[]): string {
  // Patterns of one player are written as a pack: the header names the player, the patterns need not.
  const names = new Set(patterns.map((p) => p.player));
  const name = names.size === 1 ? [...names][0] : undefined;
  if (!name) return JSON.stringify({ format: PACK_FORMAT, version: 1, patterns }, null, 2);
  return JSON.stringify({ format: PACK_FORMAT, version: 1, player: PLAYERS[name] ?? { name }, patterns: patterns.map(({ player: _player, ...rest }) => rest) }, null, 2);
}

/**
 * Reads patterns from the text of a file made by `exportPatterns` (or a bare list of patterns).
 * An id that is taken already gets a new one, so that nothing in the library is overwritten.
 * @param taken the ids that exist in the library
 * @returns the patterns to add, and how many entries of the file were not valid patterns
 */
export function importPatterns(text: string, taken: Set<string>): { patterns: BassPattern[]; skipped: number } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { patterns: [], skipped: 0 };
  }
  const list = Array.isArray(raw) ? raw : (raw as { patterns?: unknown } | null)?.patterns;
  if (!Array.isArray(list)) return { patterns: [], skipped: 0 };
  const headerPlayer = playerOfHeader(raw);
  const used = new Set(taken);
  const patterns: BassPattern[] = [];
  let skipped = 0;
  for (const entry of list) {
    if (!isValidPattern(entry)) {
      skipped++;
      continue;
    }
    let id = entry.id;
    for (let n = 2; used.has(id); n++) id = `${entry.id}-${n}`;
    used.add(id);
    const clean = cleanPattern(entry);
    patterns.push({ ...clean, id, ...(!clean.player && headerPlayer ? { player: headerPlayer.name } : {}) });
  }
  return { patterns, skipped };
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
    const own = (raw.own ?? []).filter(isValidPattern).map(cleanPattern);
    const evolution: BassEvolution =
      raw.evolution === "strict" || raw.evolution === "free" || raw.evolution === "exact-then-vary"
        ? raw.evolution
        : "exact-then-vary";
    const phrasing: Phrasing =
      raw.phrasing === "off" || raw.phrasing === "light" || raw.phrasing === "normal" || raw.phrasing === "rich" ? raw.phrasing : "normal";
    const playerLean: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.playerLean ?? {})) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 3) playerLean[k] = v;
    }
    const activePlayer = typeof raw.activePlayer === "string" && raw.activePlayer.trim() ? raw.activePlayer.trim() : "neutral";
    const playerMix = typeof raw.playerMix === "number" && Number.isFinite(raw.playerMix) && raw.playerMix >= 0 && raw.playerMix <= 1 ? raw.playerMix : 0.5;
    return { weights, playerLean, activePlayer, playerMix, own, evolution, phrasing, ornaments: readOrnamentSettings(raw.ornaments) };
  } catch {
    return defaults;
  }
}

// --- player packs: one file per player, loaded when the app starts ----------------------------------

/** What is known about a player of the library, for a person to read. */
export interface PlayerInfo {
  name: string;
  description?: string;
  years?: string;
  instrument?: string;
}

/** The players the pack files describe, by name. */
export const PLAYERS: Record<string, PlayerInfo> = {};

/** The player named in the header of a pack (or of an exported file), if it has a usable one. */
function playerOfHeader(raw: unknown): PlayerInfo | undefined {
  const head = (raw as { player?: Partial<Record<keyof PlayerInfo, unknown>> } | null)?.player;
  if (!head || typeof head.name !== "string" || !head.name.trim()) return undefined;
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  return {
    name: head.name.trim().slice(0, 40),
    ...(text(head.description, 400) ? { description: text(head.description, 400) } : {}),
    ...(text(head.years, 40) ? { years: text(head.years, 40) } : {}),
    ...(text(head.instrument, 60) ? { instrument: text(head.instrument, 60) } : {}),
  };
}

/**
 * Reads one pack file: `{ format, version: 1, player: { name, description?, years?, instrument? }, patterns: [...] }`.
 * The patterns take the player of the header where they name none. A pattern that is not valid, or whose id is taken,
 * is left out and counted.
 * @param taken the ids that exist in the library; the ids of the pack are added to it
 */
export function readPack(raw: unknown, taken: Set<string>): { player?: PlayerInfo; patterns: BassPattern[]; skipped: number } {
  const pack = raw as { format?: unknown; version?: unknown; patterns?: unknown } | null;
  if (!pack || pack.format !== PACK_FORMAT || pack.version !== 1 || !Array.isArray(pack.patterns)) return { patterns: [], skipped: 0 };
  const player = playerOfHeader(raw);
  const patterns: BassPattern[] = [];
  let skipped = 0;
  for (const entry of pack.patterns) {
    if (!isValidPattern(entry) || taken.has(entry.id)) {
      skipped++;
      continue;
    }
    taken.add(entry.id);
    const clean = cleanPattern(entry);
    patterns.push(!clean.player && player ? { ...clean, player: player.name } : clean);
  }
  return { ...(player ? { player } : {}), patterns, skipped };
}

// Every JSON file in ./packs is a pack. Vite reads them at build time, so adding a file adds a player.
const PACK_FILES = import.meta.glob("./packs/*.json", { eager: true, import: "default" }) as Record<string, unknown>;
{
  const taken = new Set(BASS_PATTERNS.map((p) => p.id));
  for (const file of Object.keys(PACK_FILES).sort()) {
    const { player, patterns, skipped } = readPack(PACK_FILES[file], taken);
    if (skipped) console.warn(`${file}: ${skipped} pattern(s) left out because they are not valid or their id is taken`);
    if (player) PLAYERS[player.name] = player;
    BASS_PATTERNS.push(...patterns);
  }
}
