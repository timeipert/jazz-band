// Music notation, engraved with VexFlow (MIT). The library and its fonts are
// loaded when the first staff is drawn, so the page starts without them.

import { parseChord } from "../engine/chords";
import { chordTabSummary, fretAssignment } from "../engine/guitar";
import { chordBeats } from "../engine/meter";
import { transposeSymbol } from "../engine/transpose";
import { barSymbols, prettyChord } from "./symbols";
import { spell } from "../engine/spelling";
import { figures, normalize, TICKS } from "../engine/score";
import { splitBarChords } from "../engine/transitionPatterns";
import { assignMonophonicTab, INSTRUMENT_MODES, isBassTab, isTabInstrument } from "../engine/transcriptions";
import type { InstrumentTabMode, SoloNote, SoloPhrase, TabAssignment } from "../engine/transcriptions";
import type { Figure, Part } from "../engine/score";
import type { Meter } from "../engine/meter";
import type { SpelledNote } from "../engine/spelling";

const ACCIDENTAL: Record<number, string> = { [-2]: "bb", [-1]: "b", 1: "#", 2: "##" };

/** "hand" looks like the lead sheets jazz players know; "print" like engraved music. */
export type ScoreLook = "hand" | "print";

let corePromise: Promise<typeof import("vexflow/core")> | undefined;
const fontPromises: Partial<Record<ScoreLook, Promise<void>>> = {};

function loadCore() {
  corePromise ??= import("vexflow/core");
  return corePromise;
}

async function ensureFonts(library: typeof import("vexflow/core"), look: ScoreLook) {
  if (!fontPromises[look]) {
    fontPromises[look] = (async () => {
      const { Font } = library;
      if (look === "hand") {
        const [petaluma, script] = await Promise.all([
          // @ts-expect-error no type declarations
          import("../../node_modules/vexflow/build/esm/src/fonts/petaluma.js"),
          // @ts-expect-error no type declarations
          import("../../node_modules/vexflow/build/esm/src/fonts/petalumascript.js"),
        ]);
        await Promise.all([
          Font.load("Petaluma", petaluma.Petaluma, { display: "block" }),
          Font.load("Petaluma Script", script.PetalumaScript, { display: "swap" }),
        ]);
      } else {
        const [bravura, text] = await Promise.all([
          // @ts-expect-error no type declarations
          import("../../node_modules/vexflow/build/esm/src/fonts/bravura.js"),
          // @ts-expect-error no type declarations
          import("../../node_modules/vexflow/build/esm/src/fonts/academico.js"),
        ]);
        await Promise.all([
          Font.load("Bravura", bravura.Bravura, { display: "block" }),
          Font.load("Academico", text.Academico, { display: "swap" }),
        ]);
      }
    })();
  }
  await fontPromises[look];
}

export async function vexflow(look: ScoreLook = "print") {
  const loaded = await loadCore();
  await ensureFonts(loaded, look);
  await document.fonts.ready;
  if (look === "hand") loaded.VexFlow.setFonts("Petaluma", "Petaluma Script");
  else loaded.VexFlow.setFonts("Bravura", "Academico");
  return loaded;
}

const textFont = (look: ScoreLook) => (look === "hand" ? "'Petaluma Script', cursive" : "Academico, serif");

const key = (note: SpelledNote) => `${note.letter.toLowerCase()}${ACCIDENTAL[note.alter] ?? ""}/${note.octave}`;

/**
 * A chord as whole notes. For piano/keys it renders treble + bass CMN staves;
 * for guitar it renders treble 8vb CMN together with a 6-string TAB stave.
 */
export function chordStaff(notes: number[], symbol: string, guitar = false): HTMLElement {
  const box = document.createElement("div");
  box.className = guitar ? "staff staff-tab" : "staff";
  box.setAttribute("role", "img");
  const pos = guitar ? fretAssignment(notes) : null;
  const cmnMidis = guitar ? notes.map((m) => m + 12) : notes;
  const spelled = cmnMidis.map((midi) => ({ midi, ...spell(midi, parseChord(symbol)) }));
  const tabDesc = pos ? ` · tab ${chordTabSummary(pos)}` : "";
  box.setAttribute("aria-label", `${symbol}: ${spelled.map((n) => `${n.letter}${ACCIDENTAL[n.alter] ?? ""}${n.octave}`).join(" ")}${tabDesc}`);

  void vexflow().then(({ Accidental, Formatter, Renderer, Stave, StaveConnector, StaveNote, TabNote, TabStave, Voice }) => {
    const width = guitar ? 150 : 130;
    const height = guitar ? 205 : 170;
    const renderer = new Renderer(box as HTMLDivElement, Renderer.Backends.SVG);
    renderer.resize(width, height);
    const context = renderer.getContext();
    // Ink follows the theme of the page; tab clearRect gaps use the page background.
    context.setFillStyle("currentColor");
    context.setStrokeStyle("currentColor");
    context.setBackgroundFillStyle("var(--bg)");

    if (guitar) {
      const treble = new Stave(14, 4, width - 18).addClef("treble", undefined, "8vb");
      const tab = new TabStave(14, 88, width - 18).addTabGlyph();
      treble.setContext(context).draw();
      tab.setContext(context).draw();
      for (const type of ["singleLeft", "singleRight"] as const) {
        new StaveConnector(treble, tab).setType(type).setContext(context).draw();
      }
      if (spelled.length > 0) {
        const chord = new StaveNote({ clef: "treble", keys: spelled.map(key), duration: "w" });
        spelled.forEach((n, i) => {
          if (n.alter !== 0) chord.addModifier(new Accidental(ACCIDENTAL[n.alter]), i);
        });
        const cmnVoice = new Voice({ numBeats: 4, beatValue: 4 }).addTickables([chord]);
        new Formatter().joinVoices([cmnVoice]).format([cmnVoice], 64);
        cmnVoice.draw(context, treble);
      }
      if (pos && pos.length > 0) {
        const tabNote = new TabNote({
          positions: pos.map((p) => ({ str: p.str, fret: p.fret })),
          duration: "w",
        });
        const tabVoice = new Voice({ numBeats: 4, beatValue: 4 }).addTickables([tabNote]);
        new Formatter().joinVoices([tabVoice]).format([tabVoice], 64);
        tabVoice.draw(context, tab);
      }
      return;
    }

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
  meter: Meter;
  /** Write the time signature: at the start and where it changes. */
  showMeter: boolean;
}

export interface DrawnBar {
  /** Left and right edge of the space for notes. */
  x0: number;
  x1: number;
  /** Length of the bar in ticks. */
  size: number;
  /** Horizontal position of every note and rest, per part and staff. */
  notes: { part: Part; clef: Clef; tick: number; x: number }[];
}

export interface DrawnLine {
  height: number;
  /** y of the top line of each stave. */
  staves: { part: Part; clef: Clef; top: number; y: number; height: number }[];
  bars: DrawnBar[];
}

/** Sharps (positive) or flats of each key signature. */
const FIFTHS: Record<string, number> = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, "F#": 6, "C#": 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7,
  Am: 0, Em: 1, Bm: 2, "F#m": 3, "C#m": 4, "G#m": 5, "D#m": 6, "A#m": 7, Dm: -1, Gm: -2, Cm: -3, Fm: -4, Bbm: -5, Ebm: -6, Abm: -7,
};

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
  /** Half steps the written music lies above the sounding one, for transposing instruments. */
  reading = 0,
  /** Key signature of the written music, for example "Bb" or "Gm". */
  signature?: string,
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

  const accidentals = signature ? Math.abs(FIFTHS[signature] ?? 0) : 0;
  const clefWidth = (bars[0]?.showMeter ? 58 : 34) + accidentals * 10;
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
      if (i === 0 && accidentals) stave.addKeySignature(signature!);
      if (bar.showMeter) stave.addTimeSignature(bar.meter.sig);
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

    const drawn: DrawnBar = { x0: start, x1: x + w, size: bar.meter.beats * TICKS, notes: [] };
    const voices = rows.map(({ part, clef }) => {
      const middle = clef === "treble" ? "b/4" : "d/3";
      const figures = bar.parts[part]!;
      const groups = new Map<number, InstanceType<typeof StaveNote>[]>();
      const ties: boolean[] = [];
      const notes = figures.map((figure) => {
        const at = chordBeats(bar.meter, bar.chords.length).filter((beat) => figure.tick >= beat * TICKS).length - 1;
        const chord = parseChord(transposeSymbol(bar.chords[Math.max(0, at)] ?? "C", reading));
        const midis = figure.midis
          // An E♭ instrument reads a sixth up; a third down keeps the notes on the staff.
          .map((m) => m + WRITTEN_SHIFT[part] + (reading > 6 ? reading - 12 : reading))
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
      const voice = new Voice({ numBeats: bar.meter.beats, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(notes);
      Accidental.applyAccidentals([voice], signature ?? "C");
      const beams = Beam.generateBeams(notes, { groups: [new Fraction(bar.meter.compound ? 3 : 2, 8)], maintainStemDirections: false });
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
    // Three and four chords are written smaller, so they do not run into each other.
    context.setFont(textFont(look), (look === "hand" ? 17 : 15) - (bar.chords.length > 2 ? 4 : 0));
    const beats = chordBeats(bar.meter, bar.chords.length);
    barSymbols(bar.chords, (s) => prettyChord(transposeSymbol(s, reading))).forEach((symbol, c) =>
      context.fillText(symbol, start + (beats[c] * (x + w - start)) / bar.meter.beats, top - 25),
    );
    context.restore();
    out.bars.push(drawn);
  });

  return out;
}

/**
 * Renders a monophonic solo phrase (from a demo etude, transition pattern, or WJD export) using VexFlow,
 * with exact rests, dots, ties, multi-chord bar headers, and 4/5/6-string TAB staves.
 */
export function phraseStaff(phrase: SoloPhrase, mode: InstrumentTabMode): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "phrase-staff-wrap";
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", `${phrase.title} (${mode})`);

  const isTab = isTabInstrument(mode);
  const bassMode = isBassTab(mode);
  const tabLines = mode === "bass" ? 4 : mode === "bass5" ? 5 : 6;
  const tabAssignments: TabAssignment[] | null = isTab ? assignMonophonicTab(phrase.notes, mode) : null;
  const modeDef = INSTRUMENT_MODES.find((m) => m.id === mode);
  const transpose = modeDef?.transpose ?? 0;

  const byBar = new Map<number, { note: SoloNote; tab?: TabAssignment }[]>();
  for (let b = phrase.barStart; b <= phrase.barEnd; b++) byBar.set(b, []);
  phrase.notes.forEach((note, idx) => {
    const list = byBar.get(note.bar);
    if (list) list.push({ note, tab: tabAssignments?.[idx] });
  });

  const sortedPitches = phrase.notes.map((n) => n.midi + transpose).sort((a, b) => a - b);
  const median = sortedPitches.length ? sortedPitches[Math.floor(sortedPitches.length / 2)] : 60;
  const clef = bassMode || ((mode === "keys" || mode === "concert") && median < 55) ? "bass" : "treble";

  void vexflow("print").then(
    ({ Accidental, Beam, Dot, Formatter, Fraction, GhostNote, Renderer, Stave, StaveConnector, StaveNote, StaveTie, TabNote, TabStave, Voice }) => {
      wrap.replaceChildren();
      const bars = [...byBar.entries()].sort((a, b) => a[0] - b[0]);

      bars.forEach(([barNum, entries], i) => {
        const box = document.createElement("div");
        box.className = "phrase-bar-svg";
        box.dataset.bar = String(barNum);

        const rawSyms = splitBarChords(phrase.chords[i] ?? "");
        const displaySyms = rawSyms.map((s) => {
          try {
            return prettyChord(transposeSymbol(s, transpose));
          } catch {
            return prettyChord(s);
          }
        });

        // Build quantized grid entries + rhythmic figures (with exact rests, dots, and syncopation ties)
        const placed = entries
          .map((e) => ({
            ...e,
            tick: Math.max(0, Math.min(47, Math.round(e.note.beat * TICKS))),
            ticks: Math.max(3, Math.round(e.note.dur * TICKS)),
          }))
          .sort((a, b) => a.tick - b.tick);

        const normEntries = normalize(
          placed.map((p) => ({ tick: p.tick, ticks: p.ticks, midis: [p.note.midi] })),
        );
        // Match each normalized entry back to its original SoloNote + TabAssignment
        const slotByTick = new Map<number, { end: number; item: { note: SoloNote; tab?: TabAssignment } }>();
        for (const ne of normEntries) {
          const match =
            placed.find((p) => Math.abs(p.tick - ne.tick) <= 2 && p.note.midi === ne.midis[0]) ??
            placed.find((p) => Math.abs(p.tick - ne.tick) <= 3);
          if (match) slotByTick.set(ne.tick, { end: ne.tick + ne.ticks, item: { note: match.note, tab: match.tab } });
        }
        const barFigures = figures(normEntries);

        const figCount = Math.max(1, barFigures.length);
        const width = Math.max(195, Math.min(350, 86 + figCount * 29));
        const height = isTab ? 168 + tabLines * 9 : 118;

        const renderer = new Renderer(box, Renderer.Backends.SVG);
        renderer.resize(width, height);
        const ctx = renderer.getContext();

        const stave = new Stave(8, 22, width - 16);
        if (i === 0) stave.addClef(clef);
        stave.setContext(ctx).draw();

        const noteStartX = stave.getNoteStartX();
        ctx.save();
        ctx.setFont("Academico, serif", 9);
        ctx.fillText(String(barNum), 10, 14);
        ctx.setFont("Academico, serif", displaySyms.length > 1 ? 12 : 13);
        if (displaySyms.length === 1) {
          ctx.fillText(displaySyms[0], Math.max(24, noteStartX + 2), 16);
        } else if (displaySyms.length >= 2) {
          const usable = width - 16 - noteStartX;
          ctx.fillText(displaySyms[0], Math.max(24, noteStartX + 2), 16);
          ctx.fillText(displaySyms[1], Math.max(68, noteStartX + usable * 0.5), 16);
        }
        ctx.restore();

        const tabStave = isTab ? new TabStave(8, 100, width - 16) : null;
        if (tabStave) {
          tabStave.setNumLines(tabLines);
          if (i === 0) tabStave.addTabGlyph();
          tabStave.setNoteStartX(noteStartX);
          tabStave.setContext(ctx).draw();
          new StaveConnector(stave, tabStave).setType(StaveConnector.type.SINGLE_LEFT).setContext(ctx).draw();
        }

        const chordForTick = (tick: number) => {
          const sym = rawSyms.length >= 2 && tick >= 24 ? rawSyms[1] : rawSyms[0];
          if (sym) {
            try {
              return parseChord(transposeSymbol(sym, transpose));
            } catch {
              // Fall through
            }
          }
          return parseChord("C");
        };

        const lookupAt = (tick: number) => {
          for (const [startTick, val] of slotByTick.entries()) {
            if (tick >= startTick && tick < val.end) {
              return { item: val.item, isFirst: tick === startTick };
            }
          }
          return undefined;
        };

        const cmnNotes = barFigures.map((fig) => {
          if (fig.midis.length === 0) {
            const restKey = fig.value === "w" ? (clef === "bass" ? "f/3" : "d/5") : clef === "bass" ? "d/3" : "b/4";
            const rn = new StaveNote({ clef, keys: [restKey], duration: `${fig.value}r`, dots: fig.dots });
            if (fig.dots) Dot.buildAndAttach([rn], { all: true });
            return rn;
          }
          const found = lookupAt(fig.tick);
          const tab = found?.item.tab;
          const rawMidi = found?.item.note.midi ?? fig.midis[0];
          const midi = mode === "guitar" && tab ? tab.midi + 12 : bassMode && tab ? tab.midi : rawMidi + transpose;
          const spelled = spell(midi, chordForTick(fig.tick));
          const sn = new StaveNote({
            clef,
            keys: [key(spelled)],
            duration: fig.value,
            dots: fig.dots,
            autoStem: true,
          });
          if (fig.dots) Dot.buildAndAttach([sn], { all: true });
          if (spelled.alter) sn.addModifier(new Accidental(ACCIDENTAL[spelled.alter]), 0);
          return sn;
        });

        const voice = new Voice({ numBeats: 4, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(cmnNotes);
        const beams = Beam.generateBeams(cmnNotes, { groups: [new Fraction(1, 4)] });
        const formatter = new Formatter().joinVoices([voice]);

        let tabVoice: InstanceType<typeof Voice> | null = null;
        if (tabStave) {
          const tabNotes = barFigures.map((fig) => {
            const dur = `${fig.value}${fig.dots ? "d" : ""}`;
            if (fig.midis.length === 0) return new GhostNote({ duration: dur });
            const found = lookupAt(fig.tick);
            if (!found || !found.isFirst) return new GhostNote({ duration: dur });
            const t = found.item.tab ?? { str: 1, fret: 0, midi: found.item.note.midi };
            return new TabNote({ positions: [{ str: t.str, fret: t.fret }], duration: dur });
          });
          tabVoice = new Voice({ numBeats: 4, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(tabNotes);
          formatter.joinVoices([tabVoice]);
        }

        const formatW = Math.max(76, width - 16 - noteStartX - 8);
        formatter.format(tabVoice ? [voice, tabVoice] : [voice], formatW);
        voice.draw(ctx, stave);
        beams.forEach((b) => b.setContext(ctx).draw());
        if (tabStave && tabVoice) tabVoice.draw(ctx, tabStave);

        // Draw ties across syncopated beat splits inside the bar
        barFigures.forEach((fig, idx) => {
          if (fig.tie && cmnNotes[idx + 1] && !cmnNotes[idx].isRest() && !cmnNotes[idx + 1].isRest()) {
            new StaveTie({
              firstNote: cmnNotes[idx],
              lastNote: cmnNotes[idx + 1],
              firstIndexes: [0],
              lastIndexes: [0],
            })
              .setContext(ctx)
              .draw();
          }
        });

        wrap.append(box);
      });
    },
  );

  return wrap;
}
