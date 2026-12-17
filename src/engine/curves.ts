// The form-level plan of the playing style: one value per bar and parameter.
// A curve can be generated from a preset and then redrawn by hand, also while playing.

import { createRng } from "./rng";
import type { Rng } from "./rng";
import type { Expression } from "./types";

export type Parameter = keyof Expression;
export type Curves = Record<Parameter, number[]>;

export const PARAMETERS: { key: Parameter; label: string; low: string; high: string }[] = [
  { key: "register", label: "Register", low: "low", high: "high" },
  { key: "density", label: "Chords per bar", low: "few", high: "many" },
  { key: "color", label: "Harmony colour", low: "plain", high: "rich" },
  { key: "intensity", label: "Loudness", low: "soft", high: "strong" },
  { key: "kicks", label: "Drum kicks", low: "none", high: "many" },
  { key: "ornaments", label: "Bass fills", low: "none", high: "many" },
  { key: "sustain", label: "Chord length", low: "short", high: "long" },
];

export const PRESETS = {
  random: "Random shape",
  build: "Slow build",
  arch: "Peak in the middle",
  waves: "Waves of 16 bars",
  steady: "Steady",
} as const;
export type Preset = keyof typeof PRESETS;

const clamp = (x: number) => Math.min(1, Math.max(0, Math.round(x * 1000) / 1000));

export function presetCurves(preset: Preset, choruses: number, formBars: number, seed = 1): Curves {
  if (preset === "random") return randomCurves(seed, choruses, formBars);
  const total = choruses * formBars;
  const curves = Object.fromEntries(PARAMETERS.map((p) => [p.key, [] as number[]])) as unknown as Curves;
  for (let bar = 0; bar < total; bar++) {
    const x = bar / Math.max(1, total - 1); // position in the whole piece
    const p = (bar % formBars) / Math.max(1, formBars - 1); // position in the chorus
    // How far the music has opened up at this bar.
    const level =
      preset === "build"
        ? x * 0.85 + (p - 0.5) * 0.25 + 0.08
        : preset === "arch"
          ? Math.sin(x * Math.PI) ** 1.5
          : preset === "waves"
            ? 0.5 - 0.5 * Math.cos((2 * Math.PI * bar) / 16)
            : 0.5;
    curves.register.push(clamp(0.15 + level * 0.7));
    curves.density.push(clamp(0.12 + level * 0.7));
    curves.color.push(clamp(0.2 + level * 0.65));
    curves.intensity.push(clamp(0.22 + level * 0.62));
    curves.kicks.push(clamp(0.05 + level * 0.75));
    curves.ornaments.push(clamp(0.3 + level * 0.15));
    curves.sustain.push(clamp(0.75 - level * 0.35));
  }
  return curves;
}

/** A curve with every bar at the same values, for tests and experiments. */
export function flatCurves(values: Expression, bars: number): Curves {
  return Object.fromEntries(PARAMETERS.map((p) => [p.key, Array<number>(bars).fill(values[p.key])])) as unknown as Curves;
}

/** Copies (insert) or removes the bars of one chorus. */
export function spliceChorus(curves: Curves, chorus: number, formBars: number, change: "copy" | "remove"): void {
  for (const { key } of PARAMETERS) {
    const start = chorus * formBars;
    if (change === "copy") curves[key].splice(start + formBars, 0, ...curves[key].slice(start, start + formBars));
    else curves[key].splice(start, formBars);
  }
}

// ---------------------------------------------------------------------------
// Random shapes. A shape follows one of a few broad outlines of a performance,
// but its details are drawn by chance: four-bar phrases that hold a level, now
// and then a sudden drop or push, choruses that may start again lower, and
// parameters that move together without moving in lockstep.

/** Broad outlines, as functions of the position in the piece (0–1). */
const OUTLINES: { weight: number; level: (x: number) => number }[] = [
  { weight: 3, level: (x) => 0.15 + 0.75 * x }, // build to the end
  { weight: 2, level: (x) => 0.2 + 0.7 * Math.sin(Math.PI * Math.min(1, x * 1.15)) }, // peak late, calm ending
  { weight: 1.5, level: (x) => 0.25 + 0.6 * Math.sin(Math.PI * x) ** 2 }, // peak in the middle
  { weight: 1, level: (x) => 0.3 + 0.25 * (1 - Math.cos(4 * Math.PI * x)) * (0.6 + 0.4 * x) }, // two peaks
  { weight: 1, level: (x) => (x < 0.25 ? 0.15 : 0.55 + 0.3 * x) }, // quiet theme, then the solos
];

/** How each parameter follows the shared level, and how far it wanders on its own. */
const FOLLOW: Record<Parameter, { base: number; gain: number; wander: number }> = {
  register: { base: 0.12, gain: 0.72, wander: 0.18 },
  density: { base: 0.1, gain: 0.75, wander: 0.15 },
  color: { base: 0.15, gain: 0.7, wander: 0.2 },
  intensity: { base: 0.2, gain: 0.68, wander: 0.08 },
  kicks: { base: 0.02, gain: 0.8, wander: 0.18 },
  ornaments: { base: 0.25, gain: 0.3, wander: 0.15 },
  sustain: { base: 0.8, gain: -0.45, wander: 0.15 },
};

export function randomCurves(seed: number, choruses: number, formBars: number): Curves {
  const rng = createRng((seed * 2654435761) ^ 0x7a3d);
  const total = choruses * formBars;
  const phrases = Math.ceil(total / 4);
  const outline = rng.weighted(OUTLINES, (o) => o.weight).level;

  // One shared level per phrase: the outline plus a random walk, with events.
  const levels: number[] = [];
  let walk = 0;
  for (let p = 0; p < phrases; p++) {
    const x = (p * 4) / Math.max(1, total - 1);
    walk = walk * 0.6 + rng.range(-0.12, 0.12);
    let level = outline(x) + walk;
    const chorusStart = (p * 4) % formBars === 0 && p > 0;
    if (chorusStart && rng.chance(0.45)) level -= rng.range(0.1, 0.3); // the next soloist starts quietly
    if (rng.chance(0.08)) level -= 0.3; // a breakdown
    else if (rng.chance(0.08)) level += 0.2; // a push
    levels.push(level);
  }

  const curves = Object.fromEntries(PARAMETERS.map((p) => [p.key, [] as number[]])) as unknown as Curves;
  for (const { key } of PARAMETERS) {
    const { base, gain, wander } = FOLLOW[key];
    const own = drift(rng, phrases, wander);
    // Within a phrase the value glides to the next phrase in the last bar, or jumps.
    const jumps = levels.map(() => rng.chance(0.3));
    for (let bar = 0; bar < total; bar++) {
      const p = Math.floor(bar / 4);
      const here = base + gain * levels[p] + own[p];
      const next = p + 1 < phrases ? base + gain * levels[p + 1] + own[p + 1] : here;
      const glide = bar % 4 === 3 && !jumps[p + 1] ? 0.5 : 0;
      curves[key].push(clamp(here + (next - here) * glide + rng.range(-0.02, 0.02)));
    }
  }
  return curves;
}

/** A slow random walk per phrase, centred on zero. */
function drift(rng: Rng, length: number, size: number): number[] {
  const out: number[] = [];
  let value = rng.range(-size, size);
  for (let i = 0; i < length; i++) {
    value = value * 0.7 + rng.range(-size, size) * 0.6;
    out.push(value);
  }
  return out;
}

/**
 * Moves values between 0 and 1 so that their mean becomes `target`. Each value
 * keeps its place: all move towards 0 or towards 1 by the same share of the way.
 */
export function shiftTo(values: number[], target: number): number[] {
  const mean = values.reduce((sum, v) => sum + v, 0) / (values.length || 1);
  if (target <= mean) return values.map((v) => (mean > 0 ? (v * target) / mean : target));
  return values.map((v) => (mean < 1 ? 1 - ((1 - v) * (1 - target)) / (1 - mean) : target));
}
