// Unrolls a lead sheet and an arrangement into bars, and answers
// "which chord sounds at this beat?" for all musicians.

import { parseChord } from "./chords";
import { BEATS_PER_BAR } from "./types";
import type { Arrangement, Bar, Chord, ChorusPlan, Expression, ResolvedHit, Song } from "./types";

export interface Timeline {
  bars: Bar[];
  hits: ResolvedHit[];
  /** Number of song beats (count-in excluded), ending bar included. */
  length: number;
  chordAt(beat: number): Chord;
  barAt(beat: number): Bar;
  /** Song beat at which the next chord change after `beat` happens (end of song if none). */
  nextChangeAfter(beat: number): number;
}

export function buildTimeline(song: Song, arrangement: Arrangement): Timeline {
  const formBars = song.form.map((symbols) => {
    if (symbols.length === 1) return [{ chord: parseChord(symbols[0]), beat: 0 }];
    if (symbols.length === 2)
      return [
        { chord: parseChord(symbols[0]), beat: 0 },
        { chord: parseChord(symbols[1]), beat: 2 },
      ];
    throw new Error(`A bar holds one or two chords, got ${symbols.join(" ")}`);
  });

  const bars: Bar[] = [];
  arrangement.choruses.forEach((plan, chorus) => {
    formBars.forEach((slots, i) => {
      const expression = expressionAt(arrangement, plan, bars.length, i / Math.max(1, formBars.length - 1));
      bars.push({ index: bars.length, chorus, formBar: i + 1, slots, plan, expression, isEnding: false });
    });
  });
  const lastPlan = arrangement.choruses[arrangement.choruses.length - 1];
  bars.push({
    index: bars.length,
    chorus: arrangement.choruses.length,
    formBar: 0,
    slots: [{ chord: parseChord(song.ending), beat: 0 }],
    plan: lastPlan,
    expression: expressionAt(arrangement, lastPlan, bars.length, 1),
    isEnding: true,
  });

  const length = bars.length * BEATS_PER_BAR;
  const endingStart = (bars.length - 1) * BEATS_PER_BAR;

  const hits: ResolvedHit[] = [];
  for (let chorus = 0; chorus < arrangement.choruses.length; chorus++) {
    for (const hit of arrangement.hits) {
      const beat = (chorus * formBars.length + hit.bar - 1) * BEATS_PER_BAR + hit.beat;
      // A hit within the last beat before the ending anticipates the final chord.
      hits.push({ beat, final: beat >= endingStart - 1 && beat < endingStart });
    }
  }
  hits.sort((a, b) => a.beat - b.beat);

  // Flat list of chord changes for fast lookup.
  const changes = bars.flatMap((bar) =>
    bar.slots.map((slot) => ({ beat: bar.index * BEATS_PER_BAR + slot.beat, chord: slot.chord })),
  );

  const barAt = (beat: number): Bar =>
    bars[Math.min(bars.length - 1, Math.max(0, Math.floor(beat / BEATS_PER_BAR)))];

  const chordAt = (beat: number): Chord => {
    let current = changes[0].chord;
    for (const change of changes) {
      if (change.beat <= beat + 1e-9) current = change.chord;
      else break;
    }
    return current;
  };

  const nextChangeAfter = (beat: number): number => {
    for (const change of changes) if (change.beat > beat + 1e-9) return change.beat;
    return length;
  };

  return { bars, hits, length, chordAt, barAt, nextChangeAfter };
}

/** True if `beat` lies inside the window in which the band holds a hit. */
export function inHitWindow(hits: ResolvedHit[], beat: number, before = 0, after = 1.5): boolean {
  return hits.some((hit) => beat >= hit.beat - before - 1e-9 && beat < hit.beat + after - 1e-9 && beat !== hit.beat);
}

/** How long the band holds a hit, in beats. A final hit rings through the ending bar. */
export function hitLength(hit: ResolvedHit): number {
  return hit.final ? BEATS_PER_BAR + 0.5 : 1;
}

/** Resolves the expression of one bar. `position` runs from 0 (first bar of the form) to 1 (last bar). */
function expressionAt(arrangement: Arrangement, plan: ChorusPlan, barIndex: number, position: number): Expression {
  const live = arrangement.overrides?.filter((o) => o.fromBar <= barIndex).pop();
  if (live?.expression) return live.expression;
  const base = plan.expression;
  if (!arrangement.autoArc) return base;
  const rise = (position - 0.4) * 0.25; // slightly below the plan at the start, above it at the end
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return { ...base, activity: clamp(base.activity + rise), intensity: clamp(base.intensity + rise), kicks: clamp(base.kicks + rise) };
}
