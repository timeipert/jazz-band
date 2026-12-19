// Turns musical positions into seconds: swing, and where each musician sits on the beat.

import type { Rng } from "./rng";
import type { Instrument, NoteEvent } from "./types";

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

/**
 * Maps a musical beat position to a smoothly tempo-warped beat position.
 * Count-in (`beat <= 0`) stays metronomic; after beat 0 the integral of multi-scale
 * sinusoidal tempo breathing is strictly monotonic (`>= 0.955` slope).
 */
export function warpBeat(beat: number, opts: Pick<TimingOptions, "drift" | "driftSeed">): number {
  const { amp, seed } = driftParams(opts);
  if (amp <= 0 || beat <= 0) return beat;
  let offset = 0;
  for (let i = 0; i < DRIFT_MODES.length; i++) {
    const [period, weight, basePhase] = DRIFT_MODES[i];
    const w = (2 * Math.PI) / period;
    const phase = basePhase + seed * (i + 1);
    offset += (weight / w) * (Math.cos(phase) - Math.cos(w * beat + phase));
  }
  return beat + amp * offset;
}

/** Inverse of `warpBeat` (via Newton-Raphson) so the live playhead tracks the exact song beat. */
export function unwarpBeat(warped: number, opts: Pick<TimingOptions, "drift" | "driftSeed">): number {
  const { amp, seed } = driftParams(opts);
  if (amp <= 0 || warped <= 0) return warped;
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
