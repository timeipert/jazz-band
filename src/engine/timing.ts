// Turns musical positions into seconds: swing, and where each musician sits on the beat.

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
 * Swing ratio that falls as the tempo rises: long-short at slow tempos,
 * nearly even eighths at very fast tempos.
 */
export function autoSwing(tempo: number): number {
  const fraction = 0.7 - ((tempo - 100) / 200) * 0.15;
  return Math.min(0.72, Math.max(0.53, fraction));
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

export function eventTime(event: NoteEvent, opts: TimingOptions): { start: number; duration: number } {
  const secondsPerBeat = 60 / opts.tempo;
  const offset = (PLACEMENT_MS[event.instrument] + event.jitterMs) / 1000;
  const swing = opts.swing + (0.5 - opts.swing) * (event.straight ?? 0);
  const start = swingBeat(event.beat, swing) * secondsPerBeat + offset;
  const end = swingBeat(event.beat + event.duration, swing) * secondsPerBeat + offset;
  return { start: Math.max(0, start), duration: Math.max(0.05, end - start) };
}
