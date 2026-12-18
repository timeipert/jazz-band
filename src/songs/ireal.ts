// Reads chord charts in the irealb:// format of the app iReal Pro, as shared in
// its forum or exported from it. The format is not officially documented; the
// descrambling follows the open parsers pianosnake/ireal-reader and
// drs251/pyRealParser (both MIT). Charts are simplified to what this app plays:
// at most four chords per bar and the chord kinds of chords.ts.

import { parseChord } from "../engine/chords";
import { MAX_CHORDS, meterOf } from "../engine/meter";
import { placeChords } from "./place";
import type { Feel } from "../engine/types";

export interface Chart {
  title: string;
  composer: string;
  style: string;
  key: string;
  /** Bars of one to four chord symbols, repeats written out. */
  form: string[][];
  /** The alternative chords of each bar, where the chart prints them. */
  alts: (string[] | undefined)[];
  /** Time signature of each bar. */
  meters: string[];
  feel: Feel;
  tempo?: number;
  /** Name of the playlist the song came in. */
  playlist?: string;
  /** What was left out or simplified. */
  notes: string[];
}

export interface IrealImport {
  charts: Chart[];
  /** Title and reason of each song that could not be read. */
  skipped: { title: string; reason: string }[];
  playlist?: string;
}

const PREFIX = "1r34LbKcu7";
const MAX_BARS = 256;

// --- the link ---------------------------------------------------------------

/** Undoes the shuffling of a 50-character block; doing it twice restores the input. */
function swapBlock(block: string): string {
  const out = [...block];
  for (let i = 0; i < 24; i++) {
    if (i >= 5 && i < 10) continue;
    out[i] = block[49 - i];
    out[49 - i] = block[i];
  }
  return out.join("");
}

export function unscramble(text: string): string {
  let out = "";
  let rest = text;
  while (rest.length > 50) {
    const block = rest.slice(0, 50);
    rest = rest.slice(50);
    // A block followed by a single character is left as it is.
    out += rest.length < 2 ? block : swapBlock(block);
  }
  return out + rest;
}

/** All songs in a text that contains irealb:// links, for example an exported HTML file. */
export function readIreal(text: string): IrealImport {
  const links = [...text.matchAll(/irealb:\/\/([^"'<>\s]+(?:[ ][^"'<>\n]+)*)/g)].map((m) => m[1]);
  if (links.length === 0) throw new Error("No irealb:// link found.");
  const result: IrealImport = { charts: [], skipped: [] };

  for (const link of links) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(link);
    } catch {
      result.skipped.push({ title: "(a link)", reason: "the link is damaged or cut off" });
      continue;
    }
    const first = result.charts.length;
    let playlist: string | undefined;
    for (const part of decoded.split("===")) {
      const fields = part.split("=");
      const at = fields.findIndex((f) => f.startsWith(PREFIX));
      if (at < 0) {
        // The part after the last song names the playlist.
        if (part.trim() && fields.length === 1) playlist = result.playlist = part.trim();
        continue;
      }
      const [title = "", composer = ""] = fields;
      const [style = "", key = ""] = fields.slice(2, at).filter((f) => f !== "" && !/^-?\d+$/.test(f));
      const name = title.trim() || "Untitled";
      try {
        const { form, meters, alts, notes } = readChart(unscramble(fields[at].slice(PREFIX.length)));
        const tempo = fields.slice(at + 1).map(Number).find((n) => n >= 40 && n <= 400);
        const styleText = `${style} ${fields[at + 1] ?? ""}`;
        const feel: Feel = /samba/i.test(styleText)
          ? "samba"
          : /afro|cuban|mambo|salsa|son|guaguanco|latin/i.test(styleText)
            ? "afro"
            : /bossa/i.test(styleText)
              ? "bossa"
              : /funk|groove|soul|boogaloo|even/i.test(styleText)
                ? "funk"
                : /ballad/i.test(styleText)
                  ? "ballad"
                  : "swing";
        result.charts.push({ title: name, composer: composer.trim(), style: style.trim(), key: key.trim(), form, meters, alts, feel, ...(tempo ? { tempo } : {}), notes });
      } catch (err) {
        result.skipped.push({ title: name, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    if (playlist) for (const chart of result.charts.slice(first)) chart.playlist = playlist;
  }
  return result;
}

// --- the chart --------------------------------------------------------------

/** iReal chord kinds that this app spells without loss. */
const EXACT: Record<string, string> = {
  "": "6", "6": "6", "69": "69", "^": "maj7", "^7": "maj7", "^9": "maj9", "^13": "maj13",
  "^7#11": "maj7#11", "^9#11": "maj9#11", "^7#5": "maj7#5", add9: "add9", "2": "add9", "5": "5",
  "-": "m", "-7": "m7", "-9": "m9", "-11": "m11", "-6": "m6", "-69": "m69", "-b6": "mb6", "-#5": "mb6",
  "-^7": "m^7", "-^9": "m^9", h: "m7b5", h7: "m7b5", "-7b5": "m7b5", o: "dim7", o7: "dim7", "+": "7#5", sus: "7sus",
};
// Dominant and suspended chords are spelled the same way here.
const same = [
  "7", "9", "13", "7b9", "7#9", "7#11", "7b13", "7b5", "7#5", "7alt", "9#11", "9b5", "9#5", "13b9", "13#9", "13#11",
  "7b9#11", "7#9#11", "7b9b5", "7#9b5", "7b9b13", "7b9#5", "7#9#5", "7sus", "9sus", "13sus", "7b9sus",
];
for (const name of same) EXACT[name] = name;
/** The chord symbol of this app for an iReal chord such as "Bb-7b5/E". */
export function toSymbol(raw: string): { symbol: string; simplified: boolean } {
  const match = /^([A-G][#b]?)([^/]*)(\/[A-G][#b]?)?$/.exec(raw);
  if (!match) throw new Error(`unknown chord "${raw}"`);
  const [, root, quality, bass = ""] = match;
  let suffix = Object.hasOwn(EXACT, quality) ? EXACT[quality] : undefined;
  const simplified = suffix === undefined;
  if (suffix === undefined) {
    if (quality.startsWith("-^")) suffix = "m^7";
    else if (quality.startsWith("-6")) suffix = "m6";
    else if (/^-(b6|#5)/.test(quality)) suffix = "m";
    else if (quality.startsWith("-")) suffix = "m7";
    else if (quality.startsWith("h")) suffix = "m7b5";
    else if (quality.startsWith("o")) suffix = "dim7";
    else if (quality.startsWith("^")) suffix = "maj7";
    else if (quality.includes("sus")) suffix = "7sus";
    else if (quality.startsWith("+") || (quality.includes("#5") && !quality.startsWith("add"))) suffix = "7#5";
    else if (/^(add|2|5)/.test(quality)) suffix = "6";
    else suffix = "7";
  }
  return { symbol: root + suffix + bass, simplified };
}

interface Measure {
  /** Chords with the cell of the bar in which they stand. */
  chords: { cell: number; symbol: string }[];
  cells: number;
  sig?: string;
  repeatStart?: boolean;
  repeatEnd?: boolean;
  /** 1 for a first ending, 2 for a second, … */
  ending?: number;
  /** Small chords printed over the bar, in the order written. */
  alts?: string[];
  segno?: boolean;
  /** Number of coda signs seen up to and including this bar. */
  coda?: boolean;
  fine?: boolean;
}

const TOKEN = /XyQ|Kcl|LZ|<[^>]*>|\([^)]*\)|\*\w|T\d\d|N\d|r\|XyQ|[A-GW][+\-^\dhob#suadlt]*(?:\/[A-G][#b]?)?|[\s\S]/g;

export function readChart(text: string): { form: string[][]; meters: string[]; alts: (string[] | undefined)[]; notes: string[] } {
  const notes = new Set<string>();
  const measures: Measure[] = [];
  let measure: Measure = { chords: [], cells: 0 };
  let jump = "";
  let previous = "";
  let sig = "4/4";
  /** The second bar of a two-bar repeat, waiting for its turn. */
  let pending: Measure["chords"] | undefined;

  const close = () => {
    if (measure.chords.length === 0 && pending) {
      measure.chords = pending;
      pending = undefined;
    }
    if (measure.chords.length === 0) return;
    measure.sig ??= sig;
    measures.push(measure);
    measure = { chords: [], cells: 0 };
  };
  const copy = (back: number) => (measures[measures.length - back]?.chords ?? []).map((c) => ({ ...c }));
  const chord = (symbol: string) => {
    previous = symbol;
    measure.chords.push({ cell: measure.cells++, symbol });
  };

  for (const [token] of text.matchAll(TOKEN)) {
    if (token === "XyQ") measure.cells += 3;
    else if (token === " ") measure.cells++;
    else if (token === "Kcl") {
      close();
      measure.chords = copy(1);
      close();
    } else if (token === "x") measure.chords = copy(1);
    else if (token.startsWith("r")) {
      const second = copy(1);
      measure.chords = copy(2);
      // "r|XyQ" holds the bar line between the two bars; a bare "r" does not.
      if (token === "r") pending = second;
      else {
        close();
        measure.chords = second;
      }
    } else if (token === "LZ" || token === "|" || token === "[") close();
    else if (token === "]" || token === "Z") {
      close();
      // A closing sign after the bar was already closed belongs to that bar.
    } else if (token === "{") {
      close();
      measure.repeatStart = true;
    } else if (token === "}") {
      close();
      const last = measures[measures.length - 1];
      if (last) last.repeatEnd = true;
    } else if (/^N\d$/.test(token)) measure.ending = Number(token[1]) || 1;
    else if (/^T\d\d$/.test(token)) {
      // "T12" stands for 12/8.
      sig = meterOf(token === "T12" ? "12/8" : `${token[1]}/${token[2]}`).sig;
    } else if (token === "S") measure.segno = true;
    else if (token === "Q") measure.coda = true;
    else if (token.startsWith("<")) {
      if (/D\.[CS]\./i.test(token)) jump = token.slice(1, -1).replace(/\*\d\d|XyQ/g, "").trim();
      else if (/fine/i.test(token)) (measure.chords.length ? measure : (measures[measures.length - 1] ?? measure)).fine = true;
    } else if (token.startsWith("(")) {
      for (const [raw] of token.matchAll(/[A-G][+\-^\dhob#suadlt]*(?:\/[A-G][#b]?)?/g)) {
        try {
          (measure.alts ??= []).push(toSymbol(raw).symbol);
        } catch {
          // A chord this app cannot read is left out.
        }
      }
    }
    else if (token === "n") {
      notes.add("“No chord” bars keep the chord before.");
      if (previous) chord(previous);
    } else if (token === "p") {
      measure.cells++;
    } else if (/^[A-GW]/.test(token)) {
      if (token.startsWith("W")) {
        if (previous) chord(previous);
        continue;
      }
      const { symbol, simplified } = toSymbol(token);
      if (simplified) notes.add("Some chord kinds were simplified.");
      chord(symbol);
    }
    // Everything else (sizes, spacers, fermatas, section letters, commas) does not change the harmony.
  }
  close();
  if (measures.length === 0) throw new Error("the chart has no chords");

  const unfolded = unfold(measures, jump, notes);
  const bars = unfolded.map((m) => barChords(m, notes));
  if (bars.length > MAX_BARS) throw new Error(`longer than ${MAX_BARS} bars`);
  for (const symbol of bars.flat()) parseChord(symbol);
  return { form: bars, meters: unfolded.map((m) => m.sig!), alts: unfolded.map((m, i) => alternatives(m, bars[i])), notes: [...notes] };
}

/** Writes out repeats, endings and "da capo al fine". */
function unfold(measures: Measure[], jump: string, notes: Set<string>): Measure[] {
  const out: Measure[] = [];
  const taken = new Set<number>();
  let start = 0;
  let pass = 1;
  for (let i = 0; i < measures.length; i++) {
    const m = measures[i];
    if (m.repeatStart && i !== start) {
      start = i;
      pass = 1;
    }
    if (m.ending && m.ending !== pass) {
      const next = measures.findIndex((x, j) => j > i && x.ending === pass);
      if (next >= 0) {
        i = next - 1;
        continue;
      }
    }
    out.push(m);
    if (out.length > MAX_BARS * 2) break;
    if (m.repeatEnd && !taken.has(i)) {
      taken.add(i);
      pass++;
      i = start - 1;
    }
  }

  const from = /D\.S\./i.test(jump) ? Math.max(0, measures.findIndex((m) => m.segno)) : 0;

  // Two coda signs: the first marks where to leave, the second where the coda begins.
  const signs = measures.flatMap((m, i) => (m.coda ? [i] : []));
  if (signs.length > 1) {
    const [leave, coda] = [signs[0], signs[signs.length - 1]];
    const cut = out.indexOf(measures[coda], out.indexOf(measures[leave]) + 1);
    const body = cut > 0 ? out.slice(0, cut) : out;
    // "D.C. al coda" and "D.S. al coda" are part of the form: back, to the first sign, into the coda.
    if (/al\s+coda/i.test(jump)) return [...body, ...measures.slice(from, leave + 1), ...measures.slice(coda)];
    notes.add("The coda was left out; the chorus repeats the form.");
    return body;
  }
  // "al 2nd ending": back once more, this time taking that ending.
  const ending = /al\s+(\d)(?:st|nd|rd|th)?\s*end/i.exec(jump);
  if (ending) {
    const wanted = Number(ending[1]);
    const again: Measure[] = [];
    for (let i = from; i < measures.length; i++) {
      const m = measures[i];
      if (m.ending && m.ending !== wanted) {
        const next = measures.findIndex((x, j) => j > i && x.ending === wanted);
        if (next < 0) break;
        i = next - 1;
        continue;
      }
      again.push(m);
      // The ending runs to its repeat sign or to the end of the chart.
      if (m.repeatEnd && again.some((x) => x.ending === wanted)) break;
    }
    if (again.some((m) => m.ending === wanted)) return [...out, ...again];
  }
  if (/al\s+fine/i.test(jump)) {
    const start = /D\.S\./i.test(jump) ? Math.max(0, out.findIndex((m) => m.segno)) : 0;
    const to = out.findIndex((m) => m.fine);
    if (to >= start) return [...out, ...out.slice(start, to + 1)];
  }
  if (jump && !/al\s+(fine|coda)/i.test(jump)) notes.add(`“${jump}” was not followed.`);
  return out;
}

/** The chords of a bar with the places the chart gives them. */
function barChords(measure: Measure, notes: Set<string>): string[] {
  const meter = meterOf(measure.sig);
  // iReal writes four cells to a bar; a cell is taken as its share of the bar.
  const cells = Math.max(measure.cells, 4);
  return placeChords(
    measure.chords.map((c) => ({ beat: (c.cell * meter.beats) / cells, symbol: c.symbol })),
    meter,
    notes,
  );
}

/** The alternative chords of a bar, spread over it; where they are fewer than the main chords, the rest stays. */
function alternatives(measure: Measure, main: string[]): string[] | undefined {
  const alts = measure.alts?.filter((s, i, list) => s !== list[i - 1]);
  if (!alts?.length) return undefined;
  const meter = meterOf(measure.sig);
  const placed = placeChords(
    alts.slice(0, MAX_CHORDS).map((symbol, i, list) => ({ beat: Math.floor((i * meter.beats) / list.length), symbol })),
    meter,
    new Set(),
  );
  const out = Array.from({ length: Math.max(placed.length, main.length) }, (_, k) => placed[k] ?? main[k]);
  return out.join() === main.join() ? undefined : out;
}
