import type { CellCounts } from "./cells";
// The pianist's rhythm vocabulary: two-bar figures, and what the page can
// change about them. Positions are eighths of two bars: 0–7 is the first bar,
// 8–15 the second; 0 is beat 1, 1 the "and" of 1.

import { groupStarts, meterOf, METERS } from "./meter";

/** [position in eighths, length in eighths]. Length 1 is a short stab. */
export type Stab = [number, number];

/** The three feels of 4/4, or a time signature such as "3/4" for every other metre. */
export type FigureStyle = string;

const FEELS_OF_4_4 = ["swing", "twoFeel", "bossa", "samba", "ballad", "afro", "funk"];
export const isStyle = (style: unknown): style is FigureStyle =>
  typeof style === "string" && (FEELS_OF_4_4.includes(style) || (style !== "4/4" && Object.hasOwn(METERS, style)));

/** Eighths in one bar of a style. */
export const eighthsOf = (style: FigureStyle) => (FEELS_OF_4_4.includes(style) ? 8 : meterOf(style).beats * 2);

/** Plain figures for a metre without written ones: the pulse, the pulse with a push, one chord. */
function plain(sig: string): Figure[] {
  const m = meterOf(sig);
  const eighths = m.beats * 2;
  const downbeats = [0, 1].flatMap((bar) => groupStarts(m).map((at, i) => [bar * eighths + at * 2, m.groups[i] * 2] as Stab));
  const push: Stab[] = [...downbeats.slice(0, -1), [2 * eighths - 1, 2]];
  return list(sig, [
    ["On the pulse", downbeats, 2],
    ["Pulse with a push", push, 1],
    ["One chord per bar", [[0, eighths], [eighths, eighths]], 1],
  ]);
}

export interface Figure {
  id: string;
  name: string;
  style: FigureStyle;
  stabs: Stab[];
  /** How often it is chosen, relative to the others. */
  weight: number;
}

const list = (style: FigureStyle, entries: [string, Stab[], number][]): Figure[] =>
  entries.map(([name, stabs, weight]) => ({ id: `${style}: ${name}`, name, style, stabs, weight }));

export const FIGURES: Figure[] = [
  // Swing, in the spare style of Wynton Kelly and Red Garland.
  ...list("swing", [
    ["Charleston twice", [[0, 1], [3, 1], [8, 1], [11, 1]], 2.5],
    ["And of 2 held, and of 3", [[3, 1], [7, 3], [13, 1]], 2.5],
    ["Quiet bar, then push", [[11, 1], [15, 2]], 1.5],
    ["And of 4, both bars", [[7, 2], [15, 2]], 2],
    ["Reverse Charleston", [[1, 1], [4, 1], [9, 1], [12, 1]], 1],
    ["And of 2, and of 3, beat 3", [[3, 1], [5, 1], [12, 2]], 1.5],
    ["Sparse offbeats", [[5, 1], [13, 2]], 2],
    ["Call and short answer", [[0, 1], [3, 1], [6, 1], [9, 1], [15, 2]], 1],
    ["Long chord, late answer", [[0, 6], [11, 1]], 1.2],
    ["Beat 2, and of 3", [[2, 1], [5, 1], [10, 1], [13, 1]], 1.2],
    ["And of 1 pushes", [[1, 3], [9, 1], [12, 2]], 1],
    ["Three against four", [[0, 1], [3, 1], [6, 1], [9, 1], [12, 1]], 0.8],
    ["Beat 4 to beat 2", [[6, 2], [10, 1], [15, 2]], 1],
    ["Quiet bar, busy bar", [[5, 1], [9, 1], [11, 1], [15, 2]], 1],
    ["Busy bar, held bar", [[1, 1], [3, 1], [6, 1], [9, 6]], 1],
    ["Beats 1 and 4", [[0, 2], [6, 1], [14, 1]], 0.8],
    ["Single push", [[7, 4]], 0.8],
    ["And of 4, and of 2", [[7, 2], [11, 2]], 1.2],
    ["One chord per two bars", [[0, 8]], 0.8],
    ["Late single chord", [[11, 4]], 0.6],
    ["Running offbeats", [[1, 1], [3, 1], [6, 1], [9, 1], [11, 1], [14, 1]], 1],
    ["Busy conversation", [[0, 1], [3, 1], [5, 1], [8, 1], [11, 1], [13, 1]], 1],
    ["Full", [[0, 1], [2, 1], [5, 1], [7, 1], [10, 1], [13, 1], [15, 2]], 0.9],
    ["Full, on and off the beat", [[1, 1], [4, 1], [7, 1], [9, 1], [12, 1], [15, 2]], 0.9],
  ]),
  ...list("twoFeel", [
    ["Held downbeats", [[0, 6], [8, 6]], 3],
    ["Held, then push", [[0, 6], [15, 2]], 2],
    ["Charleston, held", [[0, 3], [3, 4], [8, 6]], 1.5],
    ["One chord per two bars", [[0, 8]], 1.5],
    ["Held, and of 2", [[0, 6], [11, 4]], 1.5],
    ["Beats 1 and 3", [[0, 4], [4, 4], [8, 4], [12, 4]], 1.5],
  ]),
  // Jazz waltz: six eighths per bar, beats on 0, 2 and 4.
  ...list("3/4", [
    ["Waltz Charleston", [[0, 1], [3, 3], [6, 1], [9, 3]], 3],
    ["Downbeats, held", [[0, 6], [6, 6]], 1.5],
    ["And of 2 in bar 2", [[0, 3], [9, 3]], 2],
    ["Dotted quarters", [[0, 3], [3, 3], [6, 3], [9, 3]], 1.5],
    ["Beats 2 and 3", [[2, 1], [4, 1], [8, 1], [10, 1]], 0.8],
    ["Push into bar 2", [[0, 2], [5, 3], [9, 2]], 1.2],
  ]),
  // Five, felt as three plus two.
  ...list("5/4", [
    ["Three plus two, held", [[0, 6], [6, 4], [10, 6], [16, 4]], 2],
    ["Vamp", [[0, 1], [3, 3], [6, 2], [8, 2], [10, 1], [13, 3], [16, 2], [18, 2]], 3],
    ["Charleston, then beat 4", [[0, 1], [3, 1], [6, 3], [10, 1], [13, 1], [16, 3]], 2],
    ["Downbeats", [[0, 4], [10, 4]], 1],
  ]),
  ...list("bossa", [
    ["Clave-like", [[0, 2], [3, 2], [6, 2], [10, 2], [13, 2]], 3],
    ["Gilberto batida", [[0, 2], [3, 1], [6, 1], [9, 2], [12, 2], [14, 1]], 2.6],
    ["Jobim anticipated tie", [[0, 2], [3, 3], [7, 2], [11, 2], [14, 2]], 2.2],
    ["Reversed", [[2, 2], [4, 2], [8, 2], [11, 2], [14, 2]], 1.5],
    ["Syncopated push", [[0, 2], [3, 3], [7, 2], [11, 2], [14, 1]], 2],
    ["Sparse", [[0, 4], [5, 2], [10, 4]], 1.5],
    ["Partido-like", [[1, 2], [3, 1], [6, 2], [9, 2], [12, 2], [14, 1]], 1],
  ]),
  ...list("samba", [
    ["Partido alto", [[0, 1], [3, 1], [6, 1], [10, 1], [12, 2]], 3],
    ["Telecoteco", [[0, 1], [3, 2], [7, 1], [10, 1], [13, 2]], 2.5],
    ["Cavaco partido", [[0, 1], [3, 1], [5, 1], [7, 1], [10, 1], [13, 1], [15, 1]], 2.2],
    ["Driving syncopation", [[1, 1], [3, 1], [5, 1], [8, 1], [11, 1], [14, 1]], 2],
    ["Batucada push", [[0, 2], [5, 1], [7, 2], [11, 1], [14, 2]], 1.5],
    ["Light samba", [[0, 2], [6, 2], [11, 2]], 1.2],
  ]),
  ...list("ballad", [
    ["Held whole bars", [[0, 8], [8, 8]], 3],
    ["Half-bar breath", [[0, 6], [8, 6]], 2.5],
    ["Evans sigh", [[0, 5], [7, 3], [11, 4]], 2.1],
    ["Gentle swell", [[0, 4], [4, 4], [8, 6], [15, 2]], 1.8],
    ["Late harmonic answer", [[2, 5], [10, 5]], 1.6],
    ["Delayed second bar", [[0, 7], [10, 6]], 1.4],
  ]),
  ...list("afro", [
    ["Montuno 3-2", [[0, 2], [3, 2], [6, 2], [10, 2], [12, 2], [15, 2]], 3],
    ["Guajeo offbeat chain", [[1, 1], [3, 1], [5, 1], [7, 1], [9, 1], [11, 1], [14, 2]], 2.4],
    ["Anticipated clave", [[1, 2], [3, 2], [6, 2], [9, 2], [11, 2], [14, 2]], 2.2],
    ["Tumbao lock", [[3, 2], [6, 2], [11, 2], [14, 2]], 2],
    ["Open cascara", [[0, 3], [6, 2], [10, 3], [14, 2]], 1.5],
  ]),
  ...list("funk", [
    ["Jimmy Nolen scratch", [[2, 1], [5, 1], [10, 1], [11, 1], [14, 1]], 2.6],
    ["Vulf 1612 pocket", [[0, 1], [3, 1], [8, 1], [11, 1], [14, 1]], 2.4],
    ["Louis Cole sparse stab", [[3, 1], [11, 2]], 2.8],
    ["KNOWER offbeat pocket", [[1, 1], [7, 1], [11, 1]], 2.6],
    ["F It Up pad & stab", [[0, 3], [7, 1], [13, 1]], 2.4],
    ["Thinking sparse push", [[2, 1], [9, 1], [15, 1]], 2.4],
    ["James Brown stabs", [[2, 1], [7, 2], [11, 1], [13, 2]], 2.2],
    ["Cory Wong double-chuck", [[2, 1], [5, 1], [9, 1], [12, 1], [15, 1]], 2.0],
    ["Back Pocket clav", [[0, 1], [3, 1], [7, 1], [11, 1], [14, 1]], 1.8],
    ["The Payback sparse", [[3, 1], [10, 1], [13, 1]], 2.0],
    ["Cold Sweat bridge", [[3, 1], [7, 1], [10, 1], [13, 1]], 1.6],
  ]),
];

export interface RhythmSettings {
  /** Learnt pseudo-counts of the swing cell model (cells.ts), by situation and cell. */
  cells?: CellCounts;
  /** Factor on a figure's weight by id: 0 switches it off; missing means 1. */
  weights: Record<string, number>;
  /** Figures made in the page. */
  own: Figure[];
  /** Small changes in repetitions: a stroke left out, a push added at the end of a phrase. */
  vary: boolean;
  /** Factor on how long chords are held, 0.5 to 1.5. */
  length: number;
}

export const defaultRhythm = (): RhythmSettings => ({ weights: {}, own: [], vary: true, length: 1 });

/** Reads stored settings; what does not make sense keeps the default. */
export function readRhythm(data: unknown): RhythmSettings {
  const out = defaultRhythm();
  const d = (data ?? {}) as Partial<RhythmSettings>;
  for (const [id, w] of Object.entries(d.weights ?? {})) if (typeof w === "number" && w >= 0 && w <= 4) out.weights[id] = w;
  out.own = (Array.isArray(d.own) ? d.own : []).filter(
    (f) =>
      typeof f?.id === "string" &&
      typeof f.name === "string" &&
      isStyle(f.style) &&
      Array.isArray(f.stabs) &&
      f.stabs.length > 0 &&
      f.stabs.every(([p, l]) => Number.isInteger(p) && p >= 0 && p < eighthsOf(f.style) * 2 && Number.isInteger(l) && l >= 1 && l <= 16),
  );
  if (typeof d.vary === "boolean") out.vary = d.vary;
  if (typeof d.length === "number" && d.length >= 0.5 && d.length <= 1.5) out.length = d.length;
  return out;
}

/** The figures of a style that are switched on, with their weights; all of them if none is on. */
export function library(settings: RhythmSettings, style: FigureStyle): Figure[] {
  let all = [...FIGURES, ...settings.own].filter((f) => f.style === style);
  if (!FIGURES.some((f) => f.style === style)) all = [...plain(style), ...all];
  const on = all
    .map((f) => ({ ...f, weight: f.weight * (settings.weights[f.id] ?? 1) }))
    .filter((f) => f.weight > 0);
  return on.length > 0 ? on : all;
}

/** Every figure of a style, switched on or not. */
export function figuresOfStyle(settings: RhythmSettings, style: FigureStyle): Figure[] {
  const all = [...FIGURES, ...settings.own].filter((f) => f.style === style);
  return FIGURES.some((f) => f.style === style) ? all : [...plain(style), ...all];
}
