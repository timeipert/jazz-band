// The pianist's rhythm in 4/4 swing as a probabilistic model (docs/comping-rhythm-plan.md,
// section 3). Every bar gets one rhythm cell: which of its eight eighths are struck
// and how long each is held. The cell is drawn from a categorical distribution that
// depends on the situation of the bar (where its chords change, its place in the
// phrase, whether the next bar brings a new chord, whether the bar before pushed
// into it). The distribution has a Dirichlet prior written as pseudo-counts by rules
// (`prior`); learnt counts (transcriptions, listening) are added on top of it.
//
// Positions are eighths from the start of the bar: 0 is beat 1, 3 the "and" of 2,
// 7 the "and" of 4. A stroke on an "and" sounds the chord of the next half beat, so
// a stroke on 7 anticipates the next bar.

import type { Stab } from "./figures";
import type { Rng } from "./rng";
import type { Bar } from "./types";

export interface Cell {
  id: string;
  name: string;
  stabs: Stab[];
}

const cell = (id: string, name: string, stabs: Stab[]): Cell => ({ id, name, stabs });

export const CELLS: Cell[] = [
  cell("rest", "rest", []),
  cell("1-held", "beat 1, held", [[0, 6]]),
  cell("1", "beat 1, short", [[0, 1]]),
  cell("1-2&", "Charleston (1, and of 2)", [[0, 1], [3, 1]]),
  cell("1-3", "beats 1 and 3", [[0, 3], [4, 3]]),
  cell("1-4", "beats 1 and 4", [[0, 2], [6, 1]]),
  cell("1-4&", "beat 1, push on the and of 4", [[0, 2], [7, 2]]),
  cell("1-2&-4&", "Charleston and push", [[0, 1], [3, 1], [7, 2]]),
  cell("1&", "and of 1, held", [[1, 3]]),
  cell("2", "beat 2", [[2, 1]]),
  cell("2-4", "beats 2 and 4", [[2, 1], [6, 1]]),
  cell("2&", "and of 2", [[3, 1]]),
  cell("2&-held", "and of 2, held", [[3, 4]]),
  cell("2&-3&", "and of 2, and of 3", [[3, 1], [5, 1]]),
  cell("2&-4&", "and of 2, push", [[3, 1], [7, 2]]),
  cell("3", "beat 3", [[4, 3]]),
  cell("3&", "and of 3", [[5, 1]]),
  cell("4&", "push on the and of 4", [[7, 2]]),
  cell("1&-2&-4", "running offbeats", [[1, 1], [3, 1], [6, 1]]),
  cell("1-2&-3&", "1, and of 2, and of 3", [[0, 1], [3, 1], [5, 1]]),
  cell("2-3&-4&", "2, and of 3, push", [[2, 1], [5, 1], [7, 2]]),
  cell("1-3-4&", "1, 3, push", [[0, 2], [4, 2], [7, 2]]),
  cell("busy", "1, 2, and of 3, push", [[0, 1], [2, 1], [5, 1], [7, 2]]),
];

export const cellById = new Map(CELLS.map((c) => [c.id, c]));

/** What the cell of a bar depends on. */
export interface Situation {
  /** "new": a new chord on beat 1; "same": the chord of the bar before goes on; "two": two chords. */
  change: "new" | "same" | "two";
  /** Place in the four-bar phrase: first, middle or last bar. */
  place: "first" | "middle" | "last";
  /** The next bar starts with another chord. */
  nextNew: boolean;
  /** The bar before ended with a push on the "and" of 4. */
  pushedIn: boolean;
  /** The last bar of a chorus (the turnaround): it leads into the next chorus and is rarely empty. */
  end?: boolean;
}

export const situationKey = (s: Situation) => `${s.change}|${s.place}|${s.nextNew ? "next" : "-"}|${s.pushedIn ? "pushed" : "-"}`;

export function situationOf(bar: Bar, before: Bar | undefined, next: Bar | undefined, pushedIn: boolean): Situation {
  const lastOf = (b: Bar) => b.slots[b.slots.length - 1].chord.symbol;
  const changes = bar.slots.filter((s, k) => k > 0 && bar.slots[k - 1].chord.symbol !== s.chord.symbol).length;
  const newChord = !before || lastOf(before) !== bar.slots[0].chord.symbol;
  const inPhrase = (bar.formBar - 1) % 4;
  return {
    change: changes > 0 ? "two" : newChord ? "new" : "same",
    place: inPhrase === 0 ? "first" : inPhrase === 3 ? "last" : "middle",
    nextNew: !!next && next.slots[0].chord.symbol !== lastOf(bar),
    pushedIn,
    end: !next || next.chorus !== bar.chorus || undefined,
  };
}

const has = (c: Cell, p: number) => c.stabs.some(([q]) => q === p);
const strikesIn = (c: Cell, from: number, to: number) => c.stabs.some(([q]) => q >= from && q < to);

/**
 * The rule prior: pseudo-counts of a cell in a situation. The sum over the cells is
 * about 30, so a few dozen learnt observations can move it (open question 4 of the plan).
 * 0 means the cell is never played in this situation.
 */
export function prior(c: Cell, s: Situation, split = 2): number {
  // Never two strokes an eighth apart across the bar line, never a stroke on 1 after a push:
  // the pushed chord is already sounding.
  if (s.pushedIn && strikesIn(c, 0, 1)) return 0;
  // A push only makes sense into a new chord.
  if (has(c, 7) && !s.nextNew) return 0;

  let w = 1;
  if (s.change === "new") {
    const heard = s.pushedIn || strikesIn(c, 0, 3);
    if (!heard) w *= 0.05;
    if (s.place === "first") {
      // A phrase opens by setting the new chord: on the 1, often held.
      if (has(c, 0)) w *= c.stabs[0][1] >= 3 ? 3.5 : 2.5;
      if (s.pushedIn) w *= c.stabs.length <= 1 ? 3 : 1;
    } else {
      // Inside a phrase: the 1, a late entry on the "and" of 1 or beat 2, or nothing after a push.
      if (has(c, 0)) w *= 2;
      if (has(c, 1) || has(c, 2)) w *= 1.8;
    }
  } else if (s.change === "same") {
    // The chord goes on: room, a short answer on an offbeat.
    if (c.id === "rest") w *= 4;
    if (has(c, 0)) w *= 0.4;
    if (c.stabs.length === 1 && c.stabs[0][0] % 2 === 1) w *= 2.5;
  } else {
    // Two chords: each one struck, on its beat or an eighth before.
    const half = split * 2;
    const first = s.pushedIn || strikesIn(c, 0, half - 1);
    const second = strikesIn(c, half - 1, half + 2);
    w *= (first ? 1 : 0.05) * (second ? 1 : 0.05);
    if (c.id === "1-3" || c.id === "1-2&-4&" || c.id === "2&-held") w *= 2.5;
  }
  if (s.place === "last" && s.nextNew && has(c, 7)) w *= 3.5;
  if (s.end) w *= c.id === "rest" ? 0.2 : has(c, 7) ? 1.6 : 1;
  if (s.place === "middle" && has(c, 7)) w *= 2.2;
  return w * 1.5;
}

/** Learnt pseudo-counts per situation key and cell id; added to the rule prior. */
export type CellCounts = Record<string, Record<string, number>>;

export interface CellChoice {
  /** Wanted strokes per bar, from the density curve. */
  density: number;
  /** Cells of the bars before, newest last. */
  history: string[];
  counts?: CellCounts;
  split?: number;
}

/** The probability weight of each cell; the prior and learnt counts, shaped by density and memory. */
export function cellWeights(s: Situation, choice: CellChoice): number[] {
  const learnt = choice.counts?.[situationKey(s)] ?? {};
  const [twoBack, last] = [choice.history[choice.history.length - 2], choice.history[choice.history.length - 1]];
  return CELLS.map((c) => {
    const base = prior(c, s, choice.split);
    if (base === 0) return 0;
    let w = base + (learnt[c.id] ?? 0);
    // Density: cells near the wanted number of strokes.
    w *= Math.exp(-((c.stabs.length - choice.density) ** 2) / 1.2);
    // Memory: a cell from two bars back comes again (a two-bar idea), the same cell
    // three bars in a row is avoided.
    if (c.id === twoBack && s.change !== "two") w *= 1.6;
    if (c.id === last && c.id === twoBack) w *= 0.2;
    return w;
  });
}

export function drawCell(s: Situation, choice: CellChoice, rng: Rng): Cell {
  const weights = cellWeights(s, choice);
  return rng.weighted(
    CELLS.map((c, i) => ({ c, i })),
    ({ i }) => weights[i],
  ).c;
}

// --- Half-time (two-feel) ----------------------------------------------------------
// The band plays a two-feel: bass on 1 and 3, cross-stick on 3. The pianist leaves
// room: long chords on 1, sometimes on 3, an entry on the "and" of 2 that leans into
// beat 3, and a push into the next bar. Cells are whole bars of eight eighths; the
// same situation and memory model as in swing draws them.

export const HALF_CELLS: Cell[] = [
  cell("h-rest", "rest", []),
  cell("h-1-bar", "beat 1, held the whole bar", [[0, 8]]),
  cell("h-1-held", "beat 1, held", [[0, 6]]),
  cell("h-1-3", "beats 1 and 3", [[0, 4], [4, 4]]),
  cell("h-1-3&", "beat 1, and of 3", [[0, 5], [5, 3]]),
  cell("h-1-2&", "beat 1, and of 2 leaning into 3", [[0, 3], [3, 5]]),
  cell("h-1-push", "beat 1, push on the and of 4", [[0, 6], [7, 2]]),
  cell("h-2&", "and of 2, held", [[3, 5]]),
  cell("h-3", "beat 3", [[4, 4]]),
  cell("h-4&", "push on the and of 4", [[7, 2]]),
  cell("h-1-3-push", "1, 3, push", [[0, 4], [4, 3], [7, 2]]),
  cell("h-1-2&-push", "1, and of 2, push", [[0, 2], [3, 3], [7, 2]]),
  cell("h-busy", "1, and of 2, and of 3, push", [[0, 2], [3, 2], [5, 1], [7, 2]]),
];

/** Rule prior of the half-time cells; 0 means never in this situation. */
export function halfPrior(c: Cell, s: Situation, split = 2): number {
  if (s.pushedIn && strikesIn(c, 0, 1)) return 0;
  if (has(c, 7) && !s.nextNew) return 0;
  let w = 1;
  if (s.change === "new") {
    const heard = s.pushedIn || strikesIn(c, 0, 3);
    if (!heard) w *= 0.05;
    // A new chord is set on the 1 and allowed to ring.
    if (has(c, 0)) w *= c.stabs[0][1] >= 6 ? 3 : 1.6;
    if (s.pushedIn) w *= c.stabs.length <= 1 ? 3 : 1;
  } else if (s.change === "same") {
    // The chord goes on: mostly silence or one late answer, never a restrike on the 1.
    if (c.id === "h-rest") w *= 5;
    if (has(c, 0)) w *= 0.25;
    if (c.stabs.length === 1 && !has(c, 7)) w *= 1.5;
  } else {
    // Two chords: the second is struck on its beat or an eighth before.
    const half = split * 2;
    const first = s.pushedIn || strikesIn(c, 0, half - 1);
    const second = strikesIn(c, half - 1, half + 2);
    w *= (first ? 1 : 0.02) * (second ? 1 : 0.02);
    if (c.id === "h-1-3") w *= 3;
  }
  // The whole-bar chord only where nothing changes; three strokes only where the phrase builds.
  if (c.id === "h-1-bar" && s.change === "two") return 0;
  if (c.stabs.length >= 3 && s.place !== "last") w *= 0.6;
  if (s.place === "last" && s.nextNew && has(c, 7)) w *= 3;
  if (s.end) w *= c.id === "h-rest" ? 0.2 : has(c, 7) ? 1.6 : 1;
  return w * 1.5;
}

export function drawHalfCell(s: Situation, choice: CellChoice, rng: Rng): Cell {
  const [twoBack, last] = [choice.history[choice.history.length - 2], choice.history[choice.history.length - 1]];
  return rng.weighted(HALF_CELLS, (c) => {
    const base = halfPrior(c, s, choice.split);
    if (base === 0) return 0;
    let w = base * Math.exp(-((c.stabs.length - choice.density) ** 2) / 1.0);
    if (c.id === twoBack && s.change !== "two") w *= 1.6;
    // The same cell three bars in a row is avoided; so is a rest after a rest, which would leave four bars empty.
    if (c.id === last && c.id === twoBack) w *= 0.2;
    if (c.id === "h-rest" && last === "h-rest") w *= 0.1;
    return w;
  });
}
