// Music notation, engraved with VexFlow (MIT). The library and its fonts are
// loaded when the first staff is drawn, so the page starts without them.

import { parseChord } from "../engine/chords";
import { prettyChord } from "./symbols";
import { spell } from "../engine/spelling";
import { TICKS } from "../engine/score";
import type { Figure, Part } from "../engine/score";
import type { SpelledNote } from "../engine/spelling";

const ACCIDENTAL: Record<number, string> = { [-2]: "bb", [-1]: "b", 1: "#", 2: "##" };

/** "hand" looks like the lead sheets jazz players know; "print" like engraved music. */
export type ScoreLook = "hand" | "print";

async function load() {
  const [library, petaluma, script, bravura, text] = await Promise.all([
    import("vexflow/core"),
    // The package exports only whole bundles of fonts; these four are taken from their files.
    // @ts-expect-error no type declarations
    import("../../node_modules/vexflow/build/esm/src/fonts/petaluma.js"),
    // @ts-expect-error no type declarations
    import("../../node_modules/vexflow/build/esm/src/fonts/petalumascript.js"),
    // @ts-expect-error no type declarations
    import("../../node_modules/vexflow/build/esm/src/fonts/bravura.js"),
    // @ts-expect-error no type declarations
    import("../../node_modules/vexflow/build/esm/src/fonts/academico.js"),
  ]);
  const { Font } = library;
  await Promise.all([
    Font.load("Petaluma", petaluma.Petaluma, { display: "block" }),
    Font.load("Petaluma Script", script.PetalumaScript, { display: "swap" }),
    Font.load("Bravura", bravura.Bravura, { display: "block" }),
    Font.load("Academico", text.Academico, { display: "swap" }),
  ]);
  return library;
}

let library: ReturnType<typeof load> | undefined;
export async function vexflow(look: ScoreLook = "print") {
  library ??= load();
  const loaded = await library;
  await document.fonts.ready;
  if (look === "hand") loaded.VexFlow.setFonts("Petaluma", "Petaluma Script");
  else loaded.VexFlow.setFonts("Bravura", "Academico");
  return loaded;
}

const textFont = (look: ScoreLook) => (look === "hand" ? "'Petaluma Script', cursive" : "Academico, serif");

const key = (note: SpelledNote) => `${note.letter.toLowerCase()}${ACCIDENTAL[note.alter] ?? ""}/${note.octave}`;

/** A chord as whole notes on two staves, split at middle C. Fills in once the library has loaded. */
export function chordStaff(notes: number[], symbol: string): HTMLElement {
  const box = document.createElement("div");
  box.className = "staff";
  box.setAttribute("role", "img");
  const spelled = notes.map((midi) => ({ midi, ...spell(midi, parseChord(symbol)) }));
  box.setAttribute("aria-label", `${symbol}: ${spelled.map((n) => `${n.letter}${ACCIDENTAL[n.alter] ?? ""}${n.octave}`).join(" ")}`);

  void vexflow().then(({ Accidental, Formatter, Renderer, Stave, StaveConnector, StaveNote, Voice }) => {
    const width = 130;
    const renderer = new Renderer(box as HTMLDivElement, Renderer.Backends.SVG);
    renderer.resize(width, 170);
    const context = renderer.getContext();
    // Ink follows the theme of the page.
    context.setFillStyle("currentColor");
    context.setStrokeStyle("currentColor");

    const staves = (["treble", "bass"] as const).map((clef, i) => {
      const stave = new Stave(14, i * 62, width - 16).addClef(clef);
      stave.setContext(context).draw();
      return { clef, stave };
    });
    for (const type of ["brace", "singleLeft", "singleRight"] as const) {
      new StaveConnector(staves[0].stave, staves[1].stave).setType(type).setContext(context).draw();
    }
    for (const { clef, stave } of staves) {
      const here = spelled.filter((n) => (clef === "treble" ? n.midi >= 60 : n.midi < 60));
      if (here.length === 0) continue;
      const chord = new StaveNote({ clef, keys: here.map(key), duration: "w" });
      here.forEach((n, i) => {
        if (n.alter !== 0) chord.addModifier(new Accidental(ACCIDENTAL[n.alter]), i);
      });
      const voice = new Voice({ numBeats: 4, beatValue: 4 }).addTickables([chord]);
      new Formatter().joinVoices([voice]).format([voice], 60);
      voice.draw(context, stave);
    }
  });
  return box;
}

// --- a line of bars ---------------------------------------------------------

export type Clef = "treble" | "bass";

/** The staves of each part. The double bass is written an octave higher than it sounds, as usual. */
export const STAVES: Record<Part, Clef[]> = { melody: ["treble"], piano: ["treble", "bass"], bass: ["bass"] };
export const WRITTEN_SHIFT: Record<Part, number> = { melody: 0, piano: 0, bass: 12 };

export interface BarToDraw {
  /** Number shown above the bar. */
  label: string;
  chords: string[];
  parts: Partial<Record<Part, Figure[]>>;
  /** A double bar line closes a section; the final one the piece. */
  end?: "double" | "final";
}

export interface DrawnBar {
  /** Left and right edge of the space for notes. */
  x0: number;
  x1: number;
  /** Horizontal position of every note and rest, per part and staff. */
  notes: { part: Part; clef: Clef; tick: number; x: number }[];
}

export interface DrawnLine {
  height: number;
  /** y of the top line of each stave. */
  staves: { part: Part; clef: Clef; top: number; y: number; height: number }[];
  bars: DrawnBar[];
}

const STAVE_GAP = 72;
/** Room above the first stave for chord symbols and notes above it. */
const HEADROOM = 16;
const LABEL_WIDTH = 4;

/** Engraves some bars side by side into `box`, which must be empty. */
export async function engraveLine(
  box: HTMLDivElement,
  bars: BarToDraw[],
  parts: Part[],
  width: number,
  barsPerLine: number,
  look: ScoreLook,
  timeSignature: boolean,
): Promise<DrawnLine> {
  const { Accidental, Barline, Beam, Dot, Formatter, Fraction, Renderer, Stave, StaveConnector, StaveNote, StaveTie, Tuplet, Voice } =
    await vexflow(look);
  const rows = parts.flatMap((part) => STAVES[part].map((clef) => ({ part, clef })));
  const height = rows.length * STAVE_GAP + 44 + HEADROOM;
  const renderer = new Renderer(box, Renderer.Backends.SVG);
  renderer.resize(width, height);
  const context = renderer.getContext();
  context.setFillStyle("currentColor");
  context.setStrokeStyle("currentColor");

  const clefWidth = timeSignature ? 58 : 34;
  const barWidth = (width - LABEL_WIDTH - clefWidth - 1) / barsPerLine;
  const out: DrawnLine = { height, staves: [], bars: [] };
  /** The last note of each staff, if it is tied into what follows. */
  const open = new Map<string, InstanceType<typeof StaveNote>>();

  bars.forEach((bar, i) => {
    const x = LABEL_WIDTH + (i === 0 ? 0 : clefWidth + i * barWidth);
    const w = barWidth + (i === 0 ? clefWidth : 0);
    const staves = rows.map(({ clef }, row) => {
      const stave = new Stave(x, HEADROOM + row * STAVE_GAP, w);
      if (i === 0) stave.addClef(clef);
      if (i === 0 && timeSignature) stave.addTimeSignature("4/4");
      if (bar.end) stave.setEndBarType(bar.end === "final" ? Barline.type.END : Barline.type.DOUBLE);
      return stave.setContext(context);
    });
    const start = Math.max(...staves.map((s) => s.getNoteStartX()));
    staves.forEach((stave) => {
      stave.setNoteStartX(start);
      stave.draw();
    });
    if (rows.length > 1) {
      for (const type of i === 0 ? (["singleLeft", "singleRight"] as const) : (["singleRight"] as const)) {
        new StaveConnector(staves[0], staves[rows.length - 1]).setType(type).setContext(context).draw();
      }
    }

    const drawn: DrawnBar = { x0: start, x1: x + w, notes: [] };
    const voices = rows.map(({ part, clef }) => {
      const middle = clef === "treble" ? "b/4" : "d/3";
      const figures = bar.parts[part]!;
      const groups = new Map<number, InstanceType<typeof StaveNote>[]>();
      const ties: boolean[] = [];
      const notes = figures.map((figure) => {
        const chord = parseChord(bar.chords[figure.tick >= 2 * TICKS && bar.chords.length > 1 ? 1 : 0] ?? "C");
        const midis = figure.midis
          .map((m) => m + WRITTEN_SHIFT[part])
          .filter((m) => part !== "piano" || (clef === "treble" ? m >= 60 : m < 60));
        const spelled = midis.map((m) => spell(m, chord));
        const rest = spelled.length === 0;
        const note = new StaveNote({
          clef,
          keys: rest ? [figure.value === "w" ? (clef === "treble" ? "d/5" : "f/3") : middle] : spelled.map(key),
          duration: `${figure.value}${rest ? "r" : ""}`,
          dots: figure.dots,
          autoStem: true,
        });
        if (figure.dots) Dot.buildAndAttach([note], { all: true });
        ties.push(!rest && figure.tie);
        if (figure.triplet) {
          const beat = Math.floor(figure.tick / TICKS);
          groups.set(beat, [...(groups.get(beat) ?? []), note]);
        }
        return note;
      });
      const tuplets = [...groups.values()].map((group) => new Tuplet(group, { numNotes: 3, notesOccupied: 2 }));
      const voice = new Voice({ numBeats: 4, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(notes);
      Accidental.applyAccidentals([voice], "C");
      const beams = Beam.generateBeams(notes, { groups: [new Fraction(2, 8)], maintainStemDirections: false });
      return { voice, notes, figures, tuplets, beams, ties };
    });

    const formatter = new Formatter();
    for (const { voice } of voices) formatter.joinVoices([voice]);
    formatter.format(voices.map((v) => v.voice), Math.max(20, x + w - start - 12));

    voices.forEach(({ voice, notes, figures, tuplets, beams, ties }, row) => {
      voice.draw(context, staves[row]);
      beams.forEach((beam) => beam.setContext(context).draw());
      tuplets.forEach((tuplet) => tuplet.setContext(context).draw());
      const id = `${rows[row].part}-${rows[row].clef}`;
      notes.forEach((note, n) => {
        const before = n === 0 ? open.get(id) : ties[n - 1] ? notes[n - 1] : undefined;
        if (before && !note.isRest()) {
          const count = Math.min(before.getKeys().length, note.getKeys().length);
          const indexes = Array.from({ length: count }, (_, k) => k);
          new StaveTie({ firstNote: before, lastNote: note, firstIndexes: indexes, lastIndexes: indexes }).setContext(context).draw();
        }
        drawn.notes.push({ ...rows[row], tick: figures[n].tick, x: note.getAbsoluteX() });
      });
      if (ties[ties.length - 1]) open.set(id, notes[notes.length - 1]);
      else open.delete(id);
    });

    if (i === 0) {
      out.staves = rows.map((row, r) => ({ ...row, top: staves[r].getYForLine(0), y: HEADROOM + r * STAVE_GAP + 20, height: STAVE_GAP }));
    }
    const top = staves[0].getYForLine(0);
    context.save();
    context.setFont(textFont(look), 9);
    context.fillText(bar.label, x + 2, top - 42);
    context.setFont(textFont(look), look === "hand" ? 17 : 15);
    bar.chords.forEach((symbol, c) => context.fillText(prettyChord(symbol), start + (c * (x + w - start)) / 2, top - 25));
    context.restore();
    out.bars.push(drawn);
  });

  return out;
}
