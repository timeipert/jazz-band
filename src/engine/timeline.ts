// Unrolls a lead sheet and an arrangement into bars, and answers
// "which chord sounds at this beat?" for all musicians.

import { parseChord } from "./chords";
import { DEFAULT_EXPRESSION } from "./curves";
import { chordBeats, MAX_CHORDS, meterOf } from "./meter";
import type { Meter } from "./meter";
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
  const meters = song.form.map((_, i) => meterOf(song.meters?.[i]));
  const formBars = song.form.map((chosen, i) => {
    const symbols = (arrangement.alternatives && song.alts?.[i]) || chosen;
    if (symbols.length < 1 || symbols.length > MAX_CHORDS) throw new Error(`A bar holds one to four chords, got ${symbols.join(" ")}`);
    const beats = chordBeats(meters[i], symbols.length);
    // A repeated symbol holds the chord; it is not a new chord.
    return symbols.flatMap((symbol, k) => (k > 0 && symbol === symbols[k - 1] ? [] : [{ chord: parseChord(symbol), beat: beats[k] }]));
  });

  const bars: Bar[] = [];
  let at = 0;
  const place = (meter: Meter) => {
    const out = { start: at, beats: meter.beats, meter };
    at += meter.beats;
    return out;
  };
  arrangement.choruses.forEach((chorusPlan, chorus) => {
    const next = arrangement.choruses[chorus + 1];
    formBars.forEach((slots, i) => {
      const change = transition(chorusPlan);
      bars.push({
        index: bars.length,
        chorus,
        formBar: i + 1,
        slots,
        ...place(meters[i]),
        expression: barExpression(arrangement, bars.length),
        ...change,
        // The eighths of 6/8 and 12/8 are never swung.
        straight: meters[i].compound ? 1 : change.straight,
        isEnding: false,
      });
    });
  });
  const lastPlan = arrangement.choruses[arrangement.choruses.length - 1];
  const lastMeter = meters[meters.length - 1];
  bars.push({
    index: bars.length,
    chorus: arrangement.choruses.length,
    formBar: 0,
    slots: [{ chord: parseChord(song.ending), beat: 0 }],
    ...place(lastMeter),
    ...transition(lastPlan),
    expression: barExpression(arrangement, bars.length),
    isEnding: true,
  });

  const length = at;
  const endingStart = bars[bars.length - 1].start;

  // A hit sounds at its place in the form in each chorus it is meant for.
  const beats = new Map<number, HitStrength>();
  for (let chorus = 0; chorus < arrangement.choruses.length; chorus++) {
    for (const hit of arrangement.hits) {
      if (hit.bar > formBars.length || !(hit.choruses?.includes(chorus + 1) ?? true)) continue;
      const bar = bars[chorus * formBars.length + hit.bar - 1];
      if (hit.beat < bar.beats) beats.set(bar.start + hit.beat, hit.strength ?? 2);
    }
  }
  // A change of feel is announced by a break: the band plays one chord on beat 3 of the last bar and
  // stops, the drummer fills alone, and the new feel starts on the downbeat (strong crash). Skipped
  // where the player placed a hit of their own in the last two beats, and in bars shorter than four beats.
  const breaks = new Map<number, number>();
  if (arrangement.breaks !== false) {
    arrangement.choruses.forEach((plan, chorus) => {
      const next = arrangement.choruses[chorus + 1];
      if (!next || (next.bass === plan.bass && next.drums === plan.drums)) return;
      const last = bars[(chorus + 1) * formBars.length - 1];
      if (last.beats < 4 || last.meter.compound || last.slots.length > 2) return;
      const at = last.start + last.beats / 2;
      if ([...beats.keys()].some((b) => b >= at - 1 && b < last.start + last.beats)) return;
      beats.set(at, 2);
      breaks.set(at, last.beats / 2);
    });
  }
  const hits: ResolvedHit[] = [...beats]
    .sort(([a], [b]) => a - b)
    .map(([beat, strength], i, all) => {
      const next = all[i + 1]?.[0];
      // The last hit within the final beat anticipates the closing chord.
      const final = beat >= endingStart - 1 && beat < endingStart && next === undefined;
      // A light accent does not stop the time.
      const length = final ? lastMeter.beats + 0.5 : breaks.get(beat) ?? Math.min(strength === 1 ? 0.5 : 1, (next ?? Infinity) - beat);
      return { beat, final, length, strength, ...(breaks.has(beat) ? { isBreak: true } : {}) };
    });

  // Flat list of chord changes for fast lookup.
  const changes = bars.flatMap((bar) =>
    bar.slots.map((slot) => ({ beat: bar.start + slot.beat, chord: slot.chord })),
  );

  const barAt = (beat: number): Bar => {
    let lo = 0;
    let hi = bars.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bars[mid].start <= beat) lo = mid;
      else hi = mid - 1;
    }
    return bars[lo];
  };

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

  const centre = (bar: Bar) => bar.start + bar.beats / 2; // bar centres carry the values
  const expressionAt = (beat: number): Expression => {
    const i = barAt(beat).index;
    const from = beat < centre(bars[i]) ? i - 1 : i;
    const first = bars[Math.max(0, from)];
    const second = bars[Math.min(bars.length - 1, Math.max(0, from + 1))];
    const t = first === second ? 0 : Math.min(1, Math.max(0, (beat - centre(first)) / (centre(second) - centre(first))));
    const out = { ...first.expression };
    for (const key of Object.keys(out) as (keyof Expression)[]) out[key] = first.expression[key] + (second.expression[key] - first.expression[key]) * t;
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
  const out = { ...DEFAULT_EXPRESSION };
  for (const [key, values] of Object.entries(arrangement.curves) as [keyof Expression, number[]][]) {
    if (values && values.length > 0) out[key] = values[Math.min(bar, values.length - 1)];
  }
  return out;
}

/**
 * A change of feel arrives cleanly: the old feel plays to the end of the last bar and the new one
 * starts together on the next downbeat, as a band does after a break or a fill. (A gradual mix of
 * the two feels over several bars sounded unnatural.) The straightness of the eighths follows the
 * drums of the bar.
 */
const STRAIGHT_FEELS = new Set<Feel>(["bossa", "samba", "afro", "funk"]);

function transition(plan: ChorusPlan) {
  return { plan: { bass: plan.bass, drums: plan.drums }, straight: STRAIGHT_FEELS.has(plan.drums) ? 1 : 0 };
}
