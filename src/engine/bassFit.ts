// Does a note of a bass line suit the chord it is played over? A small rule of harmony that both the
// repair of patterns (bass.ts) and the check script (scripts/check-bass-patterns.ts) use.

export type NoteVerdict = "ok" | "tension" | "bad";

export interface NoteFacts {
  /** Pitch class above the chord root, 0 to 11. */
  pc: number;
  /** Pitch class (above the same root) of the note that follows, and the distance to it in semitones (signed). */
  nextPc: number;
  semitonesToNext: number;
  /** Free grid steps between the end of this note and the next one. */
  gapSteps: number;
  /** Length of the note in beats. */
  beats: number;
  /** On a beat, or accented. */
  onBeat: boolean;
  /** Chord tones and scale of the chord, as pitch classes above the root. */
  tones: number[];
  scale: number[];
}

/**
 * - a chord tone is always right;
 * - a note a semitone from a chord tone that follows at once is an approach note, and right (the blues
 *   third over a dominant chord is the same: a short note between the minor and the major third);
 * - a note of the chord's scale is a tension: right when short and off the beat, a clash when long or on a beat;
 * - any other note is wrong.
 */
export function judgeNote(f: NoteFacts): NoteVerdict {
  if (f.tones.includes(f.pc)) return "ok";
  const shortNote = f.beats <= 0.5 + 1e-9;
  const leadsIn = f.gapSteps === 0 && Math.abs(f.semitonesToNext) === 1 && f.tones.includes(f.nextPc);
  if (leadsIn && shortNote) return "ok";
  if (f.scale.includes(f.pc)) return shortNote && !f.onBeat ? "ok" : "tension";
  // Outside the scale: only a very short note that is passed over (between two scale notes) is bearable.
  return f.beats <= 0.25 + 1e-9 && !f.onBeat && f.gapSteps === 0 ? "tension" : "bad";
}
