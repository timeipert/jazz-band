// Bass patterns view: lets the user inspect, weight, isolate, and write
// custom degree-based basslines for every non-walking style (Funk, Bossa,
// Samba, Afro-Cuban, Two-feel, Ballad), with faithful-first evolution & fills.

import { bassStaff, chordsFor, OVER_CHORDS, parseChordList, patternSpec } from "./bassStaff";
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
  allPatterns,
  convertGrid,
  PLAYERS,
  playersOf,
  exportPatterns,
  importPatterns,
  patternTags,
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
  { id: "blues", name: "Blues & soul" },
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

const VIEW_KEY = "jazz-band-bass-view";

/** The chords the Bass tab was last set to show patterns over. */
function readView(): Partial<StaffView> {
  try {
    const raw = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null") as { over?: unknown; custom?: unknown } | null;
    return {
      ...(typeof raw?.over === "string" ? { over: raw.over } : {}),
      ...(typeof raw?.custom === "string" ? { custom: raw.custom } : {}),
    };
  } catch {
    return {};
  }
}

export function createBassbook(
  container: HTMLElement,
  settings: BassPatternSettings,
  onChange: () => void,
  onPreviewOver?: (pattern: BassPattern, chords: string[]) => void,
  getSongChords?: () => string[],
) {
  /** The style of the pattern being written. */
  let style: BassPatternStyle = "funk";
  // What the library shows: a search text, a style, tags that all have to match, and whether only the patterns in use.
  let query = "";
  let filterStyle: BassPatternStyle | "all" = "all";
  const activeTags = new Set<string>();
  let inBandOnly = false;
  /** Only the patterns of this player. */
  let filterPlayer = "";
  /** How the list is divided into sections. */
  let groupBy: "style" | "player" | "length" | "none" = "style";
  /** The pattern shown on the right, and which of its tabs. */
  let selectedId = "";
  let detailTab: "pattern" | "edit" | "tree" = "pattern";
  /** What the last import or export did, for a person to read. */
  let notice = "";
  /** The own pattern the editor changes in place; none when the editor writes a new pattern. */
  let editingId: string | undefined;
  let draftTags = "";
  let draftSource = "";
  let draftPlayer = "";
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
  /** The chords the pattern being written is expected over: symbols separated by spaces, one per bar. */
  let draftChords = "";
  const treeView: TreeView = { patternId: "", runs: 4, seed: 1, strength: 0.8 };
  /** Patterns are shown as notation; the grid of steps is the other way to look at them. */
  let look: "staff" | "grid" = "staff";
  const staffView: StaffView = { tab: false, over: "pattern", ...readView() };
  /** A pattern is heard over the chords it is shown over. */
  const onPreview = onPreviewOver ? (pattern: BassPattern) => onPreviewOver(pattern, chordsFor(pattern, staffView)) : undefined;
  const saveView = () => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ over: staffView.over, custom: staffView.custom ?? "" }));
    } catch {
      // Saving is optional.
    }
  };
  const picture = (pattern: BassPattern): HTMLElement => {
    if (look === "grid") return patternPicture(pattern);
    const wrap = el("div", "bass-picture");
    wrap.append(bassStaff(patternSpec(pattern, staffView)));
    return wrap;
  };

  const weightOf = (p: BassPattern) => settings.weights[p.id] ?? 1;
  const library = () => allPatterns(settings);
  const styleName = (id: BassPatternStyle) => STYLES.find((x) => x.id === id)?.name ?? id;
  const haystack = (p: BassPattern) => [p.name, p.player ?? "", p.source ?? "", styleName(p.style), patternTags(p).join(" "), (p.chords ?? []).join(" ")].join(" ").toLowerCase();
  /** The patterns the library shows with the search and the filters set. */
  const visible = () => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return library().filter((p) => {
      if (filterStyle !== "all" && p.style !== filterStyle) return false;
      if (filterPlayer && p.player !== filterPlayer) return false;
      if (inBandOnly && weightOf(p) === 0) return false;
      const tags = patternTags(p);
      if ([...activeTags].some((t) => !tags.includes(t))) return false;
      const text = haystack(p);
      return words.every((w) => text.includes(w));
    });
  };
  const selected = (): BassPattern | undefined => library().find((p) => p.id === selectedId) ?? visible()[0] ?? library()[0];

  function changed() {
    render();
    onChange();
  }

  /** Puts a pattern into the editor: an own pattern is changed in place, a built-in one is copied. */
  function loadIntoDraft(pattern: BassPattern) {
    const own = settings.own.some((p) => p.id === pattern.id);
    style = pattern.style;
    draftBars = pattern.bars;
    draftGrid = pattern.stepsPerBar;
    draftPickup = pattern.pickup ?? 0;
    draftName = own ? pattern.name : `${pattern.name} (custom)`;
    draftChords = (pattern.chords ?? []).join(" ");
    draftTags = (pattern.tags ?? []).join(", ");
    draftSource = pattern.source ?? "";
    draftPlayer = pattern.player ?? "";
    editingId = own ? pattern.id : undefined;
    draft = pattern.notes.map((n) => ({ ...n }));
    detailTab = "edit";
    render();
  }

  /** A fresh, empty editor. */
  function newPattern() {
    draft = [];
    draftName = "";
    draftChords = "";
    draftTags = "";
    draftSource = "";
    draftPlayer = "";
    draftPickup = 0;
    draftGrid = stepsPerBarOf(style);
    editingId = undefined;
    detailTab = "edit";
    render();
  }

  /** One pattern as a little strip of cells, to tell patterns apart in a long list. */
  function miniStrip(pattern: BassPattern): HTMLElement {
    const pickup = pattern.pickup ?? 0;
    const from = -pickup;
    const to = Math.min(pattern.bars, 2) * pattern.stepsPerBar;
    const strip = el("div", "blib-mini");
    strip.style.gridTemplateColumns = `repeat(${to - from}, 1fr)`;
    strip.setAttribute("aria-hidden", "true");
    for (let i = from; i < to; i++) {
      const cell = el("span");
      const hit = pattern.notes.find((n) => n.step === i);
      if (hit) cell.className = hit.degree === "x" || hit.art === "ghost" || hit.art === "dead" ? "ghost" : hit.accent ? "on accent" : "on";
      else if (pattern.notes.some((n) => i > n.step && i < n.step + n.len)) cell.className = "held";
      if (i === 0 && pickup > 0) cell.classList.add("start");
      else if (i > 0 && i % pattern.stepsPerBar === 0) cell.classList.add("bar");
      strip.append(cell);
    }
    return strip;
  }

  /** A row of the library list. */
  function libraryRow(pattern: BassPattern, currentId: string | undefined): HTMLElement {
    const line = el("div", "blib-row");
    const used = weightOf(pattern) > 0;
    line.classList.toggle("off", !used);
    line.classList.toggle("current", pattern.id === currentId);

    const use = el("button", "blib-use", used ? "●" : "○");
    use.type = "button";
    use.setAttribute("aria-pressed", String(used));
    use.setAttribute("aria-label", `The band plays ${pattern.name}`);
    use.title = used ? "The band plays this pattern; click to leave it out" : "The band leaves this pattern out; click to use it";
    use.addEventListener("click", () => {
      settings.weights[pattern.id] = used ? 0 : 1;
      changed();
    });

    const main = el("button", "blib-main");
    main.type = "button";
    main.append(el("b", "", pattern.name));
    main.append(el("small", "", `${styleName(pattern.style)} · ${pattern.bars} ${pattern.bars === 1 ? "bar" : "bars"}${pattern.pickup ? " · pickup" : ""}${settings.own.includes(pattern) ? " · mine" : ""}`));
    main.append(miniStrip(pattern));
    main.addEventListener("click", () => {
      selectedId = pattern.id;
      treeView.patternId = pattern.id;
      render();
    });

    const hear = el("button", "blib-hear", "▶");
    hear.type = "button";
    hear.title = "Hear this pattern over the chords set in “over”";
    hear.setAttribute("aria-label", `Hear ${pattern.name}`);
    hear.disabled = !onPreview;
    hear.addEventListener("click", () => onPreview?.(pattern));

    line.append(use, main, hear);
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
        "Style",
        STYLES.map((x) => [x.id, x.name] as [string, string]),
        style,
        (v) => {
          style = v as BassPatternStyle;
          render();
        },
      ),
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

    const draftTagList = () => [...new Set(draftTags.split(/[,;]+/).map((t) => t.trim().toLowerCase()).filter((t) => t && t.length <= 24))].slice(0, 12);
    const current = (): BassPattern => ({
      id: "preview",
      name: draftName || "Preview",
      style,
      bars: draftBars,
      stepsPerBar: perBar,
      ...(draftPickup ? { pickup: draftPickup } : {}),
      ...(parseChordList(draftChords).length ? { chords: parseChordList(draftChords) } : {}),
      ...(draftTagList().length ? { tags: draftTagList() } : {}),
      ...(draftSource.trim() ? { source: draftSource.trim() } : {}),
      ...(draftPlayer.trim() ? { player: draftPlayer.trim() } : {}),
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

    const add = el("button", "", editingId ? "Save changes" : "Save pattern");
    add.type = "button";
    add.disabled = draft.length === 0;
    add.addEventListener("click", () => {
      if (draft.length === 0) return;
      const place = editingId ? settings.own.findIndex((p) => p.id === editingId) : -1;
      const pattern: BassPattern = {
        ...current(),
        id: place >= 0 ? editingId! : `bass-own-${Date.now().toString(36)}`,
        name: draftName.trim() || `Custom ${style} (${settings.own.length + 1})`,
        evolution: settings.evolution,
      };
      if (place >= 0) settings.own[place] = pattern;
      else {
        settings.own.push(pattern);
        settings.weights[pattern.id] = 1;
      }
      selectedId = pattern.id;
      treeView.patternId = pattern.id;
      draft = [];
      draftName = "";
      draftChords = "";
      draftTags = "";
      draftSource = "";
      draftPlayer = "";
      draftPickup = 0;
      editingId = undefined;
      detailTab = "pattern";
      changed();
    });

    const clear = el("button", "", "Clear");
    clear.type = "button";
    clear.disabled = draft.length === 0;
    clear.addEventListener("click", () => {
      draft = [];
      render();
    });

    const chordsField = el("input");
    chordsField.type = "text";
    chordsField.placeholder = "Chords, one per bar: Bbm7 Eb7";
    chordsField.title = "The chords this pattern is written over and expected on; the notation and the preview use them (with “over: Pattern's chords”)";
    chordsField.setAttribute("aria-label", "Chords of the pattern");
    chordsField.value = draftChords;
    chordsField.addEventListener("change", () => {
      draftChords = chordsField.value;
      render();
    });

    const tagsField = el("input");
    tagsField.type = "text";
    tagsField.placeholder = "Tags: groove, hancock";
    tagsField.title = "Words the library can be searched and filtered by, separated by commas";
    tagsField.setAttribute("aria-label", "Tags of the pattern");
    tagsField.value = draftTags;
    tagsField.addEventListener("change", () => (draftTags = tagsField.value));
    const sourceField = el("input");
    sourceField.type = "text";
    sourceField.placeholder = "Source: record, transcription, book …";
    sourceField.setAttribute("aria-label", "Source of the pattern");
    sourceField.value = draftSource;
    sourceField.addEventListener("change", () => (draftSource = sourceField.value));

    const playerField = el("input");
    playerField.type = "text";
    playerField.placeholder = "Player or band: James Jamerson";
    playerField.title = "Whose way of playing the pattern follows; the library can be browsed by player";
    playerField.setAttribute("aria-label", "Player of the pattern");
    playerField.setAttribute("list", "bass-players");
    playerField.value = draftPlayer;
    playerField.addEventListener("change", () => (draftPlayer = playerField.value));
    const known = el("datalist");
    known.id = "bass-players";
    for (const name of playersOf(library())) known.append(new Option(name));

    const meta = el("div", "controls");
    meta.append(playerField, known, chordsField, tagsField, sourceField);
    controls.append(name, preview, repeat, add, clear);
    box.append(
      el("h3", "", editingId ? "Edit your pattern" : "Write a bassline / pattern"),
      el(
        "p",
        "hint",
        "Click a cell to place a note, drag sideways for a longer one; “Play as” sets staccato, ghost, slide … for new notes. Click a note to remove it (or another row of it to move it), right-click for an accent. " +
          "Rows are intervals above the chord root; 3, 5 and ♭7 follow the chord, ↓ is an octave lower. The pickup comes before bar 1 and is played again before every run. " +
          "In later choruses a run changes only a few notes and leaves downbeats and accents alone.",
      ),
      setup,
      meta,
      artBox,
      notation,
      scroller,
      controls,
    );
    return box;
  }

  /** The search box stays the same element, so that it keeps the cursor while the list changes under it. */
  const search = el("input");
  search.type = "search";
  search.placeholder = "Search name, tag, chord, source …";
  search.setAttribute("aria-label", "Search the pattern library");
  const count = el("span", "hint");
  const listBox = el("div", "blib-list");
  search.addEventListener("input", () => {
    query = search.value;
    refreshList();
  });

  /** The patterns divided into the sections the list is grouped by, in a fixed order. */
  function sections(items: BassPattern[]): [string, BassPattern[]][] {
    if (groupBy === "none") return [["", items]];
    const key = (p: BassPattern) =>
      groupBy === "style" ? styleName(p.style) : groupBy === "player" ? (p.player ?? "Styles and traditions") : `${p.bars} ${p.bars === 1 ? "bar" : "bars"}`;
    const groups = new Map<string, BassPattern[]>();
    for (const p of items) groups.set(key(p), [...(groups.get(key(p)) ?? []), p]);
    const order = (name: string) =>
      groupBy === "style" ? STYLES.findIndex((x) => x.name === name) : groupBy === "length" ? Number.parseInt(name, 10) : name === "Styles and traditions" ? 1e6 : playersOf(library()).indexOf(name);
    return [...groups].sort((a, b) => order(a[0]) - order(b[0]));
  }

  function refreshList() {
    const shown = visible();
    const total = library().length;
    count.textContent = shown.length === total ? `${total} patterns` : `${shown.length} of ${total} patterns`;
    const currentId = selected()?.id;
    listBox.replaceChildren(...(shown.length ? sections(shown).flatMap(([title, items]) => [...(title ? [el("h4", "blib-section", `${title} · ${items.length}`)] : []), ...items.map((p) => libraryRow(p, currentId))]) : [el("p", "hint", "No pattern matches. Clear the search or a filter.")]));
  }

  function chips(label: string, values: [string, string][], isOn: (v: string) => boolean, toggle: (v: string) => void): HTMLElement {
    const box = el("div", "blib-chips");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", label);
    for (const [value, text] of values) {
      const btn = el("button", "", text);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(isOn(value)));
      btn.addEventListener("click", () => {
        toggle(value);
        render();
      });
      box.append(btn);
    }
    return box;
  }

  /** Download of text the user asked for: a file made in the browser, nothing is sent anywhere. */
  function saveFile(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const link = el("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  }

  function toolbar(): HTMLElement {
    const bar = el("div", "blib-tools");
    const create = el("button", "", "+ New pattern");
    create.type = "button";
    create.addEventListener("click", newPattern);

    const file = el("input");
    file.type = "file";
    file.accept = "application/json,.json";
    file.hidden = true;
    file.addEventListener("change", async () => {
      const text = await file.files?.[0]?.text();
      file.value = "";
      if (text === undefined) return;
      const { patterns, skipped } = importPatterns(text, new Set(library().map((p) => p.id)));
      for (const p of patterns) {
        settings.own.push(p);
        settings.weights[p.id] = 1;
      }
      notice = patterns.length
        ? `Imported ${patterns.length} pattern${patterns.length === 1 ? "" : "s"}${skipped ? `, ${skipped} skipped because they are not valid` : ""}.`
        : "Nothing imported: the file holds no valid pattern.";
      if (patterns[0]) {
        selectedId = patterns[0].id;
        treeView.patternId = selectedId;
        detailTab = "pattern";
      }
      changed();
    });
    const load = el("button", "", "Import …");
    load.type = "button";
    load.title = "Add patterns from a file made by “Export”";
    load.addEventListener("click", () => file.click());

    const save = el("button", "", "Export mine");
    save.type = "button";
    save.title = "Save your own patterns as a file, to keep or to hand on";
    save.disabled = settings.own.length === 0;
    save.addEventListener("click", () => {
      saveFile("jazz-band-bass-patterns.json", exportPatterns(settings.own));
      notice = `Exported ${settings.own.length} pattern${settings.own.length === 1 ? "" : "s"}.`;
      render();
    });

    bar.append(create, load, save, file);
    if (notice) bar.append(el("span", "hint", notice));
    return bar;
  }

  /** One slider per player: how strongly the band leans toward the patterns of that player. */
  function leanPanel(): HTMLElement | undefined {
    const players = playersOf(library());
    if (!players.length) return undefined;
    const box = el("details", "blib-lean");
    // Open while it is in use, or while there are only a few players.
    box.open = players.length <= 4 || players.some((n) => (settings.playerLean[n] ?? 1) !== 1);
    box.append(el("summary", "", `Lean toward a player · ${players.length} players`));
    const head = el("div", "blib-lean-head");
    head.append(el("span", "hint", "Pushes the band's choice of patterns; 100% is neutral, 0% leaves a player out."));
    const even = el("button", "", "All equal");
    even.type = "button";
    even.disabled = players.every((n) => (settings.playerLean[n] ?? 1) === 1);
    even.addEventListener("click", () => {
      settings.playerLean = {};
      changed();
    });
    head.append(even);
    box.append(head);
    const sliders = el("div", "blib-lean-sliders");
    for (const name of players) {
      const row = el("label", "blib-lean-row");
      const lean = settings.playerLean[name] ?? 1;
      const input = el("input");
      input.type = "range";
      input.min = "0";
      input.max = "300";
      input.step = "10";
      input.value = String(Math.round(lean * 100));
      const shown = el("output", "", `${Math.round(lean * 100)}%`);
      input.addEventListener("input", () => {
        shown.textContent = `${input.value}%`;
        settings.playerLean[name] = Number(input.value) / 100;
      });
      input.addEventListener("change", () => changed());
      const only = el("button", "", "only");
      only.type = "button";
      only.title = `Play only the patterns of ${name} where there are some (the others go to 0%)`;
      only.addEventListener("click", (event) => {
        event.preventDefault();
        for (const other of players) settings.playerLean[other] = other === name ? 1 : 0;
        changed();
      });
      row.append(el("span", "", name), input, shown, only);
      sliders.append(row);
    }
    box.append(sliders);
    return box;
  }

  /** How the band plays the patterns: the settings that hold for all of them. */
  function bandSettings(): HTMLElement {
    const box = el("details", "blib-band");
    const label = EVOLUTION_OPTIONS.find((o) => o.value === settings.evolution)?.label ?? "";
    box.append(el("summary", "", `How the band plays patterns · ${label} · phrasing ${settings.phrasing}`));
    const row = el("div", "controls");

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

    const phrasing = el("select");
    phrasing.setAttribute("aria-label", "Phrasing of the bass");
    phrasing.title = "What the bass player does with the notes: note lengths, ghost and dead notes, slides, drop-offs";
    for (const value of PHRASINGS) phrasing.add(new Option(`Phrasing: ${value}`, value));
    phrasing.value = settings.phrasing;
    phrasing.addEventListener("change", () => {
      settings.phrasing = phrasing.value as Phrasing;
      changed();
    });

    const reset = el("button", "", "Use all patterns again");
    reset.type = "button";
    reset.title = "Back to the standard weights of all patterns";
    reset.addEventListener("click", () => {
      settings.weights = {};
      changed();
    });

    // How much the bass does over the course of a song (fills, leaps, space) is drawn as curves in the Style view.
    const curves = el("button", "", "Bass curves in Style →");
    curves.type = "button";
    curves.title = "Fills, leaps and space of the bass over the song are set as curves in the Style view";
    curves.addEventListener("click", () => document.querySelector<HTMLButtonElement>('#tabs button[data-view="style"]')?.click());

    row.append(evoSelect, phrasing, reset, curves);
    box.append(
      row,
      el(
        "p",
        "hint",
        "The band picks among the patterns marked ● for the style of each chorus. “Exact first, then vary & fill” states a riff like Chameleon cleanly in Chorus 1, then evolves it with ghost notes, octave pops and fills.",
      ),
    );
    return box;
  }

  /** How the chosen pattern is shown and over which chords it is shown and heard. */
  function viewBar(): HTMLElement {
    const showBar = el("div", "controls");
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
    over.setAttribute("aria-label", "Chords the patterns are shown and heard over");
    over.title = "The chords the patterns are shown and heard over: the third, fifth and seventh follow them";
    over.add(new Option("over: Pattern's chords", "pattern"));
    if (staffView.songChords?.length) over.add(new Option(`over: Piece (${staffView.songChords.slice(0, 4).join(" | ")})`, "song"));
    over.add(new Option("over: My chords …", "custom"));
    for (const c of OVER_CHORDS) over.add(new Option(`over: ${c}`, c));
    if (![...over.options].some((o) => o.value === staffView.over)) staffView.over = "pattern";
    over.value = staffView.over;
    over.addEventListener("change", () => {
      staffView.over = over.value;
      saveView();
      render();
    });
    const mine = el("input");
    mine.type = "text";
    mine.placeholder = "Bbm7 Eb7 | one chord per bar";
    mine.value = staffView.custom ?? "";
    mine.hidden = staffView.over !== "custom";
    mine.setAttribute("aria-label", "Your chords, one per bar");
    mine.title = "Chord symbols separated by spaces, one per bar, e.g. Dm7 G7 Cmaj7";
    mine.addEventListener("change", () => {
      staffView.custom = mine.value;
      saveView();
      render();
    });
    showBar.append(looks, tab, over, mine);
    return showBar;
  }

  /** The right-hand side: the chosen pattern, its editor and its variation tree. */
  function detail(): HTMLElement {
    const box = el("section", "blib-detail");
    const pattern = selected();
    const tabsBar = el("div", "otree-tabs");
    tabsBar.setAttribute("role", "tablist");
    tabsBar.setAttribute("aria-label", "Pattern, editor or variations");
    for (const [value, text] of [["pattern", "Pattern"], ["edit", "Edit"], ["tree", "Variations"]] as const) {
      const btn = el("button", "", text);
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(detailTab === value));
      btn.disabled = value === "tree" && !pattern;
      btn.addEventListener("click", () => {
        detailTab = value;
        render();
      });
      tabsBar.append(btn);
    }
    box.append(tabsBar);

    if (detailTab === "edit") {
      box.append(editor());
      return box;
    }
    if (!pattern) {
      box.append(el("p", "hint", "The library is empty. Write a pattern in “Edit”, or import a file."));
      return box;
    }
    treeView.patternId = pattern.id;
    if (detailTab === "tree") {
      box.append(createTreePanel(settings, [pattern], treeView, staffView, onChange, render, onPreview));
      return box;
    }

    // --- the pattern ---
    const own = settings.own.includes(pattern);
    const head = el("div", "blib-head");
    head.append(el("h3", "", pattern.name));
    const meta = el("p", "hint");
    meta.textContent = `${styleName(pattern.style)} · ${pattern.bars} ${pattern.bars === 1 ? "bar" : "bars"} of ${pattern.stepsPerBar === 16 ? "sixteenths" : "eighths"}${pattern.pickup ? ` · pickup of ${pattern.pickup} steps` : ""}${pattern.chords?.length ? ` · written over ${pattern.chords.join(" ")}` : ""}`;
    head.append(meta);
    if (pattern.player) {
      const by = el("button", "blib-player", `In the manner of ${pattern.player}`);
      by.type = "button";
      by.title = `Show only the patterns of ${pattern.player}`;
      by.addEventListener("click", () => {
        filterPlayer = pattern.player!;
        render();
      });
      head.append(by);
    }
    const info = pattern.player ? PLAYERS[pattern.player] : undefined;
    if (info) {
      const about = [info.instrument, info.years].filter(Boolean).join(", ");
      head.append(el("p", "hint", `${info.description ?? ""}${about ? ` (${about})` : ""}`.trim()));
    }
    if (pattern.source) head.append(el("p", "blib-source", pattern.source));
    const tagRow = el("div", "blib-tags");
    for (const tag of patternTags(pattern)) {
      const pill = el("button", "blib-tag", tag);
      pill.type = "button";
      pill.title = `Show only patterns tagged “${tag}”`;
      pill.addEventListener("click", () => {
        activeTags.add(tag);
        render();
      });
      tagRow.append(pill);
    }
    head.append(tagRow);

    const actions = el("div", "controls");
    const hear = el("button", "", "▶ Hear");
    hear.type = "button";
    hear.disabled = !onPreview;
    hear.addEventListener("click", () => onPreview?.(pattern));
    const how = el("select");
    how.setAttribute("aria-label", `How often: ${pattern.name}`);
    for (const [value, label] of [[0, "never"], [0.4, "rarely"], [1, "normal"], [3, "often"]] as const) how.add(new Option(`Band plays it: ${label}`, String(value)));
    how.value = String(weightOf(pattern));
    how.addEventListener("change", () => {
      settings.weights[pattern.id] = Number(how.value);
      changed();
    });
    const alone = el("button", "", "Only this one");
    alone.type = "button";
    alone.title = "Play only this pattern for its style";
    alone.addEventListener("click", () => {
      for (const p of library().filter((q) => q.style === pattern.style)) settings.weights[p.id] = p.id === pattern.id ? 1 : 0;
      changed();
    });
    const edit = el("button", "", own ? "Edit" : "Edit a copy");
    edit.type = "button";
    edit.title = own ? "Change this pattern in the editor" : "Built-in patterns stay as they are; this opens a copy in the editor";
    edit.addEventListener("click", () => loadIntoDraft(pattern));
    actions.append(hear, how, alone, edit);
    const share = el("button", "", "Export");
    share.type = "button";
    share.title = "Save this pattern as a file";
    share.addEventListener("click", () => saveFile(`${pattern.id}.json`, exportPatterns([pattern])));
    actions.append(share);
    if (own) {
      const remove = el("button", "", "Delete");
      remove.type = "button";
      remove.addEventListener("click", () => {
        settings.own.splice(settings.own.indexOf(pattern), 1);
        delete settings.weights[pattern.id];
        selectedId = "";
        changed();
      });
      actions.append(remove);
    }

    box.append(head, actions, viewBar(), picture(pattern));
    return box;
  }

  function render() {
    staffView.songChords = getSongChords?.();
    const current = selected();
    if (current) selectedId = current.id;

    const header = el("div", "blib-header");
    header.append(el("h2", "", "Bass library"), count);

    const styleChips = chips(
      "Filter by style",
      [["all", "All"], ...STYLES.map((x): [string, string] => [x.id, x.name])],
      (v) => filterStyle === v,
      (v) => (filterStyle = v as BassPatternStyle | "all"),
    );
    // The tags in use, the most common first; the ones that are on stay visible.
    const tagCount = new Map<string, number>();
    for (const p of library()) for (const t of patternTags(p)) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
    const topTags = [...tagCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t).slice(0, 10);
    for (const t of activeTags) if (!topTags.includes(t)) topTags.push(t);
    const tagChips = chips("Filter by tag", topTags.map((t): [string, string] => [t, t]), (v) => activeTags.has(v), (v) => (activeTags.has(v) ? activeTags.delete(v) : activeTags.add(v)));

    // The players, as chips: one click shows the patterns in the manner of a player.
    const players = playersOf(library());
    // A few players fit as chips; with many, a list to choose from is easier to use.
    let playerChips: HTMLElement | undefined;
    if (players.length > 8) {
      const pick = el("select");
      pick.setAttribute("aria-label", "Filter by player");
      pick.add(new Option("All players", ""));
      for (const n of players) pick.add(new Option(n, n));
      pick.value = filterPlayer;
      pick.addEventListener("change", () => {
        filterPlayer = pick.value;
        render();
      });
      playerChips = pick;
    } else if (players.length) {
      playerChips = chips("Filter by player", players.map((n): [string, string] => [n, n]), (v) => filterPlayer === v, (v) => (filterPlayer = filterPlayer === v ? "" : v));
    }
    const group = el("div", "blib-group");
    group.append(el("span", "hint", "Group by"));
    group.append(
      chips(
        "Group the list by",
        [["style", "Style"], ["player", "Player"], ["length", "Length"], ["none", "Nothing"]],
        (v) => groupBy === v,
        (v) => (groupBy = v as typeof groupBy),
      ),
    );

    const usedOnly = el("label", "check");
    const usedBox = el("input");
    usedBox.type = "checkbox";
    usedBox.checked = inBandOnly;
    usedBox.addEventListener("change", () => {
      inBandOnly = usedBox.checked;
      render();
    });
    usedOnly.append(usedBox, " Only those the band plays");

    const filters = el("div", "blib-filters");
    const tagBox = el("details", "blib-tagbox");
    tagBox.open = activeTags.size > 0;
    tagBox.append(el("summary", "", activeTags.size ? `Tags (${activeTags.size} on)` : "Tags"), tagChips);
    filters.append(search, usedOnly, styleChips);
    if (playerChips) filters.append(el("span", "hint", "Players"), playerChips);
    filters.append(tagBox, group);
    if (query || filterStyle !== "all" || filterPlayer || activeTags.size || inBandOnly) {
      const clear = el("button", "", "Clear filters");
      clear.type = "button";
      clear.addEventListener("click", () => {
        query = "";
        filterStyle = "all";
        filterPlayer = "";
        activeTags.clear();
        inBandOnly = false;
        render();
      });
      filters.append(clear);
    }

    const side = el("div", "blib-side");
    side.append(filters, listBox);
    const layout = el("div", "blib");
    layout.append(side, detail());

    search.value = query;
    refreshList();
    const lean = leanPanel();
    container.replaceChildren(header, toolbar(), ...(lean ? [lean] : []), bandSettings(), layout);
  }

  render();
  return { render };
}
