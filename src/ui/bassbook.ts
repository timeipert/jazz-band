// Bass patterns view: lets the user inspect, weight, isolate, and write
// custom degree-based basslines for every non-walking style (Funk, Bossa,
// Samba, Afro-Cuban, Two-feel, Ballad), with faithful-first evolution & fills.

import { bassStaff, OVER_CHORDS, patternSpec } from "./bassStaff";
import type { StaffView } from "./bassStaff";
import { createTreePanel } from "./bassTree";
import type { TreeView } from "./bassTree";
import { PHRASINGS } from "../engine/bassPhrasing";
import type { Phrasing } from "../engine/bassPhrasing";
import type { Articulation } from "../engine/types";
import {
  ARTICULATIONS,
  BASS_DEGREES,
  MAX_PATTERN_BARS,
  convertGrid,
  patternsOfStyle,
  stepsPerBarOf,
} from "../engine/bassPatterns";
import type {
  BassDegree,
  BassEvolution,
  BassPattern,
  BassPatternSettings,
  BassPatternStyle,
  BassStep,
} from "../engine/bassPatterns";

const STYLES: { id: BassPatternStyle; name: string }[] = [
  { id: "funk", name: "Jazz-Funk" },
  { id: "bossa", name: "Bossa nova" },
  { id: "samba", name: "Samba" },
  { id: "afro", name: "Afro-Cuban" },
  { id: "halftime", name: "Two-feel" },
  { id: "ballad", name: "Ballad" },
];

const EVOLUTION_OPTIONS: { value: BassEvolution; label: string; title: string }[] = [
  { value: "exact-then-vary", label: "Exact first, then vary & fill", title: "Plays the pattern faithfully in Chorus 1, then varies and adds fills" },
  { value: "strict", label: "Strict (exact pattern)", title: "Always plays the written pattern without fills or octave pops" },
  { value: "free", label: "Free (vary from bar 1)", title: "Varies and adds fills right away according to the Style curves" },
];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

function stepLabel(step: number, perBar: number): string {
  const local = step % perBar;
  if (perBar === 8) return local % 2 === 0 ? String(local / 2 + 1) : "+";
  const beat = Math.floor(local / 4) + 1;
  const sub = local % 4;
  return sub === 0 ? String(beat) : sub === 2 ? "+" : "";
}

/** The cells of one bar (or of the pickup) of a pattern, as a row. */
function barRow(
  notes: BassStep[],
  from: number,
  count: number,
  perBar: number,
  editable: boolean,
  onCell?: (step: number) => void,
  extra = "",
): HTMLElement {
  const grid = el("div", `bass-grid${editable ? " editable" : ""}${extra}`);
  grid.style.gridTemplateColumns = `repeat(${count}, 1fr)`;
  grid.style.setProperty("--pickup", String(count));
  for (let k = 0; k < count; k++) {
    const i = from + k;
    const cell = editable ? el("button") : el("span");
    if (cell instanceof HTMLButtonElement) cell.type = "button";
    const hit = notes.find((n) => n.step === i);
    const held = notes.find((n) => i > n.step && i < n.step + n.len);
    if (hit) {
      cell.className = hit.degree === "x" ? "on ghost" : "on";
      cell.textContent = hit.degree;
      if (hit.accent) cell.classList.add("accent");
      if (hit.octave === -1) cell.dataset.oct = "low";
      else if (hit.octave === 1) cell.dataset.oct = "high";
    } else if (held) {
      cell.className = "held";
    } else {
      cell.textContent = stepLabel(((i % perBar) + perBar) % perBar, perBar);
    }
    if (k > 0 && i % (perBar / 4) === 0) cell.classList.add("beat");
    if (onCell) cell.addEventListener("click", () => onCell(i));
    grid.append(cell);
  }
  return grid;
}

function patternPicture(pattern: BassPattern): HTMLElement {
  const wrap = el("div", "bass-bars");
  const pickup = pattern.pickup ?? 0;
  if (pickup > 0) {
    const lead = barRow(pattern.notes, -pickup, pickup, pattern.stepsPerBar, false, undefined, " pickup");
    lead.title = "Pickup before bar 1";
    wrap.append(lead);
  }
  for (let bar = 0; bar < pattern.bars; bar++) {
    wrap.append(barRow(pattern.notes, bar * pattern.stepsPerBar, pattern.stepsPerBar, pattern.stepsPerBar, false));
  }
  return wrap;
}

/** The rows of the piano roll: the interval above the root, in the middle octave and an octave below. */
interface RollRow {
  degree: BassDegree;
  octave: -1 | 0;
  /** Follows the chord: the third, fifth and seventh this chord has. */
  chordTone: boolean;
}
const ART_BUTTONS: [Articulation | undefined, string, string][] = [
  [undefined, "Normal", "As the phrasing decides"],
  ["stac", "Staccato", "Cut short"],
  ["ten", "Tenuto", "Held to the next note"],
  ["ghost", "Ghost", "Soft, short and dull, with its pitch"],
  ["dead", "Dead", "A muted click"],
  ["slide", "Slide", "Slid into from a semitone below"],
  ["slap", "Slap", "Thumb slap: a short, hard stroke of the thumb on the low strings"],
  ["pop", "Pop", "Pulled with the finger: bright and snapping, on the high strings"],
];
const ART_MARK: Record<Articulation, string> = { stac: "·", ten: "–", ghost: "g", dead: "×", slide: "↗", pop: "p", slap: "s" };

const ROLL_DEGREES: BassDegree[] = ["8", "7", "b7", "6", "b6", "5", "#4", "4", "3", "M3", "b3", "2", "b2", "1"];
const ROLL_ROWS: RollRow[] = [
  ...ROLL_DEGREES.map((degree) => ({ degree, octave: 0 as const, chordTone: ["3", "5", "b7", "1", "8"].includes(degree) })),
  ...ROLL_DEGREES.filter((d) => d !== "8").map((degree) => ({ degree, octave: -1 as const, chordTone: ["3", "5", "b7", "1"].includes(degree) })),
  { degree: "x" as BassDegree, octave: 0 as const, chordTone: false },
];
const rowOf = (n: BassStep): number => {
  if (n.degree === "x") return ROLL_ROWS.length - 1;
  const octave = (n.octave ?? 0) < 0 ? -1 : 0;
  const found = ROLL_ROWS.findIndex((r) => r.degree === n.degree && r.octave === octave);
  // Notes written an octave higher sit in the middle band; the roll cannot show them apart.
  return found >= 0 ? found : ROLL_ROWS.findIndex((r) => r.degree === n.degree && r.octave === 0);
};

export function createBassbook(
  container: HTMLElement,
  settings: BassPatternSettings,
  onChange: () => void,
  onPreview?: (pattern: BassPattern) => void,
  getSongChords?: () => string[],
) {
  let style: BassPatternStyle = "funk";
  let draftBars = 2;
  let draftGrid: 8 | 16 = stepsPerBarOf("funk");
  let draftPickup = 0;
  let draftLen = 2;
  let draftAccent = false;
  let draftArt: Articulation | undefined;
  let draftDegree: BassDegree = "1";
  let draftOctave: -1 | 0 | 1 = 0;
  let draft: BassStep[] = [];
  let draftName = "";
  const treeView: TreeView = { patternId: "", runs: 4, seed: 1, strength: 0.8 };
  /** Patterns are shown as notation; the grid of steps is the other way to look at them. */
  let look: "staff" | "grid" = "staff";
  const staffView: StaffView = { tab: false, over: getSongChords ? "song" : "C7" };
  const picture = (pattern: BassPattern): HTMLElement => {
    if (look === "grid") return patternPicture(pattern);
    const wrap = el("div", "bass-picture");
    wrap.append(bassStaff(patternSpec(pattern, staffView)));
    return wrap;
  };

  const weightOf = (p: BassPattern) => settings.weights[p.id] ?? 1;
  const all = () => patternsOfStyle(settings, style);

  function changed() {
    render();
    onChange();
  }

  function loadIntoDraft(pattern: BassPattern) {
    style = pattern.style;
    draftBars = pattern.bars;
    draftGrid = pattern.stepsPerBar;
    draftPickup = pattern.pickup ?? 0;
    draftName = `${pattern.name} (custom)`;
    draft = pattern.notes.map((n) => ({ ...n }));
    render();
  }

  function row(pattern: BassPattern) {
    const line = el("div", "bass-pattern");
    line.classList.toggle("off", weightOf(pattern) === 0);

    const hear = el("button", "", "▶");
    hear.type = "button";
    hear.title = "Hear this pattern over the first bars of the current song";
    hear.disabled = !onPreview;
    hear.addEventListener("click", () => onPreview?.(pattern));

    const select = el("select");
    select.setAttribute("aria-label", `How often: ${pattern.name}`);
    for (const [value, label] of [[0, "never"], [0.4, "rarely"], [1, "normal"], [3, "often"]] as const) {
      select.add(new Option(label, String(value)));
    }
    select.value = String(weightOf(pattern));
    select.addEventListener("change", () => {
      settings.weights[pattern.id] = Number(select.value);
      changed();
    });

    const alone = el("button", "", "only");
    alone.type = "button";
    alone.title = "Play only this bass pattern for this style";
    alone.addEventListener("click", () => {
      for (const p of all()) settings.weights[p.id] = p.id === pattern.id ? 1 : 0;
      changed();
    });

    const edit = el("button", "", "edit");
    edit.type = "button";
    edit.title = "Load into editor to customize";
    edit.addEventListener("click", () => loadIntoDraft(pattern));

    const actions = el("div", "bass-actions");
    actions.append(hear, select, alone, edit);
    if (settings.own.includes(pattern)) {
      const remove = el("button", "", "delete");
      remove.type = "button";
      remove.addEventListener("click", () => {
        settings.own.splice(settings.own.indexOf(pattern), 1);
        delete settings.weights[pattern.id];
        changed();
      });
      actions.append(remove);
    }

    line.append(el("span", "figure-name", pattern.name), picture(pattern), actions);
    return line;
  }

  function editor() {
    const box = el("div", "bass-editor");
    const perBar = draftGrid;
    const total = draftBars * perBar;

    const choose = (label: string, values: readonly [string, string][], current: string, set: (v: string) => void) => {
      const wrap = el("label", "bass-choice");
      wrap.append(`${label} `);
      const select = el("select");
      for (const [value, text] of values) select.add(new Option(text, value));
      select.value = current;
      select.addEventListener("change", () => set(select.value));
      wrap.append(select);
      return wrap;
    };

    const setup = el("div", "controls");
    setup.append(
      choose(
        "Length",
        Array.from({ length: MAX_PATTERN_BARS }, (_, i) => [String(i + 1), `${i + 1} ${i ? "bars" : "bar"}`] as [string, string]),
        String(draftBars),
        (v) => {
          draftBars = Number(v);
          draft = draft.filter((n) => n.step < draftBars * perBar);
          render();
        },
      ),
      choose("Grid", [["8", "eighths"], ["16", "sixteenths"]], String(draftGrid), (v) => {
        const to = Number(v) as 8 | 16;
        draft = convertGrid(draft, draftGrid, to);
        draftPickup = Math.min(to, Math.round((draftPickup * to) / draftGrid));
        draftGrid = to;
        render();
      }),
      choose(
        "Pickup",
        Array.from({ length: perBar + 1 }, (_, i) => [String(i), i === 0 ? "none" : `${i} step${i > 1 ? "s" : ""}`] as [string, string]),
        String(draftPickup),
        (v) => {
          draftPickup = Number(v);
          draft = draft.filter((n) => n.step >= -draftPickup);
          render();
        },
      ),
    );
    const accent = el("button", "deg-btn", "Accent");
    accent.type = "button";
    accent.classList.toggle("active", draftAccent);
    accent.title = "New notes are played harder, and the variations leave them alone. Right-click a note to toggle its accent.";
    accent.addEventListener("click", () => {
      draftAccent = !draftAccent;
      render();
    });
    setup.append(accent);
    const artBox = el("div", "controls");
    artBox.append(el("span", "hint", "Play as:"));
    for (const [art, label, title] of ART_BUTTONS) {
      const btn = el("button", "deg-btn", label);
      btn.type = "button";
      btn.title = title;
      btn.classList.toggle("active", draftArt === art);
      btn.addEventListener("click", () => {
        draftArt = art;
        render();
      });
      artBox.append(btn);
    }
    artBox.append(el("span", "hint", "Shift-click a note to apply it to that note."));

    // --- the roll: steps across, intervals above the root down the side ---
    const columns = draftPickup + total;
    const stepOf = (col: number) => col - draftPickup;
    const colOf = (step: number) => step + draftPickup;
    const roll = el("div", "broll");
    roll.style.gridTemplateColumns = `3.4rem repeat(${columns}, minmax(${perBar === 16 ? 14 : 22}px, 1fr))`;
    roll.style.gridTemplateRows = `1.3rem repeat(${ROLL_ROWS.length}, 1.05rem)`;

    roll.append(el("span", "broll-corner"));
    for (let c = 0; c < columns; c++) {
      const step = stepOf(c);
      const local = ((step % perBar) + perBar) % perBar;
      const head = el("span", "broll-head");
      head.style.gridColumn = String(c + 2);
      head.style.gridRow = "1";
      head.textContent = local === 0 ? (step < 0 ? "↱" : String(step / perBar + 1)) : local % (perBar / 4) === 0 ? String(local / (perBar / 4) + 1) : "";
      if (local === 0) head.classList.add("bar");
      if (step === 0 && draftPickup > 0) head.classList.add("start");
      roll.append(head);
    }
    ROLL_ROWS.forEach((row, r) => {
      const label = el("span", "broll-label", row.degree === "x" ? "ghost" : row.degree + (row.octave < 0 ? "↓" : ""));
      label.style.gridRow = String(r + 2);
      label.style.gridColumn = "1";
      label.classList.toggle("chord", row.chordTone);
      label.title = row.chordTone && row.degree !== "1" && row.degree !== "8" ? "Follows the chord: the third, fifth or seventh it has" : row.octave < 0 ? "An octave below the root" : "";
      if (row.octave < 0 && row.degree === "1") label.classList.add("band");
      if (row.degree === "x") label.classList.add("band");
      roll.append(label);
      for (let c = 0; c < columns; c++) {
        const step = stepOf(c);
        const local = ((step % perBar) + perBar) % perBar;
        const cell = el("span", "broll-cell");
        cell.style.gridColumn = String(c + 2);
        cell.style.gridRow = String(r + 2);
        cell.dataset.col = String(c);
        cell.dataset.row = String(r);
        if (local === 0) cell.classList.add("bar");
        else if (local % (perBar / 4) === 0) cell.classList.add("beat");
        if (step === 0 && draftPickup > 0) cell.classList.add("start");
        if (row.chordTone) cell.classList.add("chord");
        roll.append(cell);
      }
    });
    for (const n of draft) {
      const note = el("span", `broll-note${n.degree === "x" ? " ghost" : ""}${n.accent ? " accent" : ""}`);
      note.style.gridRow = String(rowOf(n) + 2);
      note.style.gridColumn = `${colOf(n.step) + 2} / span ${n.len}`;
      note.textContent = (n.degree === "x" ? "" : n.degree) + (n.art ? ` ${ART_MARK[n.art]}` : "");
      if (n.art) note.dataset.art = n.art;
      roll.append(note);
    }
    const sketch = el("span", "broll-note sketch");
    sketch.hidden = true;
    roll.append(sketch);

    const commit = (step: number, row: number, len: number) => {
      const r = ROLL_ROWS[row];
      // The note before this one ends where it begins; a note is cut off where the next one starts.
      for (const n of draft) if (n.step < step && n.step + n.len > step) n.len = step - n.step;
      draft = draft.filter((n) => n.step !== step);
      draft.push({
        step,
        len,
        degree: r.degree,
        ...(r.octave !== 0 ? { octave: r.octave } : {}),
        ...(draftAccent && r.degree !== "x" ? { accent: true } : {}),
        ...(draftArt ? { art: draftArt } : {}),
      });
      draft.sort((a, b) => a.step - b.step);
      draft.forEach((n, k) => {
        const next = draft[k + 1];
        const end = next ? next.step : total;
        n.len = Math.max(1, Math.min(n.len, n.step < 0 ? Math.min(end, 0) - n.step : end - n.step));
      });
      render();
    };
    const noteAt = (step: number) => draft.find((n) => step >= n.step && step < n.step + n.len);

    let press: { col: number; row: number; moved: boolean; len: number } | undefined;
    const cellAt = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y);
      return hit instanceof HTMLElement && hit.classList.contains("broll-cell") ? hit : undefined;
    };
    roll.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      if (event.shiftKey && event.target instanceof HTMLElement && event.target.classList.contains("broll-cell")) {
        const there = noteAt(stepOf(Number(event.target.dataset.col)));
        if (there) {
          there.art = draftArt;
          if (!draftArt) delete there.art;
          render();
        }
        return;
      }
      const cell = event.target instanceof HTMLElement && event.target.classList.contains("broll-cell") ? event.target : undefined;
      if (!cell) return;
      roll.setPointerCapture(event.pointerId);
      press = { col: Number(cell.dataset.col), row: Number(cell.dataset.row), moved: false, len: draftLen };
      sketch.hidden = false;
      sketch.style.gridRow = String(press.row + 2);
      sketch.style.gridColumn = `${press.col + 2} / span ${press.len}`;
    });
    roll.addEventListener("pointermove", (event) => {
      if (!press) return;
      const cell = cellAt(event.clientX, event.clientY);
      if (!cell) return;
      const col = Number(cell.dataset.col);
      const len = Math.max(1, col - press.col + 1);
      if (len !== press.len) {
        press.len = len;
        press.moved = true;
        sketch.style.gridColumn = `${press.col + 2} / span ${len}`;
      }
    });
    roll.addEventListener("pointerup", () => {
      if (!press) return;
      const { col, row, moved, len } = press;
      press = undefined;
      sketch.hidden = true;
      const step = stepOf(col);
      const there = noteAt(step);
      if (!moved && there) {
        // A click on a note takes it away, or moves it to the row clicked.
        if (rowOf(there) === row && there.step === step) {
          draft = draft.filter((n) => n !== there);
          render();
        } else if (there.step === step) commit(step, row, there.len);
        else {
          there.len = step - there.step;
          render();
        }
        return;
      }
      if (moved) draftLen = len;
      commit(step, row, len);
    });
    roll.addEventListener("pointercancel", () => {
      press = undefined;
      sketch.hidden = true;
    });
    roll.addEventListener("contextmenu", (event) => {
      const cell = event.target instanceof HTMLElement && event.target.classList.contains("broll-cell") ? event.target : undefined;
      if (!cell) return;
      event.preventDefault();
      const there = noteAt(stepOf(Number(cell.dataset.col)));
      if (there && there.degree !== "x") {
        there.accent = there.accent ? undefined : true;
        render();
      }
    });

    const scroller = el("div", "broll-scroll");
    scroller.append(roll);

    // --- actions ---
    const controls = el("div", "controls");
    const name = el("input");
    name.type = "text";
    name.placeholder = "Name this bassline …";
    name.value = draftName;
    name.addEventListener("input", () => (draftName = name.value));

    const current = (): BassPattern => ({
      id: "preview",
      name: draftName || "Preview",
      style,
      bars: draftBars,
      stepsPerBar: perBar,
      ...(draftPickup ? { pickup: draftPickup } : {}),
      notes: draft.map((n) => ({ ...n })),
    });

    // What is written so far, as notation.
    const notation = el("div", "bass-picture");
    if (draft.length) notation.append(bassStaff(patternSpec(current(), staffView)));
    else notation.append(el("p", "hint", "The notation appears here as you write."));

    const preview = el("button", "", "Preview");
    preview.type = "button";
    preview.disabled = draft.length === 0 || !onPreview;
    preview.addEventListener("click", () => onPreview?.(current()));

    const repeat = el("button", "", "Repeat bar 1 in all bars");
    repeat.type = "button";
    repeat.disabled = draftBars < 2 || !draft.some((n) => n.step >= 0 && n.step < perBar);
    repeat.title = "Copies the notes of bar 1 into the other bars, to change a few of them afterwards";
    repeat.addEventListener("click", () => {
      const first = draft.filter((n) => n.step >= 0 && n.step < perBar);
      draft = [...draft.filter((n) => n.step < 0), ...Array.from({ length: draftBars }, (_, b) => first.map((n) => ({ ...n, step: n.step + b * perBar }))).flat()];
      render();
    });

    const add = el("button", "", "Save pattern");
    add.type = "button";
    add.disabled = draft.length === 0;
    add.addEventListener("click", () => {
      if (draft.length === 0) return;
      const pattern: BassPattern = {
        ...current(),
        id: `bass-own-${Date.now().toString(36)}`,
        name: draftName.trim() || `Custom ${style} (${settings.own.length + 1})`,
        evolution: settings.evolution,
      };
      settings.own.push(pattern);
      settings.weights[pattern.id] = 1;
      draft = [];
      draftName = "";
      draftPickup = 0;
      changed();
    });

    const clear = el("button", "", "Clear");
    clear.type = "button";
    clear.disabled = draft.length === 0;
    clear.addEventListener("click", () => {
      draft = [];
      render();
    });

    controls.append(name, preview, repeat, add, clear);
    box.append(
      el("h3", "", "Write a bassline / pattern"),
      el(
        "p",
        "hint",
        "Click a cell to place a note, drag sideways for a longer one; “Play as” sets staccato, ghost, slide … for new notes. Click a note to remove it (or another row of it to move it), right-click for an accent. " +
          "Rows are intervals above the chord root; 3, 5 and ♭7 follow the chord, ↓ is an octave lower. The pickup comes before bar 1 and is played again before every run. " +
          "In later choruses a run changes only a few notes and leaves downbeats and accents alone.",
      ),
      setup,
      artBox,
      notation,
      scroller,
      controls,
    );
    return box;
  }

  function render() {
    staffView.songChords = getSongChords?.();
    const bar = el("div", "controls");
    const styleTabs = el("div", "styles");
    for (const s of STYLES) {
      const btn = el("button", "", s.name);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(s.id === style));
      btn.addEventListener("click", () => {
        style = s.id;
        draftGrid = stepsPerBarOf(s.id);
        draftPickup = 0;
        draft = [];
        render();
      });
      styleTabs.append(btn);
    }

    const evoSelect = el("select");
    evoSelect.setAttribute("aria-label", "Pattern variation across choruses");
    for (const opt of EVOLUTION_OPTIONS) {
      const o = new Option(opt.label, opt.value);
      o.title = opt.title;
      evoSelect.add(o);
    }
    evoSelect.value = settings.evolution;
    evoSelect.addEventListener("change", () => {
      settings.evolution = evoSelect.value as BassEvolution;
      changed();
    });

    const reset = el("button", "", "Reset weights");
    reset.type = "button";
    reset.addEventListener("click", () => {
      for (const p of all()) delete settings.weights[p.id];
      changed();
    });

    const phrasing = el("select");
    phrasing.setAttribute("aria-label", "Phrasing of the bass");
    phrasing.title = "What the bass player does with the notes: note lengths, ghost and dead notes, slides, drop-offs";
    for (const value of PHRASINGS) phrasing.add(new Option(`Phrasing: ${value}`, value));
    phrasing.value = settings.phrasing;
    phrasing.addEventListener("change", () => {
      settings.phrasing = phrasing.value as Phrasing;
      changed();
    });

    // How much the bass does over the course of a song (fills, leaps, space) is drawn as curves in the Style view.
    const curves = el("button", "", "Bass curves in Style →");
    curves.type = "button";
    curves.title = "Fills, leaps and space of the bass over the song are set as curves in the Style view";
    curves.addEventListener("click", () => document.querySelector<HTMLButtonElement>('#tabs button[data-view="style"]')?.click());

    // How the patterns are shown: as notation (with or without tablature) or as the grid of steps.
    const looks = el("div", "otree-tabs");
    looks.setAttribute("role", "tablist");
    looks.setAttribute("aria-label", "Show patterns as");
    for (const [value, text] of [["staff", "Notation"], ["grid", "Grid"]] as const) {
      const btn = el("button", "", text);
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(look === value));
      btn.addEventListener("click", () => {
        look = value;
        render();
      });
      looks.append(btn);
    }
    const tab = el("label", "check");
    const tabBox = el("input");
    tabBox.type = "checkbox";
    tabBox.checked = staffView.tab;
    tabBox.addEventListener("change", () => {
      staffView.tab = tabBox.checked;
      render();
    });
    tab.append(tabBox, " Tab");
    tab.title = "Add a four-string tablature under the staff";
    const over = el("select");
    over.setAttribute("aria-label", "Chord the patterns are written over");
    over.title = "The chord a pattern is shown over, where it names none of its own: the third, fifth and seventh follow it";
    if (staffView.songChords?.length) {
      const previewLabel = staffView.songChords.slice(0, 2).join(" | ");
      over.add(new Option(`Current song (${previewLabel})`, "song"));
    }
    for (const c of OVER_CHORDS) over.add(new Option(`over ${c}`, c));
    over.value = staffView.over;
    over.addEventListener("change", () => {
      staffView.over = over.value;
      render();
    });

    bar.append(styleTabs, evoSelect, phrasing, reset, curves);
    const showBar = el("div", "controls");
    showBar.append(el("span", "hint", "Show as"), looks, tab, over);
    const list = el("div", "bass-list");
    list.append(...all().map(row));

    const hint = el(
      "p",
      "hint",
      "Non-walking bass grooves (Funk, Bossa, Samba, Afro-Cuban, Two-feel, Ballad). Use “Exact first, then vary & fill” to state a riff like Chameleon cleanly in Chorus 1, then evolve with ghost notes, octave pops, and fills.",
    );
    container.replaceChildren(hint, bar, showBar, list, createTreePanel(settings, all(), treeView, staffView, onChange, render, onPreview), editor());
  }

  render();
  return { render };
}
