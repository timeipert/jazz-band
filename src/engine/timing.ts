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

export function eventTime(event: NoteEvent, opts: TimingOptions): { start: number; duration: number } {
  const secondsPerBeat = 60 / opts.tempo;
  const offset = (placementMs(event, opts.tempo) + event.jitterMs) / 1000;
  const swing = opts.swing + (0.5 - opts.swing) * (event.straight ?? 0);
  const start = swingBeat(event.beat, swing) * secondsPerBeat + offset;
  const end = swingBeat(event.beat + event.duration, swing) * secondsPerBeat + offset;
  return { start: Math.max(0, start), duration: Math.max(0.05, end - start) };
}
