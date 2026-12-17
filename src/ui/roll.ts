// The note editor: one part of one chorus on a grid of pitches against time.
// Notes are drawn by dragging, moved by dragging them and stretched at their
// right end. Changes are written back bar by bar.

import { insert, TICKS } from "../engine/score";
import type { Meter } from "../engine/meter";
import type { BarEntry, Part } from "../engine/score";
import { chordBeats } from "../engine/meter";
import { barSymbols } from "./symbols";

export interface RollOptions {
  form(): string[][];
  chordsOf(formBar: number): string[];
  bars(): number[];
  entries(part: Part, formBar: number): BarEntry[];
  /** Writes several bars as one step of undo. */
  write(part: Part, bars: Map<number, BarEntry[]>): void;
  hear(part: Part, midis: number[]): void;
  meter(formBar: number): Meter;
}

interface Note {
  /** Ticks from the first bar shown. */
  start: number;
  ticks: number;
  midi: number;
}

const RANGE: Record<Part, [number, number]> = { melody: [55, 86], piano: [43, 84], bass: [28, 55] };
const ROW = 12;
const TICK_PX = 3.5;
const KEYS = 44;
const HEAD = 22;
const NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const NS = "http://www.w3.org/2000/svg";

export function createRoll(container: HTMLElement, options: RollOptions) {
  let part: Part = "melody";
  let grid = 6;
  let selected: { start: number; midi: number } | undefined;
  let sounding = -1;
  let marker: SVGRectElement | undefined;

  const size = (formBar: number) => options.meter(formBar).beats * TICKS;
  /** Where each shown bar starts, in ticks, and the end of the last. */
  const offsets = () => options.bars().reduce((all, formBar) => [...all, all[all.length - 1] + size(formBar)], [0]);
  const barOf = (starts: number[], tick: number) => starts.slice(1, -1).filter((at) => at <= tick).length;

  const notes = (starts = offsets()): Note[] =>
    options.bars().flatMap((formBar, i) =>
      options.entries(part, formBar).flatMap((e) => e.midis.map((midi) => ({ start: starts[i] + e.tick, ticks: e.ticks, midi }))),
    );

  /** Writes the changed notes back into the bars they touch. */
  function commit(remove: Note | undefined, add: Note | undefined) {
    const bars = options.bars();
    const starts = offsets();
    const changed = new Map<number, BarEntry[]>();
    const get = (i: number) => changed.get(bars[i]) ?? options.entries(part, bars[i]);
    if (remove) {
      const i = barOf(starts, remove.start);
      const tick = remove.start - starts[i];
      changed.set(
        bars[i],
        get(i).flatMap((e) => {
          if (e.tick !== tick) return [e];
          const midis = e.midis.filter((m) => m !== remove.midi);
          return midis.length ? [{ ...e, midis }] : [];
        }),
      );
    }
    if (add) {
      let { start, ticks } = add;
      // A note over the bar line is cut there; the melody ties the two halves.
      while (ticks > 0 && start < starts[bars.length]) {
        const i = barOf(starts, start);
        const tick = start - starts[i];
        const length = Math.min(ticks, size(bars[i]) - tick);
        const there = get(i).find((e) => e.tick === tick);
        const midis = part === "piano" && there ? [...new Set([...there.midis, add.midi])].sort((a, b) => a - b) : [add.midi];
        const tie = part === "melody" && ticks > length;
        changed.set(bars[i], insert(get(i), { tick, ticks: length, midis, ...(tie ? { tie } : {}) }, size(bars[i])));
        start += length;
        ticks -= length;
      }
    }
    options.write(part, changed);
    render();
  }

  function render() {
    const bars = options.bars();
    const [low, high] = RANGE[part];
    const starts = offsets();
    const all = notes(starts);
    const top = Math.max(high, ...all.map((n) => n.midi));
    const bottom = Math.min(low, ...all.map((n) => n.midi));
    const width = starts[bars.length] * TICK_PX;
    const height = (top - bottom + 1) * ROW;
    const x = (tick: number) => tick * TICK_PX;
    const y = (midi: number) => (top - midi) * ROW;

    const make = (parent: Element, tag: string, attributes: Record<string, string | number>, text = "") => {
      const node = document.createElementNS(NS, tag);
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
      if (text) node.textContent = text;
      parent.append(node);
      return node;
    };
    const svg = (w: number, h: number, className: string) => {
      const node = document.createElementNS(NS, "svg");
      node.setAttribute("width", String(w));
      node.setAttribute("height", String(h));
      node.setAttribute("class", className);
      return node;
    };

    // Keys at the left, chord symbols above; both stay in sight while scrolling.
    const keys = svg(KEYS, height, "roll-keys");
    const head = svg(width, HEAD, "roll-head");
    const field = svg(width, height, "roll-field");
    for (let midi = bottom; midi <= top; midi++) {
      const black = [1, 3, 6, 8, 10].includes(midi % 12);
      make(keys, "rect", { x: 0, y: y(midi), width: KEYS, height: ROW, class: black ? "key black" : "key" });
      if (midi % 12 === 0) make(keys, "text", { x: KEYS - 4, y: y(midi) + ROW - 2, "text-anchor": "end", class: "key-name" }, `C${midi / 12 - 1}`);
      if (black) make(field, "rect", { x: 0, y: y(midi), width, height: ROW, class: "shade" });
      make(field, "rect", { x: 0, y: y(midi) + ROW - 0.5, width, height: midi % 12 === 0 ? 1 : 0.5, class: "rule-line" });
    }
    marker = make(field, "rect", { x: -999, y: 0, width: 0, height, class: "roll-now" }) as SVGRectElement;
    bars.forEach((formBar, i) => {
      for (let tick = 0; tick < size(formBar); tick += grid) {
        const beat = tick % TICKS === 0;
        make(field, "rect", { x: x(starts[i] + tick), y: 0, width: tick === 0 ? 2 : beat ? 1 : 0.5, height, class: beat ? "beat-line" : "rule-line" });
      }
      const label = formBar === 0 ? "pickup" : formBar > options.form().length ? "end" : String(formBar);
      make(head, "text", { x: x(starts[i]) + 4, y: 15, class: "bar-name" }, label);
      const chords = formBar === 0 ? [] : options.chordsOf(formBar);
      const beats = formBar === 0 ? [] : chordBeats(options.meter(formBar), chords.length);
      barSymbols(chords).forEach((symbol, c) => make(head, "text", { x: x(starts[i] + beats[c] * TICKS) + 32, y: 15, class: "chord-name" }, symbol));
    });

    const draw = (note: Note, className: string) => {
      const g = make(field, "g", { class: className });
      const rect = make(g, "rect", { x: x(note.start) + 0.5, y: y(note.midi) + 1, width: Math.max(4, x(note.ticks) - 1.5), height: ROW - 2, rx: 2 });
      if (x(note.ticks) > 24) make(g, "text", { x: x(note.start) + 4, y: y(note.midi) + ROW - 3 }, NAMES[note.midi % 12]);
      return { g, rect };
    };
    for (const note of all) {
      const chosen = selected?.start === note.start && selected.midi === note.midi;
      draw(note, chosen ? "note selected" : "note");
    }
    const ghost = draw({ start: 0, ticks: grid, midi: top }, "note ghost");
    ghost.g.style.display = "none";

    // --- dragging -----------------------------------------------------------
    const at = (event: PointerEvent) => {
      const box = field.getBoundingClientRect();
      const tick = Math.min(width / TICK_PX - 1, Math.max(0, (event.clientX - box.left) / TICK_PX));
      const midi = top - Math.min(top - bottom, Math.max(0, Math.floor((event.clientY - box.top) / ROW)));
      return { tick, midi };
    };
    const show = (note: Note) => {
      ghost.g.style.display = "";
      ghost.g.replaceChildren(ghost.rect);
      ghost.rect.setAttribute("x", String(x(note.start)));
      ghost.rect.setAttribute("y", String(y(note.midi) + 1));
      ghost.rect.setAttribute("width", String(x(note.ticks)));
    };
    let drag: { mode: "draw" | "move" | "stretch"; old?: Note; offset: number; next: Note; moved: boolean } | undefined;
    const under = (tick: number, midi: number) => all.find((n) => n.midi === midi && tick >= n.start && tick < n.start + n.ticks);
    const down = (t: number) => Math.floor(t / grid) * grid;

    field.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const { tick, midi } = at(event);
      const note = under(tick, midi);
      if (note) {
        const edge = x(note.start + note.ticks - tick) < 8;
        drag = { mode: edge ? "stretch" : "move", old: note, offset: tick - note.start, next: { ...note }, moved: false };
        selected = { start: note.start, midi: note.midi };
        options.hear(part, [note.midi]);
      } else {
        drag = { mode: "draw", offset: 0, next: { start: down(tick), ticks: grid, midi }, moved: false };
        options.hear(part, [midi]);
      }
      field.setPointerCapture(event.pointerId);
      show(drag.next);
    });
    field.addEventListener("pointermove", (event) => {
      const { tick, midi } = at(event);
      if (!drag) {
        const note = under(tick, midi);
        field.style.cursor = note ? (x(note.start + note.ticks - tick) < 8 ? "ew-resize" : "grab") : "crosshair";
        if (note) ghost.g.style.display = "none";
        else show({ start: down(tick), ticks: grid, midi });
        return;
      }
      const before = drag.next;
      if (drag.mode === "move") drag.next = { ...drag.old!, start: Math.max(0, down(tick - drag.offset + grid / 2)), midi };
      else {
        const start = drag.next.start;
        drag.next = { ...drag.next, ticks: Math.max(grid, Math.ceil((tick - start) / grid) * grid) };
      }
      if (drag.next.midi !== before.midi) options.hear(part, [drag.next.midi]);
      drag.moved ||= drag.next.start !== before.start || drag.next.midi !== before.midi || drag.next.ticks !== before.ticks;
      show(drag.next);
    });
    field.addEventListener("pointerup", () => {
      if (!drag) return;
      const { mode, old, next, moved } = drag;
      drag = undefined;
      if (mode !== "draw" && !moved) return render();
      selected = { start: next.start, midi: next.midi };
      commit(old, next);
    });
    field.addEventListener("pointerleave", () => {
      if (!drag) ghost.g.style.display = "none";
    });
    field.addEventListener("dblclick", (event) => {
      const { tick, midi } = at(event as PointerEvent);
      const note = under(tick, midi);
      if (note) commit(note, undefined);
    });

    const scroll = container.firstElementChild as HTMLElement | null;
    const [left, upper] = [scroll?.scrollLeft ?? 0, scroll?.scrollTop];
    const view = document.createElement("div");
    view.className = "roll-scroll";
    const corner = document.createElement("div");
    corner.className = "roll-corner";
    view.append(corner, head, keys, field);
    container.replaceChildren(view);
    view.scrollLeft = left;
    // The first time, the middle of the notes is brought into view.
    const middle = all.length ? all.reduce((sum, n) => sum + n.midi, 0) / all.length : (top + bottom) / 2;
    view.scrollTop = upper ?? Math.max(0, y(middle) - 160);
    setSounding(sounding);
  }

  function setSounding(formBar: number) {
    sounding = formBar;
    const i = options.bars().indexOf(formBar);
    const starts = offsets();
    const at = i < 0 ? -999 : starts[i] * TICK_PX;
    const width = i < 0 ? 0 : (starts[i + 1] - starts[i]) * TICK_PX;
    marker?.setAttribute("x", String(at));
    marker?.setAttribute("width", String(width));
    const view = container.firstElementChild as HTMLElement | null;
    if (i >= 0 && view && (at < view.scrollLeft || at > view.scrollLeft + view.clientWidth - width - KEYS)) view.scrollLeft = at;
  }

  return {
    render,
    setSounding,
    setPart(next: Part) {
      part = next;
      selected = undefined;
      container.replaceChildren();
      render();
    },
    part: () => part,
    setGrid(next: number) {
      grid = next;
      render();
    },
    /** Delete and arrow keys act on the selected note; returns false for others. */
    key(event: KeyboardEvent): boolean {
      const note = selected && notes().find((n) => n.start === selected!.start && n.midi === selected!.midi);
      if (!note) return false;
      const by: Record<string, Partial<Note>> = {
        ArrowUp: { midi: note.midi + (event.shiftKey ? 12 : 1) },
        ArrowDown: { midi: note.midi - (event.shiftKey ? 12 : 1) },
        ArrowLeft: { start: Math.max(0, note.start - grid) },
        ArrowRight: { start: note.start + grid },
      };
      if (event.key === "Backspace" || event.key === "Delete") {
        selected = undefined;
        commit(note, undefined);
      } else if (by[event.key]) {
        const next = { ...note, ...by[event.key] };
        selected = { start: next.start, midi: next.midi };
        options.hear(part, [next.midi]);
        commit(note, next);
      } else return false;
      return true;
    },
  };
}
