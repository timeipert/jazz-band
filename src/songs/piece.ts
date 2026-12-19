// A piece made by the person playing: chord chart, hits, feels and style curves.
// It is stored in the browser and can be passed on as a link. Pure functions,
// no browser storage here, so the input checks can be tested.

import { parseChord } from "../engine/chords";
import { DEFAULT_EXPRESSION, PARAMETERS } from "../engine/curves";
import type { Curves } from "../engine/curves";
import { barSymbols } from "../ui/symbols";
import { MAX_CHORDS, meterOf } from "../engine/meter";
import { barTicks } from "../engine/score";
import type { BarEntry, Bars, Edits, Melody } from "../engine/score";
import type { Feel, Hit } from "../engine/types";

export interface Piece {
  title: string;
  /** Bars separated by "|" or line breaks, one to four chords per bar ("/" holds the chord before); "3/4" before a bar changes the time. */
  chart: string;
  ending: string;
  hits: Hit[];
  /** One entry per chorus. */
  feels: Feel[];
  /** One value per bar and chorus; absent: the shape chosen in the page. */
  curves?: Curves;
  melody?: Melody;
  edits?: Edits;
  /** For finding it in the repertoire. */
  composer?: string;
  style?: string;
  key?: string;
  tags?: string[];
  tempo?: number;
}

const MAX_BARS = 256;
const MAX_CHORUSES = 24;
const FEELS: Feel[] = ["swing", "halftime", "bossa", "samba", "ballad", "afro", "funk", "blues"];

const TIME = /^\d+\/\d+$/;

/** The words of each bar of a chart text. */
const words = (text: string) =>
  text
    .split(/[|\n]/)
    .map((bar) => bar.trim())
    .filter((bar) => bar !== "")
    .map((bar) => bar.split(/\s+/));

/** The time signature of each bar: a time written before a bar holds until the next one. */
export function parseMeters(text: string): string[] {
  let sig = "4/4";
  return words(text).map((bar) => {
    for (const word of bar.filter((w) => TIME.test(w))) sig = meterOf(word).sig;
    return sig;
  });
}

/** The words of a bar outside and inside braces: "Dm7 G7 {Em7 A7}" has alternative chords after the main ones. */
function splitBar(bar: string[]): { main: string[]; alt: string[] } {
  const main: string[] = [];
  const alt: string[] = [];
  let inside = false;
  for (const word of bar) {
    if (word.startsWith("{")) inside = true;
    const text = word.replace(/^\{|\}$/g, "");
    if (text) (inside ? alt : main).push(text);
    if (word.endsWith("}")) inside = false;
  }
  return { main, alt };
}

/** Turns chart text into bars of chord symbols; "/" holds the chord before. Throws an Error that names the bar at fault. */
export function parseChart(text: string): string[][] {
  const bars = words(text).map((bar) => splitBar(bar.filter((w) => !TIME.test(w))).main);
  if (bars.length === 0) throw new Error("The chart has no bars.");
  if (bars.length > MAX_BARS) throw new Error(`The chart is longer than ${MAX_BARS} bars.`);
  parseMeters(text);
  bars.forEach((symbols, i) => {
    if (symbols.length === 0) throw new Error(`Bar ${i + 1} has no chord.`);
    if (symbols.length > MAX_CHORDS) throw new Error(`Bar ${i + 1}: at most four chords per bar.`);
    symbols.forEach((symbol, k) => {
      if (symbol === "/") {
        if (k === 0) throw new Error(`Bar ${i + 1} starts with "/", which holds a chord written before it in the bar.`);
        symbols[k] = symbols[k - 1];
        return;
      }
      try {
        parseChord(symbol);
      } catch {
        throw new Error(`Bar ${i + 1}: unknown chord "${symbol}".`);
      }
    });
  });
  return bars;
}

/** The alternative chords of each bar, as long as the main chords of the bar; undefined where there are none. */
export function parseAlts(text: string): (string[] | undefined)[] {
  const main = parseChart(text);
  return words(text).map((bar, i) => {
    const { alt } = splitBar(bar.filter((w) => !TIME.test(w)));
    if (alt.length === 0) return undefined;
    // A run of slashes holds the chord before the run, so each one looks at the already resolved chord.
    const held: string[] = [];
    alt.forEach((symbol, k) => held.push(symbol === "/" && k > 0 ? held[k - 1] : symbol));
    if (held.length > MAX_CHORDS) throw new Error(`Bar ${i + 1}: at most four alternative chords per bar.`);
    for (const symbol of held) {
      try {
        parseChord(symbol);
      } catch {
        throw new Error(`Bar ${i + 1}: unknown chord "${symbol}".`);
      }
    }
    // Where the alternatives are fewer than the main chords, the rest stays as it is.
    return Array.from({ length: Math.max(held.length, main[i].length) }, (_, k) => held[k] ?? main[i][k]);
  });
}

/** Each bar as chart text, with the time written where it changes and the alternatives in braces. */
export function chartBars(form: string[][], meters: (string | undefined)[] = [], alts: (string[] | undefined)[] = []): string[] {
  return form.map((symbols, i) => {
    const sig = meters[i] ?? "4/4";
    const changed = sig !== (i ? (meters[i - 1] ?? "4/4") : "4/4");
    const alt = alts[i] ? [`{${barSymbols(alts[i]!, (s) => s).join(" ")}}`] : [];
    return [...(changed ? [sig] : []), ...barSymbols(symbols, (s) => s), ...alt].join(" ");
  });
}

/** Checks data from storage or a link and keeps only what the engine can use. */
export function checkPiece(data: unknown): Piece {
  const d = (data ?? {}) as Record<string, unknown>;
  if (typeof d.chart !== "string") throw new Error("Not a piece.");
  const bars = parseChart(d.chart);
  parseAlts(d.chart);
  const meters = parseMeters(d.chart).map(meterOf);
  const ending = typeof d.ending === "string" && d.ending.trim() ? d.ending.trim() : bars[0][0];
  parseChord(ending);
  const feels = (Array.isArray(d.feels) ? d.feels : [])
    .filter((f): f is Feel => FEELS.includes(f as Feel))
    .slice(0, MAX_CHORUSES);
  if (feels.length === 0) feels.push("swing", "swing", "swing");
  const hits = (Array.isArray(d.hits) ? d.hits : [])
    .map((h) => h as Hit)
    .filter((h) => Number.isInteger(h?.bar) && h.bar >= 1 && h.bar <= bars.length && h.beat >= 0 && h.beat < meters[h.bar - 1].beats && (h.beat * 2) % 1 === 0)
    .flatMap(({ bar, beat, strength, choruses }) => {
      const hit: Hit = { bar, beat, ...(strength === 1 || strength === 3 ? { strength } : {}) };
      if (!Array.isArray(choruses)) return [hit];
      const known = choruses.filter((c) => Number.isInteger(c) && c >= 1 && c <= feels.length);
      return known.length > 0 ? [{ ...hit, choruses: known }] : [];
    });
  const title = (typeof d.title === "string" ? d.title.trim().slice(0, 80) : "") || "Untitled";

  const rawCurves = d.curves as Partial<Curves> | undefined;
  const length = feels.length * bars.length;
  const validCurve = (values: unknown): values is number[] =>
    Array.isArray(values) && values.length === length && values.every((v) => typeof v === "number" && v >= 0 && v <= 1);
  // Accept pieces saved before newer Style parameters were added by filling missing keys with defaults.
  const hasCore = !!rawCurves && (["register", "density", "color", "intensity", "kicks", "ornaments", "sustain"] as const).every((k) => validCurve(rawCurves[k]));
  const curves = hasCore
    ? (Object.fromEntries(
        PARAMETERS.map(({ key }) => [key, validCurve(rawCurves[key]) ? rawCurves[key] : Array<number>(length).fill(DEFAULT_EXPRESSION[key])]),
      ) as Curves)
    : undefined;
  const raw = d.melody as Melody | undefined;
  const size = (bar: number) => barTicks(meters[Math.min(meters.length, Math.max(1, bar)) - 1].sig);
  const melodyBars = checkBars(raw?.bars, (key) => Number(key) >= 0 && Number(key) <= bars.length, (key) => size(Number(key)));
  const choruses = (Array.isArray(raw?.choruses) ? raw.choruses : []).filter((c) => Number.isInteger(c) && c >= 1 && c <= MAX_CHORUSES);
  const melody = Object.keys(melodyBars).length > 0 ? { bars: melodyBars, choruses } : undefined;
  const written = d.edits as Edits | undefined;
  const barName = (key: string) => key === "end" || /^\d{1,2}:\d{1,3}$/.test(key);
  const editSize = (key: string) => size(key === "end" ? meters.length : Number(key.split(":")[1]));
  const edits = { piano: checkBars(written?.piano, barName, editSize), bass: checkBars(written?.bass, barName, editSize) };
  const edited = Object.keys(edits.piano).length + Object.keys(edits.bass).length > 0;
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : undefined);
  const tags = (Array.isArray(d.tags) ? d.tags : []).flatMap((t) => text(t) ?? []).slice(0, 20);
  const about = Object.fromEntries(
    (["composer", "style", "key"] as const).flatMap((name) => (text(d[name]) ? [[name, text(d[name])!]] : [])),
  );
  const tempo = typeof d.tempo === "number" && d.tempo >= 40 && d.tempo <= 400 ? d.tempo : undefined;
  return {
    ...about,
    ...(tags.length ? { tags } : {}),
    ...(tempo ? { tempo } : {}),
    title,
    chart: d.chart,
    ending,
    hits,
    feels,
    ...(curves ? { curves } : {}),
    ...(melody ? { melody } : {}),
    ...(edited ? { edits } : {}),
  };
}

/** Keeps written bars whose notes are usable. An empty bar is a corrected bar of rests. */
function checkBars(data: unknown, wanted: (key: string) => boolean, size: (key: string) => number): Bars {
  const out: Bars = {};
  for (const [key, entries] of Object.entries((data ?? {}) as Record<string, unknown>)) {
    if (!wanted(key) || !Array.isArray(entries)) continue;
    out[key] = (entries as BarEntry[])
      .filter(
        (e) =>
          Number.isInteger(e?.tick) && Number.isInteger(e.ticks) && e.tick >= 0 && e.ticks > 0 && e.tick + e.ticks <= size(key) &&
          Array.isArray(e.midis) && e.midis.length > 0 && e.midis.length <= 10 && e.midis.every((m) => Number.isInteger(m) && m >= 24 && m <= 108),
      )
      .slice(0, size(key))
      .map(({ tick, ticks, midis, tie }) => ({ tick, ticks, midis, ...(tie ? { tie: true } : {}) }));
  }
  return out;
}

/** The piece as text for the part of a link after "#". */
export function encodePiece(piece: Piece): string {
  const curves =
    piece.curves &&
    Object.fromEntries(Object.entries(piece.curves).map(([key, values]) => [key, values.map((v) => Math.round(v * 100) / 100)]));
  const bytes = new TextEncoder().encode(JSON.stringify({ ...piece, curves }));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function decodePiece(text: string): Piece {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const json = new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  return checkPiece(JSON.parse(json));
}
