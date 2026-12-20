// Turns musical positions into seconds: swing, and where each musician sits on the beat.

import type { Rng } from "./rng";
import type { Instrument, NoteEvent } from "./types";

export interface TempoMap {
  step: number;
  warped: Float64Array;
}

export interface TimingOptions {
  /** Quarter notes per minute. */
  tempo: number;
  /**
   * Where the offbeat eighth falls, as a fraction of the beat: 0.5 is straight,
   * 0.667 is a triplet swing.
   */
  swing: number;
  /** Natural human tempo breathing (0 = strict metronome, 1 = ±4.5% gentle phrase sway). */
  drift?: number;
  /** Per-beat tempo uncertainty curve (0..1), typically from Style `tempoDrift`. */
  driftAt?: (beat: number) => number;
  /** Precomputed monotonic beat-to-warped-beat lookup table for fast scheduling. */
  tempoMap?: TempoMap;
  /** Seed fixing the deterministic tempo-breathing phases for a take. */
  driftSeed?: number;
}

/**
 * Typical placement relative to the beat, in milliseconds. In many recordings the
 * bass sits slightly ahead of the ride and the pianist slightly behind it.
 * These values are a starting point to be tuned by ear or from measured recordings.
 */
export const PLACEMENT_MS: Record<Instrument, number> = {
  drums: 0,
  bass: -6,
  piano: 8,
  melody: 0,
};

export interface TempoEstimateInput {
  feel: string;
  style?: string;
  title?: string;
  form: string[][];
  meters?: (string | undefined)[];
}

/**
 * Estimates an idiomatic starting tempo (BPM) when a piece does not store one explicitly.
 * Combines style/title descriptors, feel, time signature, and harmonic rhythm (chords per bar).
 */
export function estimateTempo(input: TempoEstimateInput): number {
  const text = `${input.style ?? ""} ${input.title ?? ""}`.toLowerCase();
  const bars = Math.max(1, input.form.length);
  const chordsPerBar =
    input.form.reduce((sum, bar) => sum + Math.max(1, bar.filter((c, i) => i === 0 || c !== bar[i - 1]).length), 0) / bars;
  const sig = input.meters?.find(Boolean) ?? "4/4";

  let bpm: number;
  if (/ballad|very slow|largo|adagio|rubato/.test(text) || input.feel === "ballad") {
    bpm = /medium/.test(text) ? 84 : 68;
  } else if (/fast|up\s*-?\s*tempo|bebop|burn|bright/.test(text)) {
    bpm = /very fast|burn/.test(text) ? 236 : 204;
  } else if (/medium\s*up|med\.?\s*up|moderately fast/.test(text)) {
    bpm = 168;
  } else if (/slow swing|slow blues/.test(text)) {
    bpm = 96;
  } else if (/samba/.test(text) || input.feel === "samba") {
    bpm = 184;
  } else if (/bossa/.test(text) || input.feel === "bossa") {
    bpm = 128;
  } else if (/afro|songo|mambo|latin|calypso|salsa/.test(text) || input.feel === "afro") {
    bpm = /cha\s*cha/.test(text) ? 116 : 154;
  } else if (/funk|groove|pocket|soul|hip/.test(text) || input.feel === "funk") {
    bpm = 108;
  } else if (/blues|shuffle/.test(text) || input.feel === "blues") {
    bpm = 118;
  } else if (sig === "3/4" || /waltz/.test(text)) {
    bpm = 152;
  } else if (sig === "6/8" || sig === "12/8") {
    bpm = 108;
  } else if (input.feel === "halftime") {
    bpm = 126;
  } else {
    // Default medium swing adjusted gently by harmonic rhythm.
    bpm = chordsPerBar >= 1.8 ? 148 : chordsPerBar <= 1.05 ? 160 : 138;
  }

  // Slight harmonic-rhythm nudge: very dense changes feel better a touch steadier.
  if (bpm >= 120 && bpm <= 200 && chordsPerBar >= 2.2) bpm -= 10;
  return Math.max(60, Math.min(260, Math.round(bpm / 2) * 2));
}

/**
 * Swing ratio curve after Friberg & Sundström (2002):
 * - Below 200 BPM, the ratio falls smoothly from ~0.73 (slow swing) toward 2:1 (0.667).
 * - Above 200 BPM, the short offbeat eighth stays near a ~100 ms perceptual floor,
 *   flattening toward straight eighths at very fast tempos.
 */
export function autoSwing(tempo: number): number {
  const fraction = tempo <= 200
    ? 0.73 - ((tempo - 70) / 130) * 0.063
    : 1 - 0.1 / (60 / tempo);
  return Math.min(0.73, Math.max(0.53, fraction));
}

/** Maps a straight beat position to a swung one. Triplet positions stay where they are. */
export function swingBeat(beat: number, swing: number): number {
  const whole = Math.floor(beat);
  const frac = beat - whole;
  const near = (x: number) => Math.abs(frac - x) < 1e-6;
  if (near(1 / 3) || near(2 / 3) || near(0)) return beat;
  const mapped = frac <= 0.5 ? (frac / 0.5) * swing : swing + ((frac - 0.5) / 0.5) * (1 - swing);
  return whole + mapped;
}

/**
 * How far an instrument sits from the beat, in milliseconds, at a tempo. The offset shrinks as the
 * tempo rises (a laid-back pianist at 240 bpm cannot be 8 ms late). A piano chord on an offbeat
 * (an anticipation) leans forward instead of laying back, which keeps the pushes from dragging.
 * Starting values from listening, to be tuned by ear or from measured recordings.
 */
export function placementMs(event: NoteEvent, tempo: number): number {
  const scale = Math.min(1.4, Math.max(0.6, 130 / tempo));
  const base = PLACEMENT_MS[event.instrument] * scale;
  const frac = event.beat - Math.floor(event.beat);
  if (event.instrument === "drums") {
    if (event.piece === "hihatFoot") return -2 * scale;
    if (event.piece === "kick" && event.tag === undefined) return 2.5 * scale;
    if (event.piece === "ride" && Math.abs(frac - 0.5) < 1e-6) return 2 * scale;
    return base;
  }
  const offbeat = event.instrument === "piano" && Math.abs(frac - 0.5) < 1e-6;
  return offbeat ? base - 12 * scale : base;
}

/**
 * Adds a smooth, beat-correlated AR(1) "pocket" drift shared across the rhythm
 * section (after Jazz Trio Database / Datseris et al. 2019), so bass, drums and
 * piano breathe together instead of drifting with independent white noise.
 */
export function applyEnsemblePocket(
  events: NoteEvent[],
  rng: Rng,
  totalBeats: number,
  pocketAt: (beat: number) => number = () => 0.5,
): void {
  const steps = Math.max(1, Math.ceil(totalBeats * 2) + 2);
  const pocket = new Float64Array(steps);
  let drift = 0;
  for (let i = 0; i < steps; i++) {
    drift = 0.72 * drift + rng.range(-1.9, 1.9);
    drift = Math.max(-4.5, Math.min(4.5, drift));
    pocket[i] = drift;
  }
  for (const e of events) {
    if (e.instrument === "melody" || e.beat < 0) continue;
    const idx = Math.min(steps - 1, Math.max(0, Math.round(e.beat * 2)));
    const scale = 0.08 + pocketAt(e.beat) * 1.84;
    e.jitterMs += pocket[idx] * scale;
  }
}

const DRIFT_MODES = [
  [31.7, 0.55, 1.0],
  [13.3, 0.30, 2.3],
  [5.7, 0.15, 4.1],
] as const;

function driftParams(opts: Pick<TimingOptions, "drift" | "driftSeed">) {
  const amp = Math.max(0, Math.min(1, opts.drift ?? 0)) * 0.045;
  const seed = (opts.driftSeed ?? 1) * 0.6180339887;
  return { amp, seed };
}

/** Builds a strictly monotonic tempo-warp lookup table from a per-beat drift curve (0..1). */
export function buildTempoMap(totalBeats: number, driftAt: (beat: number) => number, driftSeed = 1): TempoMap {
  const step = 0.25;
  const count = Math.max(2, Math.ceil((Math.max(16, totalBeats) + 16) / step) + 1);
  const warped = new Float64Array(count);
  const seed = driftSeed * 0.6180339887;
  for (let i = 0; i < count - 1; i++) {
    const b = (i + 0.5) * step;
    const amp = Math.max(0, Math.min(1, driftAt(b))) * 0.045;
    let sway = 0;
    if (amp > 0) {
      for (let m = 0; m < DRIFT_MODES.length; m++) {
        const [period, weight, basePhase] = DRIFT_MODES[m];
        const w = (2 * Math.PI) / period;
        sway += weight * Math.sin(w * b + basePhase + seed * (m + 1));
      }
    }
    const slope = 1 + amp * sway;
    warped[i + 1] = warped[i] + step * slope;
  }
  return { step, warped };
}

function mapLookup(map: TempoMap, beat: number): number {
  const { step, warped } = map;
  const f = beat / step;
  const i = Math.min(warped.length - 2, Math.max(0, Math.floor(f)));
  const frac = f - i;
  return warped[i] + (warped[i + 1] - warped[i]) * frac;
}

function mapInverse(map: TempoMap, target: number): number {
  const { step, warped } = map;
  let lo = 0;
  let hi = warped.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (warped[mid] <= target) lo = mid;
    else hi = mid;
  }
  const span = warped[lo + 1] - warped[lo];
  const frac = span > 0 ? (target - warped[lo]) / span : 0;
  return (lo + frac) * step;
}

/**
 * Maps a musical beat position to a smoothly tempo-warped beat position.
 * Count-in (`beat <= 0`) stays metronomic; after beat 0 the integral of multi-scale
 * sinusoidal tempo breathing is strictly monotonic (`>= 0.955` slope).
 */
export function warpBeat(beat: number, opts: Pick<TimingOptions, "drift" | "driftSeed" | "tempoMap">): number {
  if (beat <= 0) return beat;
  if (opts.tempoMap) return mapLookup(opts.tempoMap, beat);
  const { amp, seed } = driftParams(opts);
  if (amp <= 0) return beat;
  let offset = 0;
  for (let i = 0; i < DRIFT_MODES.length; i++) {
    const [period, weight, basePhase] = DRIFT_MODES[i];
    const w = (2 * Math.PI) / period;
    const phase = basePhase + seed * (i + 1);
    offset += (weight / w) * (Math.cos(phase) - Math.cos(w * beat + phase));
  }
  return beat + amp * offset;
}

/** Inverse of `warpBeat` so the live playhead tracks the exact song beat. */
export function unwarpBeat(warped: number, opts: Pick<TimingOptions, "drift" | "driftSeed" | "tempoMap">): number {
  if (warped <= 0) return warped;
  if (opts.tempoMap) return mapInverse(opts.tempoMap, warped);
  const { amp, seed } = driftParams(opts);
  if (amp <= 0) return warped;
  let b = warped;
  for (let iter = 0; iter < 4; iter++) {
    const err = warpBeat(b, opts) - warped;
    let slope = 1;
    for (let i = 0; i < DRIFT_MODES.length; i++) {
      const [period, weight, basePhase] = DRIFT_MODES[i];
      const w = (2 * Math.PI) / period;
      const phase = basePhase + seed * (i + 1);
      slope += amp * weight * Math.sin(w * b + phase);
    }
    b -= err / slope;
  }
  return b;
}

export function eventTime(event: NoteEvent, opts: TimingOptions): { start: number; duration: number } {
  const secondsPerBeat = 60 / opts.tempo;
  const offset = (placementMs(event, opts.tempo) + event.jitterMs) / 1000;
  const swing = opts.swing + (0.5 - opts.swing) * (event.straight ?? 0);
  const start = warpBeat(swingBeat(event.beat, swing), opts) * secondsPerBeat + offset;
  const end = warpBeat(swingBeat(event.beat + event.duration, swing), opts) * secondsPerBeat + offset;
  return { start: Math.max(0, start), duration: Math.max(0.05, end - start) };
}
