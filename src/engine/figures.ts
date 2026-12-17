// The pianist's rhythm vocabulary: two-bar figures, and what the page can
// change about them. Positions are eighths of two bars: 0–7 is the first bar,
// 8–15 the second; 0 is beat 1, 1 the "and" of 1.

/** [position in eighths, length in eighths]. Length 1 is a short stab. */
export type Stab = [number, number];

export type FigureStyle = "swing" | "twoFeel" | "bossa";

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
  ...list("bossa", [
    ["Clave-like", [[0, 2], [3, 2], [6, 2], [10, 2], [13, 2]], 3],
    ["Reversed", [[2, 2], [4, 2], [8, 2], [11, 2], [14, 2]], 1.5],
    ["Syncopated push", [[0, 2], [3, 3], [7, 2], [11, 2], [14, 1]], 2],
    ["Sparse", [[0, 4], [5, 2], [10, 4]], 1.5],
    ["Partido-like", [[1, 2], [3, 1], [6, 2], [9, 2], [12, 2], [14, 1]], 1],
  ]),
];

export interface RhythmSettings {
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
      (f.style === "swing" || f.style === "twoFeel" || f.style === "bossa") &&
      Array.isArray(f.stabs) &&
      f.stabs.length > 0 &&
      f.stabs.every(([p, l]) => Number.isInteger(p) && p >= 0 && p < 16 && Number.isInteger(l) && l >= 1 && l <= 16),
  );
  if (typeof d.vary === "boolean") out.vary = d.vary;
  if (typeof d.length === "number" && d.length >= 0.5 && d.length <= 1.5) out.length = d.length;
  return out;
}

/** The figures of a style that are switched on, with their weights; all of them if none is on. */
export function library(settings: RhythmSettings, style: FigureStyle): Figure[] {
  const all = [...FIGURES, ...settings.own].filter((f) => f.style === style);
  const on = all
    .map((f) => ({ ...f, weight: f.weight * (settings.weights[f.id] ?? 1) }))
    .filter((f) => f.weight > 0);
  return on.length > 0 ? on : all;
}
