// The review of a solo: the whole take on one large picture under the chords of the chart,
// in rows of a few bars. A bar is a filled note (pitch is the height, loudness the opacity).
// Colour has a purpose here: bars where the rhythm did not sit are tinted blue, bars where
// the tones did not fit the chord are tinted orange, in the stronger shade the more notes
// were off; two strips under each row show the same. A note that is early or late is framed
// in blue, one against the chord in orange, with the reason above it: "+62" (62 ms late),
// "−48" (48 ms early), "avoid" (the fourth over a major or dominant chord) or "outside"
// (not in the scale of the chord). Bars can be selected to listen to them again.

import { barVerdicts } from "../engine/analysis";
import type { JudgedNote } from "../engine/analysis";
import { noteName } from "../engine/heard";
import type { SnapshotBar } from "../songs/takes";

export const RHYTHM_COLOUR = "59, 130, 246";
export const TONES_COLOUR = "249, 115, 22";

const CHORD_ROW = 22;
const STRIPS = 22;
const GUTTER = 40;
const GAP = 14;

interface Row {
  top: number;
  from: number;
  to: number;
  bars: SnapshotBar[];
}

export interface ReviewOptions {
  /** Bars in a row, at most. */
  perRow: number;
  /** Height of the field of notes in a row, in pixels. */
  height: number;
  /** Tint the bars that were off. */
  colours: boolean;
}

export interface ReviewState {
  notes: JudgedNote[];
  bars: SnapshotBar[];
  options: ReviewOptions;
  /** Selected bars, as `index` values of the bars, both included. */
  selection?: [number, number];
  /** Song beat of the playback position. */
  playhead?: number;
}

/** What a note says about itself, for the label under the pointer. */
export function describeNote(n: JudgedNote): string {
  const name = n.midi === undefined ? "Unpitched hit" : noteName(n.midi);
  const parts = [n.chord ? `${name} over ${n.chord}` : name];
  if (n.ms !== undefined) parts.push(Math.abs(n.ms) < 8 ? "on the beat" : `${Math.round(Math.abs(n.ms))} ms ${n.ms > 0 ? "late" : "early"}`);
  const kinds = { chord: "chord tone", tension: "tension", scale: "scale tone", avoid: "avoid note", outside: "outside the scale" } as const;
  if (n.kind) parts.push(kinds[n.kind]);
  return parts.join(" · ");
}

export class Review {
  private rows: Row[] = [];
  private width = 0;
  private state?: ReviewState;
  private boxes: { x: number; y: number; w: number; h: number; note: JudgedNote }[] = [];
  /** Called with the new selection (bar indices) after a click. */
  onSelect?: (selection: [number, number] | undefined) => void;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly tip: HTMLElement,
  ) {
    canvas.addEventListener("click", (event) => this.click(event));
    canvas.addEventListener("mousemove", (event) => this.hover(event));
    canvas.addEventListener("mouseleave", () => (this.tip.hidden = true));
    // The picture is drawn again when the width changes, and when a closed view is opened.
    let seen = 0;
    new ResizeObserver(() => {
      if (canvas.clientWidth !== seen && this.state) {
        seen = canvas.clientWidth;
        this.draw(this.state);
      }
    }).observe(canvas);
  }

  /** The beats of the selected bars: from the start of the first to the end of the last. */
  beats(): [number, number] | undefined {
    const s = this.state;
    if (!s?.selection) return undefined;
    const [a, b] = s.selection;
    const first = s.bars.find((x) => x.index === a);
    const last = s.bars.find((x) => x.index === b);
    return first && last ? [first.start, last.start + last.beats] : undefined;
  }

  select(selection?: [number, number]): void {
    if (this.state) this.draw({ ...this.state, selection });
    this.onSelect?.(selection);
  }

  /** Changes the layout options and draws again. */
  setOptions(options: ReviewOptions): void {
    if (this.state) this.draw({ ...this.state, options });
  }

  /** Moves the marker of the playback position; undefined removes it. */
  showPlayhead(beat?: number): void {
    if (this.state) this.draw({ ...this.state, playhead: beat });
  }

  draw(state: ReviewState): void {
    this.state = state;
    const { notes, bars, options } = state;
    const touched = notes.map((n) => bars.find((b) => n.from >= b.start && n.from < b.start + b.beats)?.chorus ?? 0);
    const first = touched.length ? Math.min(...touched) : 0;
    const last = touched.length ? Math.max(...touched) : 0;
    const area = CHORD_ROW + options.height + STRIPS;
    this.rows = [];
    let top = 0;
    for (let chorus = first; chorus <= last; chorus++) {
      const inChorus = bars.filter((b) => b.chorus === chorus);
      if (!inChorus.length) continue;
      // Equal parts: twelve bars at "up to 8" are two rows of six, not eight and four.
      const parts = Math.ceil(inChorus.length / Math.max(1, options.perRow));
      const size = Math.ceil(inChorus.length / parts);
      for (let i = 0; i < inChorus.length; i += size) {
        const slice = inChorus.slice(i, i + size);
        this.rows.push({ top, from: slice[0].start, to: slice[slice.length - 1].start + slice[slice.length - 1].beats, bars: slice });
        top += area + GAP;
      }
    }
    const scale = window.devicePixelRatio || 1;
    const width = this.canvas.clientWidth;
    const height = Math.max(60, top);
    if (!width) return;
    this.width = width;
    this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    const ctx = this.canvas.getContext("2d")!;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const color = getComputedStyle(this.canvas).color;
    ctx.textBaseline = "alphabetic";
    this.boxes = [];

    const verdicts = new Map(barVerdicts(notes, bars).map((v) => [v.index, v]));
    // One pitch axis for all rows, so that the rows can be compared.
    const pitched = notes.flatMap((n) => (n.midi === undefined ? [] : [n.midi]));
    const lo = Math.floor(pitched.length ? Math.min(...pitched) - 1 : 55);
    const hi = Math.ceil(pitched.length ? Math.max(...pitched) + 1 : 79);
    const span = Math.max(12, hi - lo);
    const mid = (hi + lo) / 2;
    const fieldTop = (row: Row) => row.top + CHORD_ROW;
    const y = (row: Row, midi: number) => fieldTop(row) + options.height - 8 - ((midi - (mid - span / 2)) / span) * (options.height - 16);
    const plot = width - GUTTER - 2;
    const x = (row: Row, beat: number) => GUTTER + ((beat - row.from) / (row.to - row.from)) * plot;

    for (const row of this.rows) {
      // Tints and strips: blue for the rhythm, orange for the tones.
      for (const bar of row.bars) {
        const left = x(row, bar.start);
        const w = x(row, bar.start + bar.beats) - left;
        const v = verdicts.get(bar.index);
        if (options.colours && v) {
          if (v.rhythm > 0) {
            ctx.fillStyle = `rgba(${RHYTHM_COLOUR}, ${0.08 + 0.2 * v.rhythm})`;
            ctx.fillRect(left, fieldTop(row), w, options.height);
          }
          if (v.harmony > 0) {
            ctx.fillStyle = `rgba(${TONES_COLOUR}, ${0.08 + 0.2 * v.harmony})`;
            ctx.fillRect(left, fieldTop(row), w, options.height);
          }
          const strip = (level: number, rgb: string, at: number) => {
            ctx.fillStyle = level > 0 ? `rgba(${rgb}, ${0.3 + 0.7 * level})` : "rgba(128,128,128,0.18)";
            ctx.fillRect(left + 1, at, Math.max(1, w - 2), 8);
          };
          strip(v.rhythm, RHYTHM_COLOUR, fieldTop(row) + options.height + 3);
          strip(v.harmony, TONES_COLOUR, fieldTop(row) + options.height + 12);
        }
        if (state.selection && bar.index >= state.selection[0] && bar.index <= state.selection[1]) {
          ctx.fillStyle = color;
          ctx.globalAlpha = 0.14;
          ctx.fillRect(left, row.top, w, area);
          ctx.globalAlpha = 1;
        }
      }
      ctx.fillStyle = color;
      ctx.font = "9px system-ui, sans-serif";
      ctx.globalAlpha = 0.7;
      ctx.fillText("rhythm", 2, fieldTop(row) + options.height + 10);
      ctx.fillText("tones", 2, fieldTop(row) + options.height + 19);
      ctx.globalAlpha = 1;

      // The pitch axis: a line at each C, E and G, labelled at C.
      ctx.font = "10px system-ui, sans-serif";
      for (let m = Math.ceil(lo); m <= hi; m++) {
        const pc = ((m % 12) + 12) % 12;
        if (pc !== 0 && pc !== 4 && pc !== 7) continue;
        ctx.globalAlpha = pc === 0 ? 0.28 : 0.1;
        ctx.fillRect(GUTTER, Math.round(y(row, m)), plot, 1);
        if (pc === 0) {
          ctx.globalAlpha = 0.75;
          ctx.fillText(noteName(m), 2, y(row, m) + 3);
        }
      }
      // Bar lines, beat lines and chords.
      for (const bar of row.bars) {
        ctx.globalAlpha = 0.16;
        for (let beat = 1; beat < bar.beats; beat++) ctx.fillRect(Math.round(x(row, bar.start + beat)), fieldTop(row), 1, options.height);
        ctx.globalAlpha = 0.65;
        ctx.fillRect(Math.round(x(row, bar.start)), row.top, 1, area);
        ctx.globalAlpha = 1;
        ctx.font = "600 14px system-ui, sans-serif";
        for (const slot of bar.slots) ctx.fillText(slot.symbol, x(row, bar.start + slot.beat) + 4, row.top + 17);
        ctx.font = "9px system-ui, sans-serif";
        ctx.globalAlpha = 0.5;
        ctx.fillText(String(bar.formBar), x(row, bar.start) + 3, row.top + 8);
        ctx.globalAlpha = 1;
      }
      ctx.globalAlpha = 0.65;
      ctx.fillRect(Math.round(width) - 1, row.top, 1, area);
      ctx.fillRect(GUTTER, row.top + area, plot, 1);
      ctx.globalAlpha = 1;

      // Notes.
      let labelEnd = -Infinity;
      for (const n of notes.filter((n) => n.from >= row.from && n.from < row.to)) {
        const left = x(row, n.from);
        const wide = Math.max(4, Math.min(width, x(row, Math.min(n.to, row.to))) - left);
        ctx.fillStyle = color;
        if (n.midi === undefined) {
          ctx.globalAlpha = 0.85;
          ctx.fillRect(Math.round(left), fieldTop(row) + options.height * 0.3, 3, options.height * 0.4);
          this.boxes.push({ x: left - 3, y: fieldTop(row), w: 9, h: options.height, note: n });
          ctx.globalAlpha = 1;
          continue;
        }
        const top = y(row, n.midi) - 5;
        this.boxes.push({ x: left, y: top - 3, w: wide, h: 16, note: n });
        if (n.problem) {
          const timingBad = !!n.timing;
          const tonesBad = n.kind === "avoid" || n.kind === "outside";
          ctx.globalAlpha = 1;
          ctx.fillRect(left, top, wide, 10);
          ctx.lineWidth = 2;
          // Both reasons: a blue frame inside an orange one.
          ctx.strokeStyle = `rgb(${timingBad ? RHYTHM_COLOUR : TONES_COLOUR})`;
          ctx.strokeRect(left - 2, top - 2, wide + 4, 14);
          if (timingBad && tonesBad) {
            ctx.strokeStyle = `rgb(${TONES_COLOUR})`;
            ctx.strokeRect(left - 4, top - 4, wide + 8, 18);
          }
          ctx.lineWidth = 1;
          const reasons = [
            timingBad && n.ms !== undefined ? `${n.ms > 0 ? "+" : "−"}${Math.round(Math.abs(n.ms))}` : "",
            tonesBad ? n.kind! : "",
          ].filter(Boolean);
          const label = reasons.join(" ");
          ctx.font = "600 11px system-ui, sans-serif";
          const at = Math.min(left, width - ctx.measureText(label).width - 2);
          // A label that would run into the one before it is left out; the frame still shows the note.
          if (at >= labelEnd) {
            ctx.fillStyle = tonesBad ? `rgb(${TONES_COLOUR})` : `rgb(${RHYTHM_COLOUR})`;
            ctx.fillText(label, at, top - 7);
            labelEnd = at + ctx.measureText(label).width + 6;
          }
        } else {
          ctx.globalAlpha = 0.4 + (0.6 * n.velocity) / 127;
          ctx.fillRect(left, top, wide, 10);
        }
        ctx.globalAlpha = 1;
      }
    }

    if (state.playhead !== undefined) {
      const row = this.rows.find((r) => state.playhead! >= r.from && state.playhead! < r.to);
      if (row) {
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(x(row, state.playhead)), row.top, 2, area);
      }
    }
  }

  private locate(event: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect();
    return { px: event.clientX - rect.left, py: event.clientY - rect.top, rect };
  }

  private hover(event: MouseEvent): void {
    const { px, py, rect } = this.locate(event);
    const hit = this.boxes.find((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h);
    if (!hit) return void (this.tip.hidden = true);
    this.tip.hidden = false;
    this.tip.textContent = describeNote(hit.note);
    const parent = this.tip.offsetParent?.getBoundingClientRect();
    this.tip.style.left = `${Math.min(rect.width - 220, Math.max(0, px - 20)) + rect.left - (parent?.left ?? 0)}px`;
    this.tip.style.top = `${py + rect.top - (parent?.top ?? 0) + 18}px`;
  }

  private click(event: MouseEvent): void {
    const s = this.state;
    if (!s) return;
    const { px, py } = this.locate(event);
    const area = CHORD_ROW + s.options.height + STRIPS;
    const row = this.rows.find((r) => py >= r.top && py < r.top + area + GAP);
    if (!row || px < GUTTER) return;
    const beat = row.from + ((px - GUTTER) / (this.width - GUTTER - 2)) * (row.to - row.from);
    const bar = row.bars.find((b) => beat >= b.start && beat < b.start + b.beats);
    if (!bar) return;
    // A click selects a bar. Another bar extends the selection to it. The same single bar
    // clears it; a click inside a longer selection starts again with that bar.
    const old = s.selection;
    let selection: [number, number] | undefined;
    if (!old) selection = [bar.index, bar.index];
    else if (old[0] === old[1] && old[0] === bar.index) selection = undefined;
    else if (bar.index >= old[0] && bar.index <= old[1]) selection = [bar.index, bar.index];
    else selection = [Math.min(old[0], bar.index), Math.max(old[1], bar.index)];
    this.select(selection);
  }
}

/** One line for the legend: what is marked, in words. */
export function describeProblems(notes: JudgedNote[]): string {
  const late = notes.filter((n) => n.timing === "late").length;
  const early = notes.filter((n) => n.timing === "early").length;
  const avoid = notes.filter((n) => n.kind === "avoid").length;
  const outside = notes.filter((n) => n.kind === "outside").length;
  const parts = [
    late ? `${late} late` : "",
    early ? `${early} early` : "",
    avoid ? `${avoid} avoid ${avoid === 1 ? "note" : "notes"}` : "",
    outside ? `${outside} outside the scale` : "",
  ].filter(Boolean);
  return parts.length ? `Marked: ${parts.join(", ")}.` : "Nothing is marked: everything sat in time and with the chords.";
}
