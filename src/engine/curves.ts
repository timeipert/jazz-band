// The form-level plan of the playing style: one value per bar and parameter.
// Curves can be generated from musical jazz-form presets (aware of themes,
// soloist spans, bridges, trading fours, and soft endings) and reshaped in place.

import { createRng } from "./rng";
import type { Rng } from "./rng";
import type { Expression } from "./types";

export type Parameter = keyof Expression;
export type Curves = Record<Parameter, number[]>;
export type ParameterGroup = "band" | "harmony" | "bass";

export const DEFAULT_EXPRESSION: Expression = {
  register: 0.5,
  density: 0.5,
  color: 0.5,
  intensity: 0.5,
  kicks: 0.5,
  ornaments: 0.28,
  sustain: 0.5,
  ride: 0.5,
  bassMotion: 0.5,
  bassSpace: 0.35,
  pocket: 0.5,
  tempoDrift: 0.25,
};

export const PARAMETER_GROUPS: { id: ParameterGroup; title: string }[] = [
  { id: "band", title: "Band & Energy" },
  { id: "harmony", title: "Piano & Harmony" },
  { id: "bass", title: "Bass & Groove" },
];

export const PARAMETERS: { key: Parameter; group: ParameterGroup; label: string; low: string; high: string }[] = [
  { key: "intensity", group: "band", label: "Loudness", low: "soft", high: "strong" },
  { key: "density", group: "band", label: "Chords per bar", low: "few", high: "many" },
  { key: "kicks", group: "band", label: "Drum kicks", low: "none", high: "many" },
  { key: "ride", group: "band", label: "Ride drive", low: "sparse", high: "driving" },
  { key: "register", group: "harmony", label: "Register", low: "low", high: "high" },
  { key: "color", group: "harmony", label: "Harmony colour", low: "plain", high: "rich" },
  { key: "sustain", group: "harmony", label: "Chord length", low: "short", high: "long" },
  { key: "ornaments", group: "bass", label: "Bass fills", low: "none", high: "many" },
  { key: "bassMotion", group: "bass", label: "Bass leaps", low: "stepwise", high: "wide" },
  { key: "bassSpace", group: "bass", label: "Bass space", low: "steady", high: "open" },
  { key: "pocket", group: "bass", label: "Groove pocket", low: "tight", high: "loose" },
  { key: "tempoDrift", group: "band", label: "Tempo drift", low: "metronome", high: "human" },
];

export const PRESETS = {
  headSolos: "Head – Solos – Head",
  soloRises: "Rising solos (per soloist)",
  latePeak: "Late climax + soft out",
  aaba: "Bridge lift (AABA)",
  trading: "Trading fours",
  breakdown: "Drop & comeback",
  random: "Random shape",
  build: "Slow build",
  arch: "Peak in the middle",
  waves: "Waves of 16 bars",
  steady: "Steady",
} as const;
export type Preset = keyof typeof PRESETS;

/** Optional structural context from the Form view so presets follow themes and soloists. */
export interface FormShapeInfo {
  /** 0-based chorus indices marked as Theme. */
  themes?: number[];
  /** Per-chorus soloist ID (0, 1, 2…), or undefined for theme/unassigned. */
  soloists?: (number | undefined)[];
}

const clamp = (x: number) => Math.min(1, Math.max(0, Math.round(x * 1000) / 1000));

/** Smooth bell peaking around `center` (0.2..0.8) and easing down softly towards the end. */
function asymmetricBell(x: number, center: number): number {
  const c = Math.min(0.82, Math.max(0.18, center));
  if (x <= c) {
    const t = c > 0 ? x / c : 1;
    return Math.sin((t * Math.PI) / 2) ** 1.4;
  }
  const t = c < 1 ? (x - c) / (1 - c) : 0;
  // Softly settle down towards ~0.18 at the very end instead of dropping to dead zero.
  return 0.18 + 0.82 * Math.cos((t * Math.PI) / 2) ** 1.3;
}

interface BarContext {
  chorus: number;
  barInChorus: number;
  isTheme: boolean;
  isOutHead: boolean;
  /** Progress 0..1 across the current soloist's continuous span of choruses. */
  soloPos: number;
  /** Progress 0..1 across the current chorus. */
  chorusPos: number;
}

function buildBarContexts(choruses: number, formBars: number, formInfo?: FormShapeInfo): BarContext[] {
  const themeSet = new Set(formInfo?.themes ?? (choruses >= 3 ? [0, choruses - 1] : []));
  const soloists = formInfo?.soloists;
  const lastTheme = [...themeSet].sort((a, b) => a - b).pop();

  // Group consecutive non-theme choruses sharing a soloist ID into continuous solo spans.
  const spanBounds: { start: number; end: number }[] = Array.from({ length: choruses }, (_, c) => ({ start: c, end: c }));
  let c = 0;
  while (c < choruses) {
    if (themeSet.has(c)) {
      c++;
      continue;
    }
    const id = soloists?.[c];
    let end = c;
    while (end + 1 < choruses && !themeSet.has(end + 1) && soloists?.[end + 1] === id) {
      end++;
    }
    for (let k = c; k <= end; k++) spanBounds[k] = { start: c, end };
    c = end + 1;
  }

  const out: BarContext[] = [];
  for (let ch = 0; ch < choruses; ch++) {
    const isTheme = themeSet.has(ch);
    const isOutHead = isTheme && ch > 0 && ch === lastTheme;
    const span = spanBounds[ch];
    const spanBars = (span.end - span.start + 1) * formBars;
    for (let b = 0; b < formBars; b++) {
      const barInSpan = (ch - span.start) * formBars + b;
      out.push({
        chorus: ch,
        barInChorus: b,
        isTheme,
        isOutHead,
        soloPos: spanBars > 1 ? barInSpan / (spanBars - 1) : 0.5,
        chorusPos: formBars > 1 ? b / (formBars - 1) : 0.5,
      });
    }
  }
  return out;
}

/** Eases down gently on the final 4 bars of a chorus or piece. */
function tailSettle(pos: number, formBars: number): number {
  const tail = Math.min(0.28, 4 / Math.max(4, formBars));
  if (pos <= 1 - tail) return 0;
  return ((pos - (1 - tail)) / tail) * 0.22;
}

export function presetCurves(
  preset: Preset,
  choruses: number,
  formBars: number,
  seed = 1,
  formInfo?: FormShapeInfo,
): Curves {
  if (preset === "random") return randomCurves(seed, choruses, formBars);
  const total = choruses * formBars;
  const ctxs = buildBarContexts(choruses, formBars, formInfo);
  const curves = Object.fromEntries(PARAMETERS.map((p) => [p.key, [] as number[]])) as unknown as Curves;

  for (let bar = 0; bar < total; bar++) {
    const x = bar / Math.max(1, total - 1);
    const p = ctxs[bar]?.chorusPos ?? (bar % formBars) / Math.max(1, formBars - 1);
    const ctx = ctxs[bar];
    const fourBlock = Math.floor(bar / 4) % 2; // 0 = first 4 bars, 1 = answering 4 bars

    let level = 0.5;
    let colorBias = 0;
    let spaceBias = 0;
    let kicksBias = 0;
    let rideBias = 0;
    let motionBias = 0;

    if (preset === "headSolos") {
      if (ctx.isOutHead) {
        level = 0.52 - tailSettle(p, formBars);
        colorBias = 0.08;
      } else if (ctx.isTheme) {
        level = 0.32 + p * 0.14;
        spaceBias = 0.1;
      } else {
        // Solo section rises across the soloist span, with an energetic crest at ~85% then smooth handoff.
        level = 0.28 + asymmetricBell(ctx.soloPos, 0.82) * 0.62;
      }
    } else if (preset === "soloRises") {
      if (ctx.isOutHead) {
        level = 0.45 - tailSettle(p, formBars);
      } else if (ctx.isTheme) {
        level = 0.28 + p * 0.12;
      } else {
        // Each soloist starts clean and builds steeply over their own chorus(es).
        const rise = ctx.soloPos <= 0.88 ? (ctx.soloPos / 0.88) ** 1.15 : 1 - (ctx.soloPos - 0.88) * 2.2;
        level = 0.2 + rise * 0.72;
        rideBias = (rise - 0.4) * 0.15;
        motionBias = (rise - 0.5) * 0.18;
      }
    } else if (preset === "latePeak") {
      // Mass shifted cleanly toward ~72%, then easing off smoothly at the end.
      level = 0.12 + asymmetricBell(x, 0.72) * 0.78;
    } else if (preset === "aaba") {
      // Bridge lift (roughly 50%..75% of each chorus) opens register, colour, ride and leaps.
      const bridge = p >= 0.48 && p <= 0.76 ? Math.sin(((p - 0.48) / 0.28) * Math.PI) : 0;
      level = 0.32 + 0.22 * x + bridge * 0.42 - tailSettle(p, formBars) * 0.6;
      colorBias = bridge * 0.18;
      rideBias = bridge * 0.15;
      motionBias = bridge * 0.16;
    } else if (preset === "trading") {
      // 4 bars of room (soloist) alternating with 4 bars of active band conversation.
      const active = fourBlock === 1;
      level = (active ? 0.68 : 0.28) + x * 0.12 - (x > 0.9 ? 0.15 : 0);
      kicksBias = active ? 0.22 : -0.15;
      spaceBias = active ? -0.15 : 0.25;
      rideBias = active ? 0.14 : -0.12;
    } else if (preset === "breakdown") {
      // Confident start, deep breakdown in the middle (bars ~35%..55%), big comeback peaking ~84%, soft out.
      const drop = x >= 0.3 && x <= 0.58 ? Math.sin(((x - 0.3) / 0.28) * Math.PI) : 0;
      const comeback = x > 0.58 ? asymmetricBell((x - 0.58) / 0.42, 0.65) : 0.52 * (1 - x * 0.4);
      level = x >= 0.3 && x <= 0.58 ? 0.46 - drop * 0.34 : 0.22 + comeback * 0.68;
      spaceBias = drop * 0.36;
      rideBias = -drop * 0.22;
    } else if (preset === "build") {
      level = x * 0.85 + (p - 0.5) * 0.25 + 0.08;
    } else if (preset === "arch") {
      level = Math.sin(x * Math.PI) ** 1.5;
    } else if (preset === "waves") {
      level = 0.5 - 0.5 * Math.cos((2 * Math.PI * bar) / 16);
    } else {
      level = 0.5;
    }

    curves.register.push(clamp(0.15 + level * 0.7));
    curves.density.push(clamp(0.12 + level * 0.7));
    curves.color.push(clamp(0.2 + level * 0.65 + colorBias));
    curves.intensity.push(clamp(0.22 + level * 0.62));
    curves.kicks.push(clamp(0.05 + level * 0.75 + kicksBias));
    curves.ornaments.push(clamp(0.2 + level * 0.18));
    curves.sustain.push(clamp(0.75 - level * 0.35));
    curves.ride.push(clamp(0.18 + level * 0.64 + rideBias));
    curves.bassMotion.push(clamp(0.24 + level * 0.5 + motionBias));
    curves.bassSpace.push(clamp(0.52 - level * 0.28 + spaceBias));
    curves.pocket.push(clamp(0.4 + level * 0.24));
    curves.tempoDrift.push(clamp(0.18 + level * 0.25));
  }
  return curves;
}

/** A curve with every bar at the same values, for tests and experiments. */
export function flatCurves(values: Partial<Expression>, bars: number): Curves {
  return Object.fromEntries(PARAMETERS.map((p) => [p.key, Array<number>(bars).fill(values[p.key] ?? DEFAULT_EXPRESSION[p.key])])) as unknown as Curves;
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
  { weight: 3, level: (x) => 0.18 + 0.7 * asymmetricBell(x, 0.74) }, // late climax with soft out
  { weight: 2, level: (x) => 0.2 + 0.7 * Math.sin(Math.PI * Math.min(1, x * 1.15)) }, // peak late, calm ending
  { weight: 1.5, level: (x) => 0.25 + 0.6 * Math.sin(Math.PI * x) ** 2 }, // peak in the middle
  { weight: 1, level: (x) => 0.3 + 0.25 * (1 - Math.cos(4 * Math.PI * x)) * (0.6 + 0.4 * x) }, // two peaks
  { weight: 1, level: (x) => (x < 0.25 ? 0.18 : 0.3 + 0.58 * asymmetricBell((x - 0.25) / 0.75, 0.7)) }, // quiet theme, then rising solos + soft out
];

/** How each parameter follows the shared level, and how far it wanders on its own. */
const FOLLOW: Record<Parameter, { base: number; gain: number; wander: number }> = {
  register: { base: 0.12, gain: 0.72, wander: 0.18 },
  density: { base: 0.1, gain: 0.75, wander: 0.15 },
  color: { base: 0.15, gain: 0.7, wander: 0.2 },
  intensity: { base: 0.2, gain: 0.68, wander: 0.08 },
  kicks: { base: 0.02, gain: 0.8, wander: 0.18 },
  ornaments: { base: 0.18, gain: 0.25, wander: 0.12 },
  sustain: { base: 0.8, gain: -0.45, wander: 0.15 },
  ride: { base: 0.15, gain: 0.68, wander: 0.15 },
  bassMotion: { base: 0.22, gain: 0.5, wander: 0.18 },
  bassSpace: { base: 0.52, gain: -0.32, wander: 0.18 },
  pocket: { base: 0.42, gain: 0.22, wander: 0.12 },
  tempoDrift: { base: 0.24, gain: 0.16, wander: 0.12 },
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

export type GroupContour = "headSolo" | "latePeak" | "arch" | "waves" | "flat";

/**
 * Shifts the musical peak / mass earlier (`bias < 0`, ~25%) or later (`bias > 0`, ~75%)
 * while keeping the ending soft and rounded rather than spiking to the ceiling.
 */
export function focusCurve(values: number[], bias: number): number[] {
  if (values.length <= 2 || bias === 0) return [...values];
  const center = 0.5 + bias * 0.26; // 0.24 (early) .. 0.76 (late)
  const raw = values.map((_, i) => {
    const x = i / (values.length - 1);
    return asymmetricBell(x, center) - asymmetricBell(x, 0.5);
  });
  const meanDelta = raw.reduce((s, d) => s + d, 0) / raw.length;
  const strength = Math.abs(bias) * 0.85;
  return values.map((v, i) => clamp(v + (raw[i] - meanDelta) * strength));
}

/**
 * Adjusts dynamic contrast (`amount` in -1..1) around the curve's current mean:
 * negative flattens toward steady, positive opens up highs and lows.
 */
export function contrastCurve(values: number[], amount: number): number[] {
  if (values.length === 0 || amount === 0) return [...values];
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const factor = 2 ** amount;
  return values.map((v) => clamp(mean + (v - mean) * factor));
}

/** Tilts values linearly over their range (`amount` in -1..1). */
export function tiltCurve(values: number[], amount: number): number[] {
  if (values.length <= 1 || amount === 0) return [...values];
  return values.map((v, i) => {
    const t = i / (values.length - 1) - 0.5;
    return clamp(v + amount * 0.8 * t);
  });
}

/** Shapes a range into a musical contour centered around its current mean. */
export function shapeContour(values: number[], contour: GroupContour): number[] {
  if (values.length === 0) return [];
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  if (contour === "flat") return values.map(() => clamp(mean));
  const raw = values.map((_, i) => {
    const t = values.length > 1 ? i / (values.length - 1) : 0.5;
    if (contour === "headSolo") {
      // Quiet start, gradual solo lift peaking around 78%, soft out-head.
      return t < 0.2 ? 0.35 : asymmetricBell((t - 0.15) / 0.85, 0.72);
    }
    if (contour === "latePeak") return asymmetricBell(t, 0.72);
    if (contour === "waves") return 0.5 - 0.45 * Math.cos(4 * Math.PI * t);
    return Math.sin(t * Math.PI) ** 1.3; // arch
  });
  const rawMean = raw.reduce((s, v) => s + v, 0) / raw.length;
  return raw.map((v) => clamp(mean + (v - rawMean) * 0.75));
}
