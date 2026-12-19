// A bass pattern as notation: a small bass-clef staff, optionally with a four-string tablature
// below it. Used by the Bass tab for the list of patterns, the editor and the leaves of the
// variation tree. The staff is engraved with VexFlow like the score (notation.ts).

import { parseChord } from "../engine/chords";
import { resolveDegreeMidi } from "../engine/bassPatterns";
import type { BassStep, CycleNote } from "../engine/bassPatterns";
import { TICKS, figures } from "../engine/score";
import type { BarEntry, Figure } from "../engine/score";
import { spell } from "../engine/spelling";
import { vexflow } from "./notation";

/** A note as the staff needs it: the pattern's own fields, plus where an ornament added it. */
export type StaffStep = BassStep & { origin?: string };

export interface StaffSpec {
  notes: StaffStep[];
  /** Length of the pattern in bars, steps per bar (8 or 16), steps of pickup before bar 1. */
  bars: number;
  perBar: 8 | 16;
  pickup?: number;
  /** The chord of each bar, for the notes that follow the chord. The pickup takes the first one. */
  chords: string[];
  /** Also draw a four-string tablature. */
  tab?: boolean;
  /** Width of one bar in pixels. */
  barWidth?: number;
  /** Write the time signature. */
  meter?: boolean;
}

const ACCIDENTAL: Record<number, string> = { [-2]: "bb", [-1]: "b", 1: "#", 2: "##" };
/** Open strings of a four-string bass, highest first: G, D, A, E (MIDI 43, 38, 33, 28). */
const OPEN_STRINGS = [43, 38, 33, 28];

/** String (1 is the highest) and fret for a sounding pitch: the lowest fret that reaches it. */
export function bassFret(midi: number): { str: number; fret: number } {
  let best = { str: 4, fret: Math.max(0, midi - 28) };
  OPEN_STRINGS.forEach((open, i) => {
    const fret = midi - open;
    if (fret >= 0 && fret <= best.fret) best = { str: i + 1, fret };
  });
  return best;
}

/** A pattern step from a note of a run (cycle notes keep a pickup at the end of the cycle). */
export const stepOfCycleNote = (n: CycleNote, length: number): StaffStep => ({
  step: n.pickup ? n.pos - length : n.pos,
  len: n.len,
  degree: n.degree,
  ...(n.octave ? { octave: n.octave } : {}),
  ...(n.shift ? { shift: n.shift } : {}),
  ...(n.accent ? { accent: true } : {}),
  ...(n.art ? { art: n.art } : {}),
  ...(n.origin ? { origin: n.origin } : {}),
});

interface Piece {
  entry: BarEntry;
  note: StaffStep;
  midi: number;
}

/** What a figure of the staff stands for, by bar and tick. */
interface Placed {
  figure: Figure;
  piece?: Piece;
  /** The figure starts the note, rather than continuing it. */
  first: boolean;
}

/** The pieces of each bar (the pickup bar first, when there is one). */
function layout(spec: StaffSpec) {
  const { perBar, bars } = spec;
  const pickup = spec.pickup ?? 0;
  const stepTicks = (4 * TICKS) / perBar;
  const spans: { start: number; steps: number }[] = [];
  if (pickup > 0) spans.push({ start: -pickup, steps: pickup });
  for (let k = 0; k < bars; k++) spans.push({ start: k * perBar, steps: perBar });
  const chordOf = (span: number) => parseChord(spec.chords[Math.min(Math.max(0, span - (pickup > 0 ? 1 : 0)), spec.chords.length - 1)] ?? "C7");

  const pieces: Piece[][] = spans.map(() => []);
  for (const n of [...spec.notes].sort((a, b) => a.step - b.step)) {
    const from = n.step;
    const to = Math.min(n.step + n.len, n.step < 0 ? 0 : bars * perBar);
    const home = spans.findIndex((s) => from >= s.start && from < s.start + s.steps);
    if (home < 0) continue;
    const chord = chordOf(home);
    const midi =
      n.degree === "x"
        ? resolveDegreeMidi("1", chord, 0, 28, 50, 38)
        : Math.max(28, Math.min(52, resolveDegreeMidi(n.degree, chord, n.octave ?? 0, 28, 50, 38) + (n.shift ?? 0)));
    spans.forEach((span, i) => {
      const a = Math.max(from, span.start);
      const b = Math.min(to, span.start + span.steps);
      if (b <= a) return;
      pieces[i].push({ entry: { tick: (a - span.start) * stepTicks, ticks: (b - a) * stepTicks, midis: [midi], ...(b < to ? { tie: true } : {}) }, note: n, midi });
    });
  }
  return spans.map((span, i) => {
    const sorted = pieces[i].sort((x, y) => x.entry.tick - y.entry.tick);
    // A note ends where the next begins, so that the bar holds no overlap.
    sorted.forEach((p, k) => {
      const next = sorted[k + 1]?.entry.tick ?? span.steps * stepTicks;
      p.entry.ticks = Math.min(p.entry.ticks, next - p.entry.tick);
    });
    const kept = sorted.filter((p) => p.entry.ticks > 0);
    const size = span.steps * stepTicks;
    const placed: Placed[] = figures(kept.map((p) => p.entry), size).map((figure) => {
      const piece = kept.find((p) => figure.tick >= p.entry.tick && figure.tick < p.entry.tick + p.entry.ticks);
      return { figure, piece: figure.midis.length ? piece : undefined, first: !!piece && piece.entry.tick === figure.tick };
    });
    return { size, placed, silent: kept.length === 0 };
  });
}

/** A staff for a pattern or a run. The staff fills in once the notation library has loaded. */
/**
 * Size of the staff: VexFlow draws with ten pixels between the lines, which is too large for a small
 * staff in a list. Everything is drawn in those units and the whole drawing is scaled by this factor.
 */
const SCALE = 0.62;
/** Where the top line of the staff lies in drawing units, leaving room above it for high notes and accents. */
const TOP_LINE = 24;
/** Drawing units from the top line to the bottom edge: the four spaces of the staff and room for low notes. */
const STAFF_AND_LEDGER = 40 + 34;
/** Where the tablature starts below the staff, in drawing units. */
const TAB_GAP = 6;
const TAB_HEIGHT = 4 * 13 + 24;

export function bassStaff(spec: StaffSpec): HTMLElement {
  const box = document.createElement("div");
  box.className = "bstaff";
  const barWidth = spec.barWidth ?? 150;
  const pickup = spec.pickup ?? 0;
  const pickupWidth = pickup ? Math.max(64, Math.round((barWidth * pickup) / spec.perBar) + 28) : 0;
  const clefWidth = spec.meter ? 62 : 40;
  const width = clefWidth + pickupWidth + spec.bars * barWidth + 12;
  const staffBottom = TOP_LINE + STAFF_AND_LEDGER;
  const height = spec.tab ? staffBottom + TAB_GAP + TAB_HEIGHT : staffBottom;
  box.style.minWidth = `${Math.ceil(width * SCALE)}px`;
  box.style.height = `${Math.ceil(height * SCALE)}px`;
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", `Bass pattern of ${spec.bars} bar${spec.bars === 1 ? "" : "s"}${pickup ? " with a pickup" : ""} over ${spec.chords.join(", ")}`);

  void vexflow("print").then((vf) => {
    const { Accidental, Articulation, Beam, Dot, Formatter, Fraction, GhostNote, Modifier, Renderer, Stave, StaveNote, StaveTie, TabNote, TabStave, Voice } = vf;
    const renderer = new Renderer(box as HTMLDivElement, Renderer.Backends.SVG);
    renderer.resize(Math.ceil(width * SCALE), Math.ceil(height * SCALE));
    const context = renderer.getContext();
    context.scale(SCALE, SCALE);
    context.setFillStyle("currentColor");
    context.setStrokeStyle("currentColor");
    context.setBackgroundFillStyle("transparent");

    const rows = layout(spec);
    let x = 2;
    // A stave's own top edge lies four line spaces above its first line.
    const top = TOP_LINE - 40;
    const all: { notes: InstanceType<typeof StaveNote>[]; placed: Placed[] }[] = [];
    rows.forEach((row, index) => {
      const isPickup = pickup > 0 && index === 0;
      const w = (isPickup ? pickupWidth : barWidth) + (index === 0 ? clefWidth : 0);
      const stave = new Stave(x, top, w);
      if (index === 0) stave.addClef("bass");
      if (index === 0 && spec.meter) stave.addTimeSignature("4/4");
      if (index === rows.length - 1) stave.setEndBarType(vf.Barline.type.END);
      else if (isPickup) stave.setEndBarType(vf.Barline.type.SINGLE);
      stave.setContext(context).draw();

      const chord = parseChord(spec.chords[Math.min(Math.max(0, index - (pickup > 0 ? 1 : 0)), spec.chords.length - 1)] ?? "C7");
      const notes = row.placed.map(({ figure, piece, first }) => {
        const rest = !piece;
        const spelled = piece ? spell(piece.midi + 12, chord) : undefined;
        const ghost = piece?.note.degree === "x";
        const note = new StaveNote({
          clef: "bass",
          keys: spelled ? [`${spelled.letter.toLowerCase()}${ACCIDENTAL[spelled.alter] ?? ""}/${spelled.octave}${ghost ? "/x" : ""}`] : [figure.value === "w" ? "f/3" : "d/3"],
          duration: `${figure.value}${rest ? "r" : ""}`,
          dots: figure.dots,
          autoStem: true,
        });
        if (figure.dots) Dot.buildAndAttach([note], { all: true });
        if (piece && first) {
          const above = (code: string) => note.addModifier(new Articulation(code).setPosition(Modifier.Position.ABOVE), 0);
          const art = piece.note.art;
          if (piece.note.accent) above("a>");
          if (art === "stac") above("a.");
          else if (art === "ten") above("a-");
          else if (art === "pop") above("a^");
          if (piece.note.origin) note.addClass("added");
        } else if (piece?.note.origin) note.addClass("added");
        return note;
      });
      const voice = new Voice({ numBeats: Math.max(1, Math.ceil(row.size / TICKS)), beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(notes);
      Accidental.applyAccidentals([voice], "C");
      const beams = Beam.generateBeams(notes, { groups: [new Fraction(1, 4)], maintainStemDirections: false });
      const start = stave.getNoteStartX();
      // The staff and the tablature are set together, so that their notes stand above each other.
      const formatter = new Formatter().joinVoices([voice]);
      const voices = [voice];
      let tabStave: InstanceType<typeof TabStave> | undefined;
      let tabVoice: InstanceType<typeof Voice> | undefined;
      if (spec.tab) {
        tabStave = new TabStave(x, TOP_LINE + STAFF_AND_LEDGER + TAB_GAP - 40, w, { numLines: 4 } as never);
        if (index === 0) tabStave.addTabGlyph();
        tabStave.setNoteStartX(start);
        tabStave.setContext(context).draw();
        const tabNotes = row.placed.map(({ figure, piece, first }) => {
          const duration = `${figure.value}${figure.dots ? "d" : ""}`;
          if (!piece || !first) return new GhostNote({ duration });
          const spot = bassFret(piece.midi);
          return new TabNote({ positions: [{ str: spot.str, fret: piece.note.degree === "x" ? "x" : spot.fret }], duration });
        });
        tabVoice = new Voice({ numBeats: Math.max(1, Math.ceil(row.size / TICKS)), beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(tabNotes);
        formatter.joinVoices([tabVoice]);
        voices.push(tabVoice);
      }
      formatter.format(voices, Math.max(24, x + w - start - 10));
      voice.draw(context, stave);
      if (tabVoice && tabStave) tabVoice.draw(context, tabStave);
      beams.forEach((beam) => beam.setContext(context).draw());
      notes.forEach((note, i) => {
        const tied = row.placed[i].figure.tie;
        if (tied && notes[i + 1] && !notes[i + 1].isRest()) {
          new StaveTie({ firstNote: note, lastNote: notes[i + 1], firstIndexes: [0], lastIndexes: [0] }).setContext(context).draw();
        }
      });
      all.push({ notes, placed: row.placed });

      x += w;
    });
    void all;
  });
  return box;
}

/**
 * How the Bass tab shows and plays patterns: with or without tablature, and over which chords.
 * `over` is one of:
 * - "pattern": the chords the pattern is written over (its own `chords`), else those of the piece, else C7;
 * - "song": the first bars of the piece, whatever the pattern says;
 * - "custom": the chords typed in `custom`, whatever the pattern says;
 * - a chord symbol (C7, Cm7, Cmaj7 …): that one chord, whatever the pattern says.
 */
export interface StaffView {
  tab: boolean;
  over: string;
  /** The chords of the piece, one per bar, for the first bars. */
  songChords?: string[];
  /** The chords typed in by the user: symbols separated by spaces, one per bar. */
  custom?: string;
}

export const OVER_CHORDS = ["C7", "Cm7", "Cmaj7"] as const;

/** The chord symbols in a text typed by the user (separated by spaces, bars or commas); symbols the app cannot read are left out. */
export function parseChordList(text: string): string[] {
  return text
    .split(/[\s|,]+/)
    .filter(Boolean)
    .filter((symbol) => {
      try {
        parseChord(symbol);
        return true;
      } catch {
        return false;
      }
    });
}

/** The chords, one per bar, that a pattern is shown and played over in a view. */
export function chordsFor(pattern: { chords?: string[] }, view: StaffView): string[] {
  const song = view.songChords?.length ? view.songChords : undefined;
  const custom = parseChordList(view.custom ?? "");
  if (view.over === "custom" && custom.length) return custom;
  if (view.over === "song" && song) return song;
  if (view.over === "pattern") return pattern.chords?.length ? pattern.chords : (song ?? ["C7"]);
  return [view.over === "song" || view.over === "pattern" || view.over === "custom" ? "C7" : view.over];
}

/** The staff of a pattern, or of the notes a run of it plays. */
export function patternSpec(
  pattern: { bars: number; stepsPerBar: 8 | 16; pickup?: number; chords?: string[]; notes: StaffStep[] },
  view: StaffView,
  notes: StaffStep[] = pattern.notes,
  barWidth?: number,
): StaffSpec {
  const chords = chordsFor(pattern, view);
  return {
    notes,
    bars: pattern.bars,
    perBar: pattern.stepsPerBar,
    pickup: pattern.pickup,
    chords,
    tab: view.tab,
    barWidth: barWidth ?? (pattern.stepsPerBar === 16 ? 270 : 190),
  };
}
