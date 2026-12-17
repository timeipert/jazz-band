// Reads MusicXML, the common exchange format of notation programs: melody and
// chord symbols of the first part. Plain (.musicxml, .xml) and zipped (.mxl).
// Repeats and endings are not unfolded.

import { parseChord } from "../engine/chords";
import { placeChords } from "./place";
import { meterOf } from "../engine/meter";
import { normalize, TICKS } from "../engine/score";
import type { BarEntry, Bars } from "../engine/score";

export interface Imported {
  title: string;
  /** Chord symbols per bar, or null if the file has none. */
  chart: string[][] | null;
  /** Time signature of each bar without the pickup. */
  meters: string[];
  bars: Bars;
  /** Number of bars without the pickup. */
  length: number;
  warnings: string[];
}

const MAX_BYTES = 10_000_000;
const MAX_BARS = 128;

// --- XML --------------------------------------------------------------------

export interface XmlNode {
  tag: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (all, name: string) => {
    if (name[0] !== "#") return ENTITIES[name] ?? all;
    const code = name[1] === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/** A small XML reader: elements, attributes and text; no namespaces or document types. */
export function parseXml(source: string): XmlNode {
  const root: XmlNode = { tag: "", attributes: {}, children: [], text: "" };
  const stack = [root];
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<\/[^>]*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const [token, cdata, tag, attributes, closed, text] of source.matchAll(tokens)) {
    const top = stack[stack.length - 1];
    if (cdata !== undefined) top.text += cdata;
    else if (text !== undefined) top.text += decode(text);
    else if (token.startsWith("</")) {
      if (stack.length > 1) stack.pop();
    } else if (tag !== undefined) {
      const node: XmlNode = { tag, attributes: {}, children: [], text: "" };
      for (const [, name, a, b] of attributes.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attributes[name] = decode(a ?? b);
      top.children.push(node);
      if (!closed) stack.push(node);
    }
  }
  return root;
}

const child = (node: XmlNode | undefined, tag: string) => node?.children.find((c) => c.tag === tag);
const value = (node: XmlNode | undefined, ...path: string[]) => path.reduce(child, node)?.text.trim() ?? "";
const number = (node: XmlNode | undefined, ...path: string[]) => Number(value(node, ...path)) || 0;

// --- zipped files -----------------------------------------------------------

/** The files of a zip archive that are asked for, as text. */
async function unzip(data: Uint8Array): Promise<(name: string) => Promise<string | undefined>> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = data.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("The file is not a readable .mxl archive.");
  const files = new Map<string, { method: number; size: number; offset: number }>();
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLength));
    files.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async (name) => {
    const file = files.get(name);
    if (!file) return undefined;
    const start = file.offset + 30 + view.getUint16(file.offset + 26, true) + view.getUint16(file.offset + 28, true);
    const bytes = data.slice(start, start + file.size);
    if (file.method === 0) return new TextDecoder().decode(bytes);
    // Unpack in pieces and stop early: a small archive can unpack to a huge file.
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks: BlobPart[] = [];
    for (let total = 0; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_BYTES) throw new Error("The unpacked file is too large.");
      chunks.push(value);
    }
    return new Blob(chunks).text();
  };
}

/** Reads a .musicxml, .xml or .mxl file. */
export async function readScoreFile(data: Uint8Array): Promise<Imported> {
  if (data.length > MAX_BYTES) throw new Error("The file is too large.");
  if (data[0] !== 0x50 || data[1] !== 0x4b) return readMusicXml(new TextDecoder(data[0] === 0xff || data[0] === 0xfe ? "utf-16" : "utf-8").decode(data));
  const read = await unzip(data);
  const container = await read("META-INF/container.xml");
  const path = container && child(child(child(parseXml(container), "container"), "rootfiles"), "rootfile")?.attributes["full-path"];
  const xml = path ? await read(path) : undefined;
  if (!xml) throw new Error("The archive names no score.");
  return readMusicXml(xml);
}

// --- MusicXML ---------------------------------------------------------------

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

/** The chord suffix the app knows for a MusicXML chord kind, and whether that is a simplification. */
function suffix(kind: string): [string, boolean] {
  const exact: Record<string, string> = {
    major: "6",
    "major-sixth": "6",
    "major-seventh": "maj7",
    "major-ninth": "maj9",
    "minor-seventh": "m7",
    "minor-ninth": "m9",
    "minor-11th": "m11",
    minor: "m",
    dominant: "7",
    "dominant-ninth": "9",
    "dominant-13th": "13",
    "half-diminished": "m7b5",
    "diminished-seventh": "dim7",
    "suspended-fourth": "7sus",
    augmented: "7#5",
    "augmented-seventh": "7#5",
    "minor-sixth": "m6",
    "major-minor": "m^7",
  };
  if (kind in exact) return [exact[kind], false];
  if (kind.startsWith("minor")) return ["m7", true];
  if (kind.startsWith("diminished")) return ["dim7", true];
  if (kind.startsWith("major")) return ["maj7", true];
  return ["7", true];
}

export function readMusicXml(source: string): Imported {
  const score = child(parseXml(source), "score-partwise");
  if (!score) throw new Error("This is not a MusicXML score (score-partwise).");
  const part = child(score, "part");
  if (!part) throw new Error("The score has no part.");
  const title = value(score, "work", "work-title") || value(score, "movement-title") || "Imported piece";

  const warnings = new Set<string>();
  const bars: Bars = {};
  const harmonies: { bar: number; tick: number; symbol: string }[] = [];
  let divisions = 1;
  let transpose = 0;
  let voice = "";
  let bar = 0;
  let meter = meterOf("4/4");
  const meters: string[] = [];

  const measures = part.children.filter((c) => c.tag === "measure");
  for (const [index, measure] of measures.entries()) {
    // Lengths in this loop are in ticks, not yet on the grid.
    let at = 0;
    let longest = 0;
    let previous = 0;
    const notes: BarEntry[] = [];
    const chords: { tick: number; symbol: string }[] = [];

    for (const element of measure.children) {
      if (element.tag === "attributes") {
        divisions = number(element, "divisions") || divisions;
        const time = child(element, "time");
        if (time) meter = meterOf(`${value(time, "beats")}/${value(time, "beat-type")}`);
        const moved = child(element, "transpose");
        if (moved) transpose = number(moved, "chromatic") + 12 * number(moved, "octave-change");
      } else if (element.tag === "barline") {
        if (child(element, "repeat") || child(element, "ending")) warnings.add("Repeats and endings are not unfolded.");
      } else if (element.tag === "backup" || element.tag === "forward") {
        at += (number(element, "duration") / divisions) * TICKS * (element.tag === "backup" ? -1 : 1);
      } else if (element.tag === "harmony") {
        const root = child(element, "root");
        if (!root) continue;
        const pitch = STEPS[value(root, "root-step")] + number(root, "root-alter") + transpose;
        const [ending, simplified] = suffix(value(element, "kind"));
        if (simplified) warnings.add("Some chord kinds were simplified.");
        // Added or altered degrees, for example a flat ninth on a dominant chord.
        const degrees = element.children
          .filter((c) => c.tag === "degree" && value(c, "degree-type") !== "subtract")
          .map((c) => (["b", "", "#"][number(c, "degree-alter") + 1] ?? "") + number(c, "degree-value"))
          .join("");
        let full = ending;
        if (degrees) {
          try {
            parseChord(`C${ending}${degrees}`);
            full = ending + degrees;
          } catch {
            warnings.add("Some added or altered chord degrees were left out.");
          }
        }
        const low = child(element, "bass");
        const bass = low ? `/${NAMES[(STEPS[value(low, "bass-step")] + number(low, "bass-alter") + transpose + 120) % 12]}` : "";
        const offset = (number(element, "offset") / divisions) * TICKS;
        chords.push({ tick: at + offset, symbol: NAMES[(pitch + 120) % 12] + full + bass });
      } else if (element.tag === "note") {
        if (child(element, "grace") || child(element, "cue")) continue;
        const length = (number(element, "duration") / divisions) * TICKS;
        const together = child(element, "chord") !== undefined;
        const start = together ? previous : at;
        if (!together) {
          previous = at;
          at += length;
          longest = Math.max(longest, at);
        }
        const pitch = child(element, "pitch");
        if (!pitch) continue;
        const name = value(element, "voice") || "1";
        voice ||= name;
        if (name !== voice) {
          warnings.add("Only the first voice was read.");
          continue;
        }
        const midi = 12 * (number(pitch, "octave") + 1) + STEPS[value(pitch, "step")] + number(pitch, "alter") + transpose;
        if (!Number.isInteger(midi) || midi < 24 || midi > 108) continue;
        const tie = element.children.some((c) => c.tag === "tie" && c.attributes.type === "start");
        const same = notes.find((n) => n.tick === start);
        // The melody has one voice: of a chord, the top note counts.
        if (same) {
          same.midis = [Math.max(midi, ...same.midis)];
          warnings.add("Of chords in the melody only the top note was kept.");
        } else notes.push({ tick: start, ticks: length, midis: [midi], ...(tie ? { tie } : {}) });
      }
    }

    longest = Math.max(longest, at);
    const size = meter.beats * TICKS;
    const pickup = index === 0 && (measure.attributes.implicit === "yes" || measure.attributes.number === "0") && longest < size - 1;
    if (!pickup) {
      bar++;
      meters.push(meter.sig);
    }
    if (bar > MAX_BARS) throw new Error(`The score is longer than ${MAX_BARS} bars.`);
    // A pickup is shifted to the end of its own bar.
    const shift = pickup ? size - longest : 0;
    const written = normalize(notes.map((n) => ({ ...n, tick: n.tick + shift })), new Map(), size);
    if (written.length > 0) bars[pickup ? 0 : bar] = written;
    if (!pickup) for (const c of chords) harmonies.push({ bar, ...c });
  }
  if (bar === 0) throw new Error("The score has no bars.");

  let chart: string[][] | null = null;
  if (harmonies.length > 0) {
    let running = harmonies[0].symbol;
    chart = Array.from({ length: bar }, (_, i) => {
      const here = harmonies.filter((h) => h.bar === i + 1);
      const written = here.map((h) => ({ beat: h.tick / TICKS, symbol: h.symbol }));
      // A bar that begins without a symbol keeps the chord before.
      if (!written.some((c) => c.beat < 0.5)) written.unshift({ beat: 0, symbol: running });
      running = here[here.length - 1]?.symbol ?? running;
      return placeChords(written, meterOf(meters[i]), warnings);
    });
    for (const symbol of chart.flat()) parseChord(symbol);
  }
  return { title: title.slice(0, 80), chart, meters, bars, length: bar, warnings: [...warnings] };
}
