// Reads chord charts in the irealb:// format of the app iReal Pro, as shared in
// its forum or exported from it. The format is not officially documented; the
// descrambling follows the open parsers pianosnake/ireal-reader and
// drs251/pyRealParser (both MIT). Charts are simplified to what this app plays:
// 4/4, at most two chords per bar, no slash basses.

import { parseChord } from "../engine/chords";
import type { Feel } from "../engine/types";

export interface Chart {
  title: string;
  composer: string;
  style: string;
  key: string;
  /** Bars of one or two chord symbols, repeats written out. */
  form: string[][];
  feel: Feel;
  tempo?: number;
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
const MAX_BARS = 128;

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
    for (const part of decoded.split("===")) {
      const fields = part.split("=");
      const at = fields.findIndex((f) => f.startsWith(PREFIX));
      if (at < 0) {
        // The part after the last song names the playlist.
        if (part.trim() && fields.length === 1) result.playlist = part.trim();
        continue;
      }
      const [title = "", composer = ""] = fields;
      const [style = "", key = ""] = fields.slice(2, at).filter((f) => f !== "" && !/^-?\d+$/.test(f));
      const name = title.trim() || "Untitled";
      try {
        const { form, notes } = readChart(unscramble(fields[at].slice(PREFIX.length)));
        const tempo = fields.slice(at + 1).map(Number).find((n) => n >= 40 && n <= 400);
        const feel: Feel = /bossa|latin|samba/i.test(`${style} ${fields[at + 1] ?? ""}`) ? "bossa" : /ballad/i.test(style) ? "halftime" : "swing";
        result.charts.push({ title: name, composer: composer.trim(), style: style.trim(), key: key.trim(), form, feel, ...(tempo ? { tempo } : {}), notes });
      } catch (err) {
        result.skipped.push({ title: name, reason: err instanceof Error ? err.message : String(err) });
      }
    }
  }
  return result;
}

// --- the chart --------------------------------------------------------------

/** The chord symbol of this app for an iReal chord such as "Bb-7b5/E". */
export function toSymbol(raw: string): { symbol: string; simplified: boolean } {
  const match = /^([A-G][#b]?)([^/]*)(\/[A-G][#b]?)?$/.exec(raw);
  if (!match) throw new Error(`unknown chord "${raw}"`);
  const [, root, quality, bass] = match;
  const exact: Record<string, string> = {
    "": "6", "6": "6", "69": "69", "^": "maj7", "^7": "maj7", "^9": "maj9",
    "-": "m", "-7": "m7", "-9": "m9", "-11": "m11", h: "m7b5", h7: "m7b5", "-7b5": "m7b5", o: "dim7", o7: "dim7",
    "7": "7", "9": "9", "13": "13", "7b9": "7b9", "7#9": "7#9", "7#11": "7#11", "7b13": "7b13", "7alt": "7alt",
  };
  let suffix = exact[quality];
  const simplified = suffix === undefined || !!bass;
  if (suffix === undefined) {
    if (quality.startsWith("-")) suffix = "m7";
    else if (quality.startsWith("h")) suffix = "m7b5";
    else if (quality.startsWith("o")) suffix = "dim7";
    else if (quality.startsWith("^")) suffix = "maj7";
    else if (/^(add|2|5)/.test(quality)) suffix = "6";
    else suffix = "7";
  }
  return { symbol: root + suffix, simplified };
}

interface Measure {
  /** Chords with the cell of the bar in which they stand. */
  chords: { cell: number; symbol: string }[];
  cells: number;
  repeatStart?: boolean;
  repeatEnd?: boolean;
  /** 1 for a first ending, 2 for a second, … */
  ending?: number;
  segno?: boolean;
  /** Number of coda signs seen up to and including this bar. */
  coda?: boolean;
  fine?: boolean;
}

const TOKEN = /XyQ|Kcl|LZ|<[^>]*>|\([^)]*\)|\*\w|T\d\d|N\d|r\|XyQ|[A-GW][+\-^\dhob#suadlt]*(?:\/[A-G][#b]?)?|[\s\S]/g;

export function readChart(text: string): { form: string[][]; notes: string[] } {
  const notes = new Set<string>();
  const measures: Measure[] = [];
  let measure: Measure = { chords: [], cells: 0 };
  let jump = "";
  let previous = "";
  /** The second bar of a two-bar repeat, waiting for its turn. */
  let pending: Measure["chords"] | undefined;

  const close = () => {
    if (measure.chords.length === 0 && pending) {
      measure.chords = pending;
      pending = undefined;
    }
    if (measure.chords.length === 0) return;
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
      if (token !== "T44") throw new Error(`${token[1]}/${token[2]} time is not supported`);
    } else if (token === "S") measure.segno = true;
    else if (token === "Q") measure.coda = true;
    else if (token.startsWith("<")) {
      if (/D\.[CS]\./i.test(token)) jump = token.slice(1, -1);
      else if (/fine/i.test(token)) (measure.chords.length ? measure : (measures[measures.length - 1] ?? measure)).fine = true;
    } else if (token.startsWith("(")) notes.add("Alternative chords were left out.");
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
      if (simplified) notes.add("Some chords were simplified (sus, augmented, slash basses …).");
      chord(symbol);
    }
    // Everything else (sizes, spacers, fermatas, section letters, commas) does not change the harmony.
  }
  close();
  if (measures.length === 0) throw new Error("the chart has no chords");

  const bars = unfold(measures, jump, notes).map((m) => twoChords(m, notes));
  if (bars.length > MAX_BARS) throw new Error(`longer than ${MAX_BARS} bars`);
  for (const symbol of bars.flat()) parseChord(symbol);
  return { form: bars, notes: [...notes] };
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

  // Two coda signs: what follows the second one is only played at the very end.
  const codas = out.flatMap((m, i) => (m.coda ? [i] : []));
  const last = measures.map((m, i) => (m.coda ? i : -1)).filter((i) => i >= 0);
  if (last.length > 1) {
    notes.add("The coda was left out; the chorus repeats the form.");
    const coda = measures[last[last.length - 1]];
    const cut = out.indexOf(coda, codas[0] + 1);
    if (cut > 0) return out.slice(0, cut);
  }
  if (/al\s+fine/i.test(jump)) {
    const from = /D\.S\./i.test(jump) ? Math.max(0, out.findIndex((m) => m.segno)) : 0;
    const to = out.findIndex((m) => m.fine);
    if (to >= from) return [...out, ...out.slice(from, to + 1)];
  }
  if (jump && !/al\s+(fine|coda)/i.test(jump)) notes.add(`“${jump}” was not followed.`);
  return out;
}

/** A bar of this app holds the chords of beats 1 and 3. */
function twoChords(measure: Measure, notes: Set<string>): string[] {
  const chords = measure.chords;
  const first = chords[0];
  if (chords.length === 1) return [first.symbol];
  const half = Math.max(measure.cells, 4) / 2;
  const second = chords.slice(1).reduce((best, c) => (Math.abs(c.cell - half) < Math.abs(best.cell - half) ? c : best));
  if (chords.length > 2) notes.add("Bars with more than two chords keep two.");
  return second.symbol === first.symbol ? [first.symbol] : [first.symbol, second.symbol];
}
