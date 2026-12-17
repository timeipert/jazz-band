// The score view: melody, chord part and bass of one chorus, and editing in the
// staves by mouse and keyboard.

import { entryAt, figures, insert, TICKS } from "../engine/score";
import type { Meter } from "../engine/meter";
import type { BarEntry, Part } from "../engine/score";
import { engraveLine, WRITTEN_SHIFT } from "./notation";
import type { ScoreLook } from "./notation";
import type { BarToDraw, DrawnLine } from "./notation";

export interface SheetOptions {
  /** The written key signature, if the piece names a key. */
  signature(): string | undefined;
  /** What stands above the music. */
  heading(): { title: string; composer?: string; style?: string };
  form(): string[][];
  ending(): string;
  choruses(): number;
  /** Bar 0 is the pickup, `formBar` form.length + 1 the closing bar. */
  entries(part: Part, chorus: number, formBar: number): BarEntry[];
  isEdited(part: Part, chorus: number, formBar: number): boolean;
  write(part: Part, chorus: number, formBar: number, entries: BarEntry[]): void;
  restore(part: "piano" | "bass", chorus: number, formBar: number): void;
  /** Everything written by hand, for undo. */
  snapshot(): string;
  load(snapshot: string): void;
  hear(part: Part, midis: number[]): void;
  hasPickup(): boolean;
  look(): ScoreLook;
  zoom(): number;
  /** Half steps the written notes lie above the sounding ones. */
  reading(): number;
  /** The time signature of a bar of the form (0: pickup, form.length + 1: the closing bar). */
  meter(formBar: number): Meter;
}

interface Cursor {
  part: Part;
  formBar: number;
  tick: number;
  /** The note the pitch keys act on. */
  midi?: number;
}

const LENGTHS = [3, 6, 12, 24, 48];
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const LETTERS = "cdefgab";
/** Diatonic index (octave · 7 + letter) of the top line of a staff. */
const TOP_LINE = { treble: 5 * 7 + 3, bass: 3 * 7 + 5 };
const HOME: Record<Part, number> = { melody: 72, piano: 60, bass: 40 };
const RANGE = (midi: number) => Math.min(96, Math.max(28, midi));

export function createSheet(container: HTMLElement, toolbar: HTMLElement, options: SheetOptions) {
  // A lead sheet shows the melody; chords and bass can be added.
  const shown = new Set<Part>(["melody"]);
  let chorus = 1;
  let cursor: Cursor | undefined;
  let length = 12;
  let dotted = false;
  let triplet = false;
  let sounding = -1;
  const undo: string[] = [];
  /** Bars on the page, by form bar, to mark the sounding one. */
  let marks = new Map<number, HTMLElement>();
  let generation = 0;

  const ticks = () => (triplet ? (length >= 12 ? (length * 2) / 3 : 4) : dotted && length < 48 ? length * 1.5 : length);
  /** Length of a bar in ticks. */
  const size = (formBar: number) => options.meter(formBar).beats * TICKS;
  const parts = () => (["melody", "piano", "bass"] as Part[]).filter((p) => shown.has(p));
  const barsShown = () => {
    const n = options.form().length;
    const bars = Array.from({ length: n }, (_, i) => i + 1);
    if (options.hasPickup()) bars.unshift(0);
    if (chorus === options.choruses()) bars.push(n + 1);
    return bars;
  };
  const chordsOf = (formBar: number) =>
    formBar > options.form().length ? [options.ending()] : options.form()[Math.max(1, formBar) - 1];

  // --- drawing --------------------------------------------------------------

  async function render() {
    const run = ++generation;
    chorus = Math.min(chorus, options.choruses());
    const bars = barsShown();
    const scale = options.zoom();
    // Engraved at this width and then magnified.
    const width = Math.max(320, ((container.clientWidth || 960) - 24) / scale);
    const perLine = width < 600 ? 2 : 4;
    const lines: HTMLElement[] = [];
    const nextMarks = new Map<number, HTMLElement>();
    if (parts().length === 0) return container.replaceChildren();

    for (let at = 0; at < bars.length; at += perLine) {
      const here = bars.slice(at, at + perLine);
      const line = document.createElement("div");
      line.className = "line";
      const ink = document.createElement("div");
      line.append(ink);
      const drawn = await engraveLine(
        ink,
        here.map((formBar): BarToDraw => ({
          meter: options.meter(formBar),
          showMeter: formBar === bars[0] || options.meter(formBar).sig !== options.meter(bars[bars.indexOf(formBar) - 1]).sig,
          end: formBar === bars[bars.length - 1] ? "final" : formBar > 0 && formBar % 8 === 0 ? "double" : undefined,
          label: formBar === 0 ? "pickup" : formBar > options.form().length ? "end" : `${formBar}${parts().some((p) => options.isEdited(p, chorus, formBar) && p !== "melody") ? " · corrected" : ""}`,
          // The pickup is played before the form; it has no chord of its own.
          chords: formBar === 0 ? [] : chordsOf(formBar),
          parts: Object.fromEntries(parts().map((p) => [p, figures(options.entries(p, chorus, formBar), size(formBar))])),
        })),
        parts(),
        width,
        perLine,
        options.look(),
        options.reading(),
        options.signature(),
      );
      if (run !== generation) return;
      const svg = ink.querySelector("svg")!;
      svg.setAttribute("viewBox", `0 0 ${width} ${drawn.height}`);
      svg.style.width = `${width * scale}px`;
      svg.style.height = `${drawn.height * scale}px`;
      here.forEach((formBar, i) => {
        const mark = document.createElement("div");
        mark.className = "barmark";
        mark.style.left = `${(drawn.bars[i].x0 - 6) * scale}px`;
        mark.style.width = `${(drawn.bars[i].x1 - drawn.bars[i].x0 + 6) * scale}px`;
        line.append(mark);
        nextMarks.set(formBar, mark);
      });
      showCursor(line, drawn, here);
      line.addEventListener("pointerdown", (event) => click(event, line, drawn, here));
      // A faint note head shows where a click would write.
      const ghost = document.createElement("div");
      ghost.className = "ghost";
      ghost.hidden = true;
      line.append(ghost);
      line.addEventListener("pointermove", (event) => {
        const spot = locate(event, line, drawn, here);
        ghost.hidden = !spot;
        if (!spot) return;
        const scale = options.zoom();
        ghost.style.left = `${xAt(drawn, spot.i, spot.stave.part, spot.tick) * scale}px`;
        ghost.style.top = `${(spot.stave.top + 5 * spot.step - 5) * scale}px`;
        ghost.style.width = `${12 * scale}px`;
        ghost.style.height = `${9 * scale}px`;
      });
      line.addEventListener("pointerleave", () => (ghost.hidden = true));
      lines.push(line);
    }
    const { title, composer = "", style = "" } = options.heading();
    const head = document.createElement("div");
    head.className = "sheet-head";
    for (const text of [style, title, composer]) head.append(Object.assign(document.createElement("span"), { textContent: text }));
    container.replaceChildren(head, ...lines);
    marks = nextMarks;
    marks.get(sounding)?.classList.add("now");
  }

  /** x of a tick in a drawn bar, between the notes around it. */
  function xAt(drawn: DrawnLine, i: number, part: Part, tick: number) {
    const bar = drawn.bars[i];
    const notes = bar.notes.filter((n) => n.part === part).sort((a, b) => a.tick - b.tick);
    const before = [...notes].reverse().find((n) => n.tick <= tick);
    if (!before) return bar.x0;
    const after = notes.find((n) => n.tick > tick);
    const [end, endX] = after ? [after.tick, after.x] : [bar.size, bar.x1];
    return before.x + ((tick - before.tick) / (end - before.tick)) * (endX - before.x);
  }

  function showCursor(line: HTMLElement, drawn: DrawnLine, here: number[]) {
    if (!cursor || !shown.has(cursor.part)) return;
    const i = here.indexOf(cursor.formBar);
    if (i < 0) return;
    const staves = drawn.staves.filter((s) => s.part === cursor!.part);
    const box = document.createElement("div");
    box.className = "cursor";
    const scale = options.zoom();
    box.style.left = `${(xAt(drawn, i, cursor.part, cursor.tick) - 4) * scale}px`;
    box.style.top = `${(staves[0].top - 10) * scale}px`;
    box.style.width = `${20 * scale}px`;
    box.style.height = `${(staves[staves.length - 1].top + 50 - staves[0].top) * scale}px`;
    line.append(box);
  }

  // --- editing --------------------------------------------------------------

  function change(formBar: number, part: Part, entries: BarEntry[]) {
    undo.push(options.snapshot());
    if (undo.length > 100) undo.shift();
    options.write(part, chorus, formBar, entries);
    void render();
  }

  /** Writes a note at the cursor. In the chord part it joins the chord that starts there. */
  function place(midi: number) {
    if (!cursor) return;
    const { part, formBar, tick } = cursor;
    const entries = options.entries(part, chorus, formBar);
    const there = entries.find((e) => e.tick === tick);
    const midis = there && part === "piano" ? [...there.midis, midi] : [midi];
    const next = there
      ? entries.map((e) => (e === there ? { ...e, midis: [...new Set(midis)].sort((a, b) => a - b) } : e))
      : insert(entries, { tick, ticks: ticks(), midis }, size(formBar));
    cursor.midi = midi;
    options.hear(part, midis);
    change(formBar, part, next);
  }

  function remove() {
    if (!cursor) return;
    const { part, formBar, tick, midi } = cursor;
    const entries = options.entries(part, chorus, formBar);
    const there = entryAt(entries, tick);
    if (!there) return;
    const midis = midi !== undefined && there.midis.includes(midi) ? there.midis.filter((m) => m !== midi) : [];
    cursor.tick = there.tick;
    cursor.midi = midis[midis.length - 1];
    change(formBar, part, midis.length ? entries.map((e) => (e === there ? { ...e, midis } : e)) : entries.filter((e) => e !== there));
  }

  function transpose(steps: number) {
    if (!cursor) return;
    const { part, formBar, tick } = cursor;
    const entries = options.entries(part, chorus, formBar);
    // Just after typing, the cursor waits behind the note that was written: that note is meant.
    const there = entryAt(entries, tick) ?? [...entries].reverse().find((e) => e.tick < tick);
    if (!there) return;
    const old = cursor.midi !== undefined && there.midis.includes(cursor.midi) ? cursor.midi : there.midis[there.midis.length - 1];
    const midi = RANGE(old + steps);
    const midis = [...new Set(there.midis.map((m) => (m === old ? midi : m)))].sort((a, b) => a - b);
    cursor.midi = midi;
    options.hear(part, midis);
    change(formBar, part, entries.map((e) => (e === there ? { ...e, midis } : e)));
  }

  /** Changes the length of the note at the cursor. */
  function resize() {
    if (!cursor) return;
    const { part, formBar, tick } = cursor;
    const entries = options.entries(part, chorus, formBar);
    const there = entries.find((e) => e.tick === tick);
    if (there) change(formBar, part, insert(entries, { ...there, ticks: ticks(), tie: false }, size(formBar)));
  }

  function tie() {
    if (!cursor) return;
    const { part, formBar, tick } = cursor;
    const entries = options.entries(part, chorus, formBar);
    const there = entryAt(entries, tick);
    if (part !== "melody" || !there || there.tick + there.ticks !== size(formBar)) return;
    change(formBar, part, entries.map((e) => (e === there ? { ...e, tie: !e.tie } : e)));
  }

  function step(direction: 1 | -1) {
    if (!cursor) return;
    const { part, formBar, tick } = cursor;
    const entries = options.entries(part, chorus, formBar);
    const there = entryAt(entries, tick);
    let next = direction > 0 ? (there ? there.tick + there.ticks : tick + ticks()) : tick - 1;
    const bars = barsShown();
    let bar = bars.indexOf(formBar);
    if (next >= size(formBar)) {
      if (bar === bars.length - 1) return;
      bar++;
      next = 0;
    } else if (next < 0) {
      if (bar === 0) return;
      bar--;
      next = size(bars[bar]) - 1;
    }
    const target = options.entries(part, chorus, bars[bar]);
    const hit = entryAt(target, next);
    if (direction < 0) next = hit ? hit.tick : Math.floor(next / ticks()) * ticks();
    cursor = { part, formBar: bars[bar], tick: next, midi: hit?.midis[hit.midis.length - 1] };
    void render();
  }

  /** What lies under the pointer: bar, staff, time on the grid and pitch. */
  function locate(event: PointerEvent, line: HTMLElement, drawn: DrawnLine, here: number[]) {
    const box = line.getBoundingClientRect();
    const [x, y] = [(event.clientX - box.left) / options.zoom(), (event.clientY - box.top) / options.zoom()];
    const i = drawn.bars.findIndex((b) => x >= b.x0 - 8 && x < b.x1);
    if (i < 0) return undefined;
    // The staff whose middle line is closest to the pointer.
    const stave = drawn.staves.reduce((a, b) => (Math.abs(y - (b.top + 20)) < Math.abs(y - (a.top + 20)) ? b : a));
    const notes = drawn.bars[i].notes.filter((n) => n.part === stave.part && n.clef === stave.clef);
    const near = notes.find((n) => Math.abs(x - (n.x + 5)) <= 9);
    const grid = triplet ? 4 : Math.min(length, 6);
    let tick = near?.tick ?? 0;
    if (!near) {
      for (let t = 0; t < drawn.bars[i].size; t += grid) if (xAt(drawn, i, stave.part, t) <= x) tick = t;
    }
    const step = Math.round((y - stave.top) / 5);
    const index = TOP_LINE[stave.clef] - step;
    const written = 12 * (Math.floor(index / 7) + 1) + NATURAL[((index % 7) + 7) % 7];
    const shift = options.reading();
    return { i, stave, tick, step, midi: RANGE(written - WRITTEN_SHIFT[stave.part] - (shift > 6 ? shift - 12 : shift)) };
  }

  function click(event: PointerEvent, line: HTMLElement, drawn: DrawnLine, here: number[]) {
    const spot = locate(event, line, drawn, here);
    if (!spot) return;
    const { tick, midi } = spot;
    const { part } = spot.stave;
    const formBar = here[spot.i];
    const entries = options.entries(part, chorus, formBar);

    const there = entryAt(entries, tick);
    cursor = { part, formBar, tick: there ? there.tick : tick };
    // A click on or next to a note head selects that note instead of writing a second one.
    const same = there?.midis.find((m) => Math.abs(m - midi) <= 1);
    if (there && same !== undefined) {
      cursor.midi = same;
      options.hear(part, [same]);
      void render();
    } else if (there && part !== "piano") {
      cursor.midi = midi;
      options.hear(part, [midi]);
      change(formBar, part, entries.map((e) => (e === there ? { ...e, midis: [midi] } : e)));
    } else place(midi);
  }

  // --- toolbar and keys -----------------------------------------------------

  const element = (tag: string, text = "", className = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    return node;
  };
  const button = (text: string, label: string, act: () => void, pressed?: () => boolean) => {
    const b = element("button", text) as HTMLButtonElement;
    b.title = label;
    b.setAttribute("aria-label", label);
    if (pressed) b.setAttribute("aria-pressed", String(pressed()));
    b.addEventListener("click", () => {
      act();
      renderToolbar();
    });
    return b;
  };

  function setLength(ticksOfValue: number) {
    length = ticksOfValue;
    if (length === 48) dotted = triplet = false;
    resize();
  }

  const commands = {
    remove,
    undo() {
      const last = undo.pop();
      if (last === undefined) return;
      options.load(last);
      void render();
    },
    restore() {
      if (!cursor || cursor.part === "melody") return;
      undo.push(options.snapshot());
      options.restore(cursor.part, chorus, cursor.formBar);
      void render();
    },
  };

  function renderToolbar() {
    const names = ["1/16", "1/8", "1/4", "1/2", "1/1"];
    toolbar.replaceChildren(
      ...LENGTHS.map((l, i) => button(names[i], `Note length ${names[i]} (key ${i + 1})`, () => setLength(l), () => length === l)),
      button("dot", "Dotted (key .)", () => ((dotted = !dotted), (triplet = false), resize()), () => dotted),
      button("triplet", "Triplet (key t)", () => ((triplet = !triplet), (dotted = false), resize()), () => triplet),
      button("tie", "Tie into the next bar, melody only (key l)", tie),
      button("↓", "Half step down (arrow down)", () => transpose(-1)),
      button("↑", "Half step up (arrow up)", () => transpose(1)),
      button("8↓", "Octave down (Shift + arrow down)", () => transpose(-12)),
      button("8↑", "Octave up (Shift + arrow up)", () => transpose(12)),
      button("delete", "Delete (Backspace)", commands.remove),
      button("undo", "Undo (Cmd or Ctrl + Z)", commands.undo),
      button("restore bar", "Give the selected bar of chords or bass back to the band", commands.restore),
    );
  }

  /** Handles a key while the view is shown; returns false if it is not one of ours. */
  function key(event: KeyboardEvent, playing: boolean): boolean {
    const k = event.key.toLowerCase();
    if (event.metaKey || event.ctrlKey) {
      if (k !== "z") return false;
      commands.undo();
      return true;
    }
    if (event.altKey) return false;
    const value = "12345".indexOf(k);
    if (value >= 0) setLength(LENGTHS[value]);
    else if (k === ".") ((dotted = !dotted), (triplet = false), resize());
    else if (k === "t") ((triplet = !triplet), (dotted = false), resize());
    else if (!cursor) return false;
    else if (k === "l") tie();
    else if (k === "arrowup") transpose(event.shiftKey ? 12 : 1);
    else if (k === "arrowdown") transpose(event.shiftKey ? -12 : -1);
    else if (k === "arrowright") step(1);
    else if (k === "arrowleft") step(-1);
    else if (k === "backspace" || k === "delete") remove();
    else if (k === "r") (remove(), step(1));
    // While playing, the letters keep their meaning as listening marks.
    else if (!playing && k.length === 1 && LETTERS.includes(k)) {
      const pitch = NATURAL[LETTERS.indexOf(k)];
      const entries = options.entries(cursor.part, chorus, cursor.formBar);
      const near = cursor.midi ?? [...entries].reverse().find((e) => e.tick <= cursor!.tick)?.midis.at(-1) ?? HOME[cursor.part];
      const midi = RANGE(pitch + 12 * Math.round((near - pitch) / 12));
      // Typing a single line replaces what is there and moves on.
      if (cursor.part !== "piano") {
        const next = insert(entries, { tick: cursor.tick, ticks: ticks(), midis: [midi] }, size(cursor.formBar));
        options.hear(cursor.part, [midi]);
        cursor.midi = midi;
        change(cursor.formBar, cursor.part, next);
        const written = next.find((e) => e.tick === cursor!.tick);
        if (written && written.tick + written.ticks < size(cursor.formBar)) cursor.tick = written.tick + written.ticks;
        else {
          const bars = barsShown();
          const bar = bars.indexOf(cursor.formBar);
          if (bar < bars.length - 1) cursor = { ...cursor, formBar: bars[bar + 1], tick: 0 };
        }
        void render();
      } else place(midi);
    } else return false;
    renderToolbar();
    return true;
  }

  renderToolbar();
  /** Notes of the other editor go through the same undo. */
  const remember = () => {
    undo.push(options.snapshot());
    if (undo.length > 100) undo.shift();
  };
  let lastWidth = 0;
  new ResizeObserver(() => {
    if (container.clientWidth && Math.abs(container.clientWidth - lastWidth) > 8) {
      lastWidth = container.clientWidth;
      void render();
    }
  }).observe(container);

  return {
    render,
    key,
    remember,
    undo: commands.undo,
    bars: barsShown,
    chordsOf,
    shows: (part: Part) => shown.has(part),
    showPart(part: Part, on: boolean) {
      if (on) shown.add(part);
      else shown.delete(part);
      void render();
    },
    chorus: () => chorus,
    showChorus(next: number) {
      if (next !== chorus) cursor = undefined;
      chorus = next;
      void render();
    },
    /** Marks the sounding bar; -1 for none. */
    setSounding(formBar: number) {
      marks.get(sounding)?.classList.remove("now");
      sounding = formBar;
      const mark = marks.get(sounding);
      mark?.classList.add("now");
      return mark;
    },
    /** Forgets cursor and undo, for another piece. */
    reset() {
      cursor = undefined;
      undo.length = 0;
      chorus = 1;
    },
  };
}
