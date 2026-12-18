// The review of a solo: the whole take on one large picture under the chords of the chart,
// in rows of a few bars. A note is a rounded bar (pitch is the height, loudness the opacity).
//
// Uncertainty is drawn as blur, not as a verdict:
// - A note the analysis is not sure of (noise, a harmonic, a very short sound) is a soft
//   blurred patch; it is not counted as a mistake.
// - A note that sat early or late has a soft blue smear between the place where the beat was
//   and the place where the note began; the longer the smear, the larger the gap.
// - A note against the chord (an avoid note, outside the scale) has a soft orange glow.
// Bars where more notes were off are tinted faintly, in blue for the rhythm and in orange for
// the tones. Colour has this one purpose: nothing else in the picture is coloured except the
// cursor and the playback position (violet and green).
//
// The picture is also the control: a click puts the cursor there, a drag selects bars.

import { barVerdicts } from "../engine/analysis";
import type { JudgedNote } from "../engine/analysis";
import { noteName } from "../engine/heard";
import type { SnapshotBar } from "../songs/takes";

export const RHYTHM_COLOUR = "59, 130, 246";
export const TONES_COLOUR = "249, 115, 22";
const CURSOR_COLOUR = "139, 92, 246";
const PLAYHEAD_COLOUR = "16, 185, 129";

const CHORD_ROW = 30;
const STRIPS = 20;
const GUTTER = 44;
const GAP = 18;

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
  /** Tint the bars that were off, and draw the smears and glows. */
  colours: boolean;
}

export interface ReviewState {
  notes: JudgedNote[];
  bars: SnapshotBar[];
  options: ReviewOptions;
  /** Tempo, to turn the gap of a note to the beat into a length on the picture. */
  tempo?: number;
  /** Selected bars, as `index` values of the bars, both included. */
  selection?: [number, number];
  /** Song beat of the playback position. */
  playhead?: number;
  /** Song beat where playing starts. */
  cursor?: number;
}

/** What a note says about itself, for the label under the pointer. */
export function describeNote(n: JudgedNote): string {
  const name = n.midi === undefined ? "Unpitched hit" : noteName(n.midi);
  const parts = [n.chord ? `${name} over ${n.chord}` : name];
  if (n.uncertain) parts.push(`not sure about this one (${Math.round((n.sure ?? 0) * 100)} %): not counted`);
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
  private drag?: { bar: SnapshotBar; x: number; moved: boolean };
  /** Called with the new selection (bar indices) after a click or drag. */
  onSelect?: (selection: [number, number] | undefined) => void;
  /** Called with the song beat the user pointed at (a click without a drag). */
  onSeek?: (beat: number) => void;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly tip: HTMLElement,
  ) {
    canvas.addEventListener("pointerdown", (event) => this.down(event));
    canvas.addEventListener("pointermove", (event) => (this.drag ? this.move(event) : this.hover(event)));
    canvas.addEventListener("pointerup", (event) => this.up(event));
    canvas.addEventListener("pointerleave", () => (this.tip.hidden = true));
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

  /** The selected bars, if any. */
  get selection(): [number, number] | undefined {
    return this.state?.selection;
  }

  /** The beat where playing starts: the cursor. */
  get cursor(): number | undefined {
    return this.state?.cursor;
  }

  select(selection?: [number, number]): void {
    if (this.state) this.draw({ ...this.state, selection });
    this.onSelect?.(selection);
  }

  setCursor(beat?: number): void {
    if (this.state) this.draw({ ...this.state, cursor: beat });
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
    const ink = getComputedStyle(this.canvas).color;
    // The ink as "r, g, b" for translucent fills.
    const rgb = ink.match(/\d+/g)?.slice(0, 3).join(", ") ?? "0, 0, 0";
    const tone = (a: number) => `rgba(${rgb}, ${a})`;
    ctx.textBaseline = "alphabetic";
    this.boxes = [];

    const verdicts = new Map(barVerdicts(notes, bars).map((v) => [v.index, v]));
    // One pitch axis for all rows, so that the rows can be compared.
    const pitched = notes.flatMap((n) => (n.midi === undefined || n.uncertain ? [] : [n.midi]));
    const lo = Math.floor(pitched.length ? Math.min(...pitched) - 1 : 55);
    const hi = Math.ceil(pitched.length ? Math.max(...pitched) + 1 : 79);
    const span = Math.max(12, hi - lo);
    const mid = (hi + lo) / 2;
    const fieldTop = (row: Row) => row.top + CHORD_ROW;
    const y = (row: Row, midi: number) => fieldTop(row) + options.height - 10 - ((midi - (mid - span / 2)) / span) * (options.height - 20);
    const plot = width - GUTTER - 4;
    const x = (row: Row, beat: number) => GUTTER + ((beat - row.from) / (row.to - row.from)) * plot;
    const tempo = state.tempo ?? 120;

    /** A soft patch: the shape is drawn off the picture and only its blurred shadow lands on it. */
    const soft = (left: number, top: number, w: number, h: number, colour: string, blur: number) => {
      ctx.save();
      ctx.shadowColor = colour;
      ctx.shadowBlur = blur * scale;
      ctx.shadowOffsetX = 5000 * scale;
      ctx.fillStyle = colour;
      ctx.fillRect(left - 5000, top, w, h);
      ctx.restore();
    };
    const pill = (left: number, top: number, w: number, h: number) => {
      ctx.beginPath();
      ctx.roundRect(left, top, w, h, Math.min(h / 2, w / 2));
      ctx.fill();
    };

    for (const row of this.rows) {
      // The row as a panel.
      ctx.fillStyle = tone(0.035);
      ctx.beginPath();
      ctx.roundRect(GUTTER - 2, row.top, plot + 4, area, 6);
      ctx.fill();

      // Tints: blue for the rhythm, orange for the tones; strips under the field show the same.
      for (const bar of row.bars) {
        const left = x(row, bar.start);
        const w = x(row, bar.start + bar.beats) - left;
        const v = verdicts.get(bar.index);
        if (options.colours && v) {
          if (v.rhythm > 0) {
            ctx.fillStyle = `rgba(${RHYTHM_COLOUR}, ${0.05 + 0.13 * v.rhythm})`;
            ctx.fillRect(left, fieldTop(row), w, options.height);
          }
          if (v.harmony > 0) {
            ctx.fillStyle = `rgba(${TONES_COLOUR}, ${0.05 + 0.13 * v.harmony})`;
            ctx.fillRect(left, fieldTop(row), w, options.height);
          }
          const strip = (level: number, colour: string, at: number) => {
            ctx.fillStyle = level > 0 ? `rgba(${colour}, ${0.25 + 0.6 * level})` : tone(0.08);
            ctx.beginPath();
            ctx.roundRect(left + 2, at, Math.max(2, w - 4), 5, 2.5);
            ctx.fill();
          };
          strip(v.rhythm, RHYTHM_COLOUR, fieldTop(row) + options.height + 4);
          strip(v.harmony, TONES_COLOUR, fieldTop(row) + options.height + 11);
        }
        if (state.selection && bar.index >= state.selection[0] && bar.index <= state.selection[1]) {
          ctx.fillStyle = `rgba(${CURSOR_COLOUR}, 0.16)`;
          ctx.fillRect(left, row.top, w, area);
        }
      }
      ctx.fillStyle = tone(0.55);
      ctx.font = "9px system-ui, sans-serif";
      ctx.fillText("rhythm", 4, fieldTop(row) + options.height + 10);
      ctx.fillText("tones", 6, fieldTop(row) + options.height + 17);

      // The pitch axis: a line at each C, E and G, labelled at C.
      ctx.font = "10px system-ui, sans-serif";
      for (let m = Math.ceil(lo); m <= hi; m++) {
        const pc = ((m % 12) + 12) % 12;
        if (pc !== 0 && pc !== 4 && pc !== 7) continue;
        ctx.fillStyle = tone(pc === 0 ? 0.2 : 0.07);
        ctx.fillRect(GUTTER, Math.round(y(row, m)), plot, 1);
        if (pc === 0) {
          ctx.fillStyle = tone(0.6);
          ctx.fillText(noteName(m), 6, y(row, m) + 3);
        }
      }
      // Bar lines, beat lines and chords.
      for (const bar of row.bars) {
        ctx.fillStyle = tone(0.09);
        for (let beat = 1; beat < bar.beats; beat++) ctx.fillRect(Math.round(x(row, bar.start + beat)), fieldTop(row), 1, options.height);
        ctx.fillStyle = tone(0.4);
        ctx.fillRect(Math.round(x(row, bar.start)), row.top, 1, area);
        ctx.fillStyle = tone(0.92);
        ctx.font = "600 15px system-ui, sans-serif";
        for (const slot of bar.slots) ctx.fillText(slot.symbol, x(row, bar.start + slot.beat) + 5, row.top + 21);
        ctx.font = "9px system-ui, sans-serif";
        ctx.fillStyle = tone(0.45);
        ctx.fillText(String(bar.formBar), x(row, bar.start) + 4, row.top + 9);
      }
      ctx.fillStyle = tone(0.4);
      ctx.fillRect(Math.round(GUTTER + plot), row.top, 1, area);

      // Notes: first the smears and glows, then the bodies.
      const inRow = notes.filter((n) => n.from >= row.from && n.from < row.to);
      if (options.colours) {
        for (const n of inRow) {
          if (n.midi === undefined || n.uncertain || !n.problem) continue;
          const left = x(row, n.from);
          const wide = Math.max(5, x(row, Math.min(n.to, row.to)) - left);
          const top = y(row, n.midi) - 5;
          if (n.timing && n.ms !== undefined) {
            // From where the beat was to where the note began.
            const beatX = x(row, n.from - (n.ms * tempo) / 60000);
            const a = Math.min(beatX, left);
            soft(a - 1, top, Math.max(5, Math.abs(left - beatX) + 2), 10, `rgba(${RHYTHM_COLOUR}, 1)`, 5);
          }
          if (n.kind === "avoid" || n.kind === "outside") soft(left - 3, top - 3, wide + 6, 16, `rgba(${TONES_COLOUR}, 0.85)`, 9);
        }
      }
      for (const n of inRow) {
        const left = x(row, n.from);
        const wide = Math.max(5, Math.min(width, x(row, Math.min(n.to, row.to))) - left);
        if (n.midi === undefined) {
          this.boxes.push({ x: left - 3, y: fieldTop(row), w: 9, h: options.height, note: n });
          if (n.uncertain) {
            soft(left, fieldTop(row) + options.height * 0.3, 3, options.height * 0.4, tone(0.5), 4);
            continue;
          }
          ctx.fillStyle = tone(0.8);
          pill(left, fieldTop(row) + options.height * 0.3, 3, options.height * 0.4);
          continue;
        }
        const top = y(row, n.midi) - 5;
        this.boxes.push({ x: left, y: top - 4, w: wide, h: 18, note: n });
        if (n.uncertain) {
          // Blur: the less sure, the wider and fainter the patch.
          const unsure = 1 - (n.sure ?? 0);
          soft(left - 2, top - 1, wide + 4, 12, tone(0.55), 5 + 7 * unsure);
          ctx.fillStyle = tone(0.16);
          pill(left, top, wide, 10);
          continue;
        }
        ctx.fillStyle = tone(0.45 + (0.55 * n.velocity) / 127);
        pill(left, top, wide, 10);
      }
    }

    // The cursor and the playback position.
    const marker = (beat: number | undefined, colour: string, thick: number, head: boolean) => {
      if (beat === undefined) return;
      const row = this.rows.find((r) => beat >= r.from && beat <= r.to);
      if (!row) return;
      ctx.fillStyle = `rgb(${colour})`;
      ctx.fillRect(Math.round(x(row, beat)) - Math.floor(thick / 2), row.top, thick, area);
      if (head) {
        ctx.beginPath();
        ctx.moveTo(x(row, beat) - 5, row.top);
        ctx.lineTo(x(row, beat) + 5, row.top);
        ctx.lineTo(x(row, beat), row.top + 7);
        ctx.fill();
      }
    };
    marker(state.cursor, CURSOR_COLOUR, 2, true);
    marker(state.playhead, PLAYHEAD_COLOUR, 2, false);
  }

  /** The row, beat and bar under a point of the picture. */
  private at(px: number, py: number): { beat: number; bar: SnapshotBar } | undefined {
    const s = this.state;
    if (!s) return undefined;
    const area = CHORD_ROW + s.options.height + STRIPS;
    const row = this.rows.find((r) => py >= r.top && py < r.top + area + GAP);
    if (!row || px < GUTTER) return undefined;
    const beat = row.from + ((Math.min(px, this.width - 4) - GUTTER) / (this.width - GUTTER - 4)) * (row.to - row.from);
    const bar = row.bars.find((b) => beat >= b.start && beat < b.start + b.beats);
    return bar && { beat, bar };
  }

  private locate(event: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect();
    return { px: event.clientX - rect.left, py: event.clientY - rect.top, rect };
  }

  private hover(event: MouseEvent): void {
    const { px, py, rect } = this.locate(event);
    const hit = this.boxes.find((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h);
    this.canvas.style.cursor = this.at(px, py) ? "pointer" : "default";
    if (!hit) return void (this.tip.hidden = true);
    this.tip.hidden = false;
    this.tip.textContent = describeNote(hit.note);
    const parent = this.tip.offsetParent?.getBoundingClientRect();
    this.tip.style.left = `${Math.min(rect.width - 260, Math.max(0, px - 20)) + rect.left - (parent?.left ?? 0)}px`;
    this.tip.style.top = `${py + rect.top - (parent?.top ?? 0) + 18}px`;
  }

  private down(event: PointerEvent): void {
    const { px, py } = this.locate(event);
    const hit = this.at(px, py);
    if (!hit) return;
    this.canvas.setPointerCapture(event.pointerId);
    this.drag = { bar: hit.bar, x: px, moved: false };
    this.tip.hidden = true;
  }

  private move(event: PointerEvent): void {
    const { px, py } = this.locate(event);
    const d = this.drag;
    const s = this.state;
    if (!d || !s) return;
    if (!d.moved && Math.abs(px - d.x) < 6) return;
    d.moved = true;
    const hit = this.at(px, py);
    if (!hit) return;
    const selection: [number, number] = [Math.min(d.bar.index, hit.bar.index), Math.max(d.bar.index, hit.bar.index)];
    this.draw({ ...s, selection });
  }

  private up(event: PointerEvent): void {
    const d = this.drag;
    const s = this.state;
    this.drag = undefined;
    if (!d || !s) return;
    const { px, py } = this.locate(event);
    if (d.moved) {
      // A drag ends with the selection it drew.
      this.onSelect?.(this.state?.selection);
      return;
    }
    const hit = this.at(px, py);
    if (!hit) return;
    // A click puts the cursor there; a click outside the selection clears it, a shift-click extends it.
    if (event.shiftKey && s.selection) {
      const selection: [number, number] = [Math.min(s.selection[0], hit.bar.index), Math.max(s.selection[1], hit.bar.index)];
      this.draw({ ...s, selection });
      this.onSelect?.(selection);
      return;
    }
    const inside = s.selection && hit.bar.index >= s.selection[0] && hit.bar.index <= s.selection[1];
    const snapped = Math.round(hit.beat * 2) / 2;
    this.draw({ ...s, cursor: snapped, selection: inside ? s.selection : undefined });
    if (!inside && s.selection) this.onSelect?.(undefined);
    this.onSeek?.(snapped);
  }
}

/** One line for the legend: what is marked, in words. */
export function describeProblems(notes: JudgedNote[]): string {
  const sure = notes.filter((n) => !n.uncertain);
  const late = sure.filter((n) => n.timing === "late").length;
  const early = sure.filter((n) => n.timing === "early").length;
  const avoid = sure.filter((n) => n.kind === "avoid").length;
  const outside = sure.filter((n) => n.kind === "outside").length;
  const blurred = notes.length - sure.length;
  const parts = [
    late ? `${late} late` : "",
    early ? `${early} early` : "",
    avoid ? `${avoid} avoid ${avoid === 1 ? "note" : "notes"}` : "",
    outside ? `${outside} outside the scale` : "",
  ].filter(Boolean);
  const head = parts.length ? `Smeared or glowing: ${parts.join(", ")}.` : "Nothing stands out: everything sat in time and with the chords.";
  return blurred ? `${head} ${blurred} blurred ${blurred === 1 ? "note was" : "notes were"} not clear enough to judge.` : head;
}

/** The notes worth a look, in time order, for the list next to the picture. */
export interface Spot {
  beat: number;
  barIndex: number;
  bar: number;
  chord: string;
  reasons: string[];
}

export function spotsOf(notes: JudgedNote[], bars: SnapshotBar[]): Spot[] {
  const found = new Map<number, Spot>();
  for (const n of notes) {
    if (!n.problem || n.uncertain) continue;
    const bar = bars.find((b) => n.from >= b.start && n.from < b.start + b.beats);
    if (!bar) continue;
    const spot = found.get(bar.index) ?? { beat: n.from, barIndex: bar.index, bar: bar.formBar, chord: n.chord ?? "", reasons: [] };
    if (n.timing && n.ms !== undefined) spot.reasons.push(`${Math.round(Math.abs(n.ms))} ms ${n.timing}`);
    if (n.kind === "avoid") spot.reasons.push(`${n.midi !== undefined ? noteName(n.midi) : "a note"} is an avoid note over ${n.chord}`);
    if (n.kind === "outside") spot.reasons.push(`${n.midi !== undefined ? noteName(n.midi) : "a note"} is outside the scale of ${n.chord}`);
    found.set(bar.index, spot);
  }
  return [...found.values()].sort((a, b) => a.beat - b.beat);
}
