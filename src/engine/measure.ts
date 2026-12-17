// Numbers that describe the comping rhythm of a performance, so a change of the
// rhythm model can be checked by measurement and not only by ear
// (docs/comping-rhythm-plan.md, step 1). Only 4/4 swing bars are counted.

import type { Phrase } from "./plan";
import type { Bar } from "./types";

export interface CompingMeasure {
  /** Swing bars counted. */
  bars: number;
  /** Strokes per bar, on average. */
  strokesPerBar: number;
  /** Share of strokes on beat 1, on beat 3, and off the beat. */
  onOne: number;
  onThree: number;
  offbeat: number;
  /**
   * Bars that open a four-bar phrase with a new chord: share in which that chord
   * is struck on beat 1 or anticipated on the "and" of 4 before.
   */
  phraseStartsSet: number;
  /** Share of chord changes that no stroke sounds (struck on or up to an eighth before). */
  changesUnstruck: number;
  /** Longest run of bars with exactly the same rhythm. */
  longestSameRun: number;
  /** Strokes per bar by place in the eight-bar period (bars 1–8). */
  byPlace: number[];
}

/** Stroke positions (eighths from the start of each bar) for every song bar index. */
function strokesByBar(phrases: Phrase[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const phrase of phrases) {
    const eighths = phrase.bars[0].beats * 2;
    for (const [p] of phrase.stabs) {
      const index = phrase.startBar + Math.floor(p / eighths);
      out.set(index, [...(out.get(index) ?? []), p % eighths]);
    }
  }
  return out;
}

export function measureComping(phrases: Phrase[]): CompingMeasure {
  const swing = (b: Bar) => b.meter.sig === "4/4";
  const swingPhrases = phrases.filter((p) => !p.twoFeel && !p.bossa && swing(p.bars[0]));
  const bars = swingPhrases.flatMap((p) => p.bars);
  const strokes = strokesByBar(swingPhrases);
  const at = (index: number) => strokes.get(index) ?? [];
  const all = bars.flatMap((b) => at(b.index));
  const share = (n: number, of: number) => (of ? n / of : 0);

  let starts = 0;
  let set = 0;
  let changes = 0;
  let unstruck = 0;
  for (const bar of bars) {
    const before = bars.find((b) => b.index === bar.index - 1);
    const pushed = !!before && at(before.index).includes(7);
    const newChord = !before || before.slots[before.slots.length - 1].chord.symbol !== bar.slots[0].chord.symbol;
    if (newChord && (bar.formBar - 1) % 4 === 0) {
      starts++;
      if (pushed || at(bar.index).includes(0)) set++;
    }
    bar.slots.forEach((slot, k) => {
      const changed = k > 0 ? bar.slots[k - 1].chord.symbol !== slot.chord.symbol : newChord;
      if (!changed) return;
      changes++;
      const from = slot.beat * 2 - 1;
      const to = (bar.slots[k + 1]?.beat ?? bar.beats) * 2 - 1;
      const heard = at(bar.index).some((p) => p >= from && p < to) || (slot.beat === 0 && pushed);
      if (!heard) unstruck++;
    });
  }

  let run = 1;
  let longest = bars.length ? 1 : 0;
  for (let i = 1; i < bars.length; i++) {
    const same = bars[i].index === bars[i - 1].index + 1 && at(bars[i].index).join() === at(bars[i - 1].index).join();
    run = same ? run + 1 : 1;
    longest = Math.max(longest, run);
  }

  const byPlace = Array.from({ length: 8 }, (_, place) => {
    const here = bars.filter((b) => (b.formBar - 1) % 8 === place);
    return share(here.reduce((s, b) => s + at(b.index).length, 0), here.length);
  });

  return {
    bars: bars.length,
    strokesPerBar: share(all.length, bars.length),
    onOne: share(all.filter((p) => p === 0).length, all.length),
    onThree: share(all.filter((p) => p === 4).length, all.length),
    offbeat: share(all.filter((p) => p % 2 === 1).length, all.length),
    phraseStartsSet: share(set, starts),
    changesUnstruck: share(unstruck, changes),
    longestSameRun: longest,
    byPlace,
  };
}
