// A piece made by the person playing: chord chart, hits, feels and style curves.
// It is stored in the browser and can be passed on as a link. Pure functions,
// no browser storage here, so the input checks can be tested.

import { parseChord } from "../engine/chords";
import { PARAMETERS } from "../engine/curves";
import type { Curves } from "../engine/curves";
import { BAR_TICKS } from "../engine/score";
import type { BarEntry, Bars, Edits, Melody } from "../engine/score";
import type { Feel, Hit } from "../engine/types";

export interface Piece {
  title: string;
  /** Bars separated by "|" or line breaks, one or two chords per bar. */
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

const MAX_BARS = 128;
const MAX_CHORUSES = 12;
const FEELS: Feel[] = ["swing", "halftime", "bossa"];

/** Turns chart text into bars. Throws an Error that names the bar at fault. */
export function parseChart(text: string): string[][] {
  const bars = text
    .split(/[|\n]/)
    .map((bar) => bar.trim())
    .filter((bar) => bar !== "")
    .map((bar) => bar.split(/\s+/));
  if (bars.length === 0) throw new Error("The chart has no bars.");
  if (bars.length > MAX_BARS) throw new Error(`The chart is longer than ${MAX_BARS} bars.`);
  bars.forEach((symbols, i) => {
    if (symbols.length > 2) throw new Error(`Bar ${i + 1}: at most two chords per bar.`);
    for (const symbol of symbols) {
      try {
        parseChord(symbol);
      } catch {
        throw new Error(`Bar ${i + 1}: unknown chord "${symbol}".`);
      }
    }
  });
  return bars;
}

/** Checks data from storage or a link and keeps only what the engine can use. */
export function checkPiece(data: unknown): Piece {
  const d = (data ?? {}) as Record<string, unknown>;
  if (typeof d.chart !== "string") throw new Error("Not a piece.");
  const bars = parseChart(d.chart);
  const ending = typeof d.ending === "string" && d.ending.trim() ? d.ending.trim() : bars[0][0];
  parseChord(ending);
  const feels = (Array.isArray(d.feels) ? d.feels : [])
    .filter((f): f is Feel => FEELS.includes(f as Feel))
    .slice(0, MAX_CHORUSES);
  if (feels.length === 0) feels.push("swing", "swing", "swing");
  const hits = (Array.isArray(d.hits) ? d.hits : [])
    .map((h) => h as Hit)
    .filter((h) => Number.isInteger(h?.bar) && h.bar >= 1 && h.bar <= bars.length && h.beat >= 0 && h.beat < 4 && (h.beat * 2) % 1 === 0)
    .flatMap(({ bar, beat, strength, choruses }) => {
      const hit: Hit = { bar, beat, ...(strength === 1 || strength === 3 ? { strength } : {}) };
      if (!Array.isArray(choruses)) return [hit];
      const known = choruses.filter((c) => Number.isInteger(c) && c >= 1 && c <= feels.length);
      return known.length > 0 ? [{ ...hit, choruses: known }] : [];
    });
  const title = (typeof d.title === "string" ? d.title.trim().slice(0, 80) : "") || "Untitled";

  const curves = d.curves as Curves | undefined;
  const length = feels.length * bars.length;
  const usable =
    !!curves &&
    PARAMETERS.every(({ key }) => {
      const values = curves[key];
      return Array.isArray(values) && values.length === length && values.every((v) => typeof v === "number" && v >= 0 && v <= 1);
    });
  const raw = d.melody as Melody | undefined;
  const melodyBars = checkBars(raw?.bars, (key) => Number(key) >= 0 && Number(key) <= bars.length);
  const choruses = (Array.isArray(raw?.choruses) ? raw.choruses : []).filter((c) => Number.isInteger(c) && c >= 1 && c <= MAX_CHORUSES);
  const melody = Object.keys(melodyBars).length > 0 ? { bars: melodyBars, choruses } : undefined;
  const written = d.edits as Edits | undefined;
  const barName = (key: string) => key === "end" || /^\d{1,2}:\d{1,3}$/.test(key);
  const edits = { piano: checkBars(written?.piano, barName), bass: checkBars(written?.bass, barName) };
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
    ...(usable ? { curves } : {}),
    ...(melody ? { melody } : {}),
    ...(edited ? { edits } : {}),
  };
}

/** Keeps written bars whose notes are usable. An empty bar is a corrected bar of rests. */
function checkBars(data: unknown, wanted: (key: string) => boolean): Bars {
  const out: Bars = {};
  for (const [key, entries] of Object.entries((data ?? {}) as Record<string, unknown>)) {
    if (!wanted(key) || !Array.isArray(entries)) continue;
    out[key] = (entries as BarEntry[])
      .filter(
        (e) =>
          Number.isInteger(e?.tick) && Number.isInteger(e.ticks) && e.tick >= 0 && e.ticks > 0 && e.tick + e.ticks <= BAR_TICKS &&
          Array.isArray(e.midis) && e.midis.length > 0 && e.midis.length <= 10 && e.midis.every((m) => Number.isInteger(m) && m >= 24 && m <= 108),
      )
      .slice(0, BAR_TICKS)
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
