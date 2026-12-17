// Unrolls a lead sheet and an arrangement into bars, and answers
// "which chord sounds at this beat?" for all musicians.

import { parseChord } from "./chords";
import { BEATS_PER_BAR } from "./types";
import type { Arrangement, Bar, Chord, ChorusPlan, Expression, Feel, HitStrength, ResolvedHit, Song } from "./types";

export interface Timeline {
  bars: Bar[];
  hits: ResolvedHit[];
  /** Number of song beats (count-in excluded), ending bar included. */
  length: number;
  chordAt(beat: number): Chord;
  /** The playing style at a beat, gliding from the middle of one bar to the middle of the next. */
  expressionAt(beat: number): Expression;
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
  arrangement.choruses.forEach((chorusPlan, chorus) => {
    const next = arrangement.choruses[chorus + 1];
    formBars.forEach((slots, i) => {
      const toEnd = formBars.length - 1 - i; // 0 in the last bar of the chorus
      bars.push({
        index: bars.length,
        chorus,
        formBar: i + 1,
        slots,
        expression: barExpression(arrangement, bars.length),
        ...transition(chorusPlan, next, toEnd),
        isEnding: false,
      });
    });
  });
  const lastPlan = arrangement.choruses[arrangement.choruses.length - 1];
  bars.push({
    index: bars.length,
    chorus: arrangement.choruses.length,
    formBar: 0,
    slots: [{ chord: parseChord(song.ending), beat: 0 }],
    ...transition(lastPlan, undefined, 0),
    expression: barExpression(arrangement, bars.length),
    isEnding: true,
  });

  const length = bars.length * BEATS_PER_BAR;
  const endingStart = (bars.length - 1) * BEATS_PER_BAR;

  // A hit sounds at its place in the form in each chorus it is meant for.
  const beats = new Map<number, HitStrength>();
  for (let chorus = 0; chorus < arrangement.choruses.length; chorus++) {
    for (const hit of arrangement.hits) {
      if (hit.bar <= formBars.length && (hit.choruses?.includes(chorus + 1) ?? true)) beats.set((chorus * formBars.length + hit.bar - 1) * BEATS_PER_BAR + hit.beat, hit.strength ?? 2);
    }
  }
  const hits: ResolvedHit[] = [...beats]
    .sort(([a], [b]) => a - b)
    .map(([beat, strength], i, all) => {
      const next = all[i + 1]?.[0];
      // The last hit within the final beat anticipates the closing chord.
      const final = beat >= endingStart - 1 && beat < endingStart && next === undefined;
      // A light accent does not stop the time.
      const length = final ? BEATS_PER_BAR + 0.5 : Math.min(strength === 1 ? 0.5 : 1, (next ?? Infinity) - beat);
      return { beat, final, length, strength };
    });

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

  const expressionAt = (beat: number): Expression => {
    const at = beat / BEATS_PER_BAR - 0.5; // bar centres carry the values
    const a = bars[Math.min(bars.length - 1, Math.max(0, Math.floor(at)))].expression;
    const b = bars[Math.min(bars.length - 1, Math.max(0, Math.floor(at) + 1))].expression;
    const t = Math.min(1, Math.max(0, at - Math.floor(at)));
    const out = { ...a };
    for (const key of Object.keys(out) as (keyof Expression)[]) out[key] = a[key] + (b[key] - a[key]) * t;
    return out;
  };

  return { bars, hits, length, chordAt, barAt, nextChangeAfter, expressionAt };
}

/** True if `beat` lies inside the window in which the band holds a hit. */
export function inHitWindow(hits: ResolvedHit[], beat: number, before = 0, after = 1.5): boolean {
  return hits.some((hit) => beat >= hit.beat - before - 1e-9 && beat < hit.beat + after - 1e-9 && beat !== hit.beat);
}

/** How long the band holds a hit, in beats. */
export function hitLength(hit: ResolvedHit): number {
  return hit.length;
}

function barExpression(arrangement: Arrangement, bar: number): Expression {
  const out = {} as Expression;
  for (const [key, values] of Object.entries(arrangement.curves) as [keyof Expression, number[]][]) {
    out[key] = values[Math.min(bar, values.length - 1)];
  }
  return out;
}

/**
 * Prepares a change of feel so that it does not arrive all at once: the bass
 * starts to walk (or stops walking) two bars early, the drums mix in the coming
 * pattern over four bars, and the eighths straighten or swing over two bars.
 */
function transition(plan: ChorusPlan, next: ChorusPlan | undefined, toEnd: number) {
  const even = (feel: Feel) => (feel === "bossa" ? 1 : 0);
  let bass = plan.bass;
  if (next && toEnd < 2 && plan.bass !== "bossa" && next.bass !== "bossa") bass = next.bass;
  let straight = even(plan.drums);
  if (next && toEnd < 2) straight += (even(next.drums) - straight) * (toEnd === 1 ? 1 / 3 : 2 / 3);
  const leadIn = next && next.drums !== plan.drums && toEnd < 4 ? { drums: next.drums, amount: (4 - toEnd) / 5 } : undefined;
  return { plan: { bass, drums: plan.drums }, straight, ...(leadIn ? { leadIn } : {}) };
}
