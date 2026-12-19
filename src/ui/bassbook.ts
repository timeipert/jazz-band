// Bass patterns view: lets the user inspect, weight, isolate, and write
// custom degree-based basslines for every non-walking style (Funk, Bossa,
// Samba, Afro-Cuban, Two-feel, Ballad), with faithful-first evolution & fills.

import {
  BASS_DEGREES,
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

function patternPicture(pattern: BassPattern): HTMLElement {
  const total = pattern.bars * pattern.stepsPerBar;
  const grid = el("div", "bass-grid");
  grid.style.gridTemplateColumns = `repeat(${total}, 1fr)`;
  for (let i = 0; i < total; i++) {
    const cell = el("span");
    const hit = pattern.notes.find((n) => n.step === i);
    const held = pattern.notes.find((n) => i > n.step && i < n.step + n.len);
    if (hit) {
      cell.className = hit.degree === "x" ? "on ghost" : "on";
      cell.textContent = hit.degree;
      if (hit.octave === -1) cell.dataset.oct = "low";
      else if (hit.octave === 1) cell.dataset.oct = "high";
    } else if (held) {
      cell.className = "held";
    } else {
      cell.textContent = stepLabel(i, pattern.stepsPerBar);
    }
    if (i > 0 && i % pattern.stepsPerBar === 0) cell.classList.add("bar");
    else if (i % (pattern.stepsPerBar / 4) === 0) cell.classList.add("beat");
    grid.append(cell);
  }
  return grid;
}

export function createBassbook(
  container: HTMLElement,
  settings: BassPatternSettings,
  onChange: () => void,
  onPreview?: (pattern: BassPattern) => void,
) {
  let style: BassPatternStyle = "funk";
  let draftBars: 1 | 2 = 2;
  let draftDegree: BassDegree = "1";
  let draftOctave: -1 | 0 | 1 = 0;
  let draft: BassStep[] = [];
  let draftName = "";

  const weightOf = (p: BassPattern) => settings.weights[p.id] ?? 1;
  const all = () => patternsOfStyle(settings, style);

  function changed() {
    render();
    onChange();
  }

  function loadIntoDraft(pattern: BassPattern) {
    style = pattern.style;
    draftBars = pattern.bars;
    draftName = `${pattern.name} (custom)`;
    draft = pattern.notes.map((n) => ({ ...n }));
    render();
  }

  function row(pattern: BassPattern) {
    const line = el("div", "bass-pattern");
    line.classList.toggle("off", weightOf(pattern) === 0);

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
    actions.append(select, alone, edit);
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

    line.append(el("span", "figure-name", pattern.name), patternPicture(pattern), actions);
    return line;
  }

  function editor() {
    const box = el("div", "bass-editor");
    const perBar = stepsPerBarOf(style);
    const total = draftBars * perBar;

    const palette = el("div", "bass-palette");
    palette.append(el("span", "hint", "Degree:"));
    for (const deg of BASS_DEGREES) {
      const btn = el("button", "deg-btn", deg === "x" ? "x (ghost)" : deg);
      btn.type = "button";
      btn.classList.toggle("active", draftDegree === deg);
      btn.addEventListener("click", () => {
        draftDegree = deg;
        render();
      });
      palette.append(btn);
    }

    const octWrap = el("span", "bass-octaves");
    octWrap.append(el("span", "hint", "Octave:"));
    for (const [oct, lbl] of [[-1, "Low"], [0, "Mid"], [1, "High"]] as const) {
      const btn = el("button", "deg-btn", lbl);
      btn.type = "button";
      btn.classList.toggle("active", draftOctave === oct);
      btn.addEventListener("click", () => {
        draftOctave = oct;
        render();
      });
      octWrap.append(btn);
    }
    palette.append(octWrap);

    const grid = el("div", "bass-grid editable");
    grid.style.gridTemplateColumns = `repeat(${total}, 1fr)`;
    for (let i = 0; i < total; i++) {
      const hit = draft.find((n) => n.step === i);
      const held = draft.find((n) => i > n.step && i < n.step + n.len);
      const cell = el("button");
      cell.type = "button";
      if (hit) {
        cell.className = hit.degree === "x" ? "on ghost" : "on";
        cell.textContent = hit.degree;
        if (hit.octave === -1) cell.dataset.oct = "low";
        else if (hit.octave === 1) cell.dataset.oct = "high";
      } else if (held) {
        cell.className = "held";
      } else {
        cell.textContent = stepLabel(i, perBar);
      }
      if (i > 0 && i % perBar === 0) cell.classList.add("bar");
      else if (i % (perBar / 4) === 0) cell.classList.add("beat");

      cell.addEventListener("click", () => {
        const existingIdx = draft.findIndex((n) => n.step === i);
        if (existingIdx >= 0) {
          const existing = draft[existingIdx];
          if (existing.degree === draftDegree && (existing.octave ?? 0) === draftOctave) {
            draft.splice(existingIdx, 1);
          } else {
            existing.degree = draftDegree;
            existing.octave = draftOctave === 0 ? undefined : draftOctave;
          }
        } else {
          const next = draft.filter((n) => n.step > i).sort((a, b) => a.step - b.step)[0];
          const maxLen = Math.min(perBar === 16 ? 2 : 1, next ? next.step - i : total - i);
          draft.push({
            step: i,
            len: Math.max(1, maxLen),
            degree: draftDegree,
            ...(draftOctave !== 0 ? { octave: draftOctave } : {}),
          });
          draft.sort((a, b) => a.step - b.step);
        }
        render();
      });
      grid.append(cell);
    }

    const controls = el("div", "controls");
    const name = el("input");
    name.type = "text";
    name.placeholder = "Name this bassline …";
    name.value = draftName;
    name.addEventListener("input", () => (draftName = name.value));

    const barsToggle = el("button", "", `${draftBars} ${draftBars === 1 ? "bar" : "bars"}`);
    barsToggle.type = "button";
    barsToggle.addEventListener("click", () => {
      draftBars = draftBars === 1 ? 2 : 1;
      draft = draft.filter((n) => n.step < draftBars * perBar);
      render();
    });

    const preview = el("button", "", "Preview");
    preview.type = "button";
    preview.disabled = draft.length === 0 || !onPreview;
    preview.addEventListener("click", () => {
      if (!onPreview || draft.length === 0) return;
      onPreview({
        id: "preview",
        name: draftName || "Preview",
        style,
        bars: draftBars,
        stepsPerBar: perBar,
        notes: draft,
      });
    });

    const add = el("button", "", "Save pattern");
    add.type = "button";
    add.disabled = draft.length === 0;
    add.addEventListener("click", () => {
      if (draft.length === 0) return;
      const pattern: BassPattern = {
        id: `bass-own-${Date.now().toString(36)}`,
        name: draftName.trim() || `Custom ${style} (${settings.own.length + 1})`,
        style,
        bars: draftBars,
        stepsPerBar: perBar,
        notes: draft.map((n) => ({ ...n })),
        evolution: settings.evolution,
      };
      settings.own.push(pattern);
      settings.weights[pattern.id] = 1;
      draft = [];
      draftName = "";
      changed();
    });

    const clear = el("button", "", "Clear");
    clear.type = "button";
    clear.disabled = draft.length === 0;
    clear.addEventListener("click", () => {
      draft = [];
      render();
    });

    controls.append(name, barsToggle, preview, add, clear);
    box.append(el("h3", "", "Write a bassline / pattern"), palette, grid, controls);
    return box;
  }

  function render() {
    const bar = el("div", "controls");
    const styleTabs = el("div", "styles");
    for (const s of STYLES) {
      const btn = el("button", "", s.name);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(s.id === style));
      btn.addEventListener("click", () => {
        style = s.id;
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

    bar.append(styleTabs, evoSelect, reset);
    const list = el("div", "bass-list");
    list.append(...all().map(row));

    const hint = el(
      "p",
      "hint",
      "Non-walking bass grooves (Funk, Bossa, Samba, Afro-Cuban, Two-feel, Ballad). Use “Exact first, then vary & fill” to state a riff like Chameleon cleanly in Chorus 1, then evolve with ghost notes, octave pops, and fills.",
    );
    container.replaceChildren(hint, bar, list, editor());
  }

  render();
  return { render };
}
