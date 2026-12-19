// The variation tree of the Bass tab: a tree that grows from left to right, from the pattern over
// its runs and the levels of ornaments to the notes each run plays, which stand at the ends of the
// branches as small staves. Beside it, the controls: the detail level and how often each ornament
// happens.

import {
  DETAIL_LABELS,
  ORNAMENT_INFO,
  ORNAMENT_KINDS,
  buildVariationTree,
  defaultOrnamentSettings,
} from "../engine/bassOrnaments";
import type { OrnamentDetail, TreeNode } from "../engine/bassOrnaments";
import { cycleLength, cycleNotes } from "../engine/bassPatterns";
import type { BassPattern, BassPatternSettings, BassStep } from "../engine/bassPatterns";
import { createRng } from "../engine/rng";
import { bassStaff, patternSpec, stepOfCycleNote } from "./bassStaff";
import type { StaffView } from "./bassStaff";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

/** What the preview shows; it only lives while the page is open. */
export interface TreeView {
  patternId: string;
  runs: number;
  seed: number;
  /** How strongly the arrangement varies, 0 to 1: in a song the expression of each bar sets it. */
  strength: number;
}

/** A row of buttons of which one is chosen. */
function tabs<T extends string>(label: string, options: [T, string, string?][], current: T, choose: (value: T) => void): HTMLElement {
  const row = el("div", "otree-tabs");
  row.setAttribute("role", "tablist");
  row.setAttribute("aria-label", label);
  for (const [value, text, title] of options) {
    const button = el("button", "", text);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(value === current));
    if (title) button.title = title;
    button.addEventListener("click", () => choose(value));
    row.append(button);
  }
  return row;
}

/**
 * The panel: controls and the tree of the chosen pattern.
 * @param onChange called after a setting changed, so that it is stored
 * @param rebuild draws the whole tab again
 */
export function createTreePanel(
  settings: BassPatternSettings,
  patterns: BassPattern[],
  view: TreeView,
  staffView: StaffView,
  onChange: () => void,
  rebuild: () => void,
  onPreview?: (pattern: BassPattern) => void,
): HTMLElement {
  const panel = el("section", "otree-panel");
  panel.append(el("h3", "", "Variation tree"));
  panel.append(
    el(
      "p",
      "hint",
      "How a riff grows from run to run. The tree reads from left to right: the pattern, its runs, the levels of ornaments applied to a run, and at the end of each branch the notes that run plays. Notes in colour were added by an ornament. This is an example with the settings below; in a song the choices differ with every run and every chorus.",
    ),
  );

  const pattern = patterns.find((p) => p.id === view.patternId) ?? patterns[0];
  if (!pattern) return panel;
  const ornaments = settings.ornaments;
  const length = cycleLength(pattern);

  const treeBox = el("div", "otree-scroll");

  const chip = (node: TreeNode): HTMLElement => {
    const box = el("div", `ht-chip ht-${node.kind} level-${node.level}`);
    box.append(el("b", "", node.label));
    if (node.detail) box.append(el("small", "", node.detail));
    for (const tag of node.tags ?? []) {
      const pill = el("span", `ht-tag kind-${tag.kind}`, `${ORNAMENT_INFO[tag.kind].label}${tag.count > 1 ? ` ×${tag.count}` : ""}`);
      pill.title = `${ORNAMENT_INFO[tag.kind].text}\n${tag.texts.join("\n")}`;
      box.append(pill);
    }
    if (node.kind === "run" && node.notes?.length) {
      const hear = el("button", "otree-hear", "Hear");
      hear.type = "button";
      hear.title = "Play this run on the bass";
      hear.addEventListener("click", () =>
        onPreview?.({ ...pattern, notes: node.notes!.map((n) => stepOfCycleNote(n, length)) as BassStep[] }),
      );
      box.append(hear);
    }
    return box;
  };

  const branch = (node: TreeNode): HTMLElement => {
    const row = el("div", "ht-row");
    if (node.kind === "result") {
      row.append(bassStaff(patternSpec(pattern, staffView, node.notes!.map((n) => stepOfCycleNote(n, length)), pattern.stepsPerBar === 16 ? 235 : 165)));
      return row;
    }
    row.append(chip(node));
    if (node.children.length) {
      const kids = el("div", "ht-kids");
      for (const child of node.children) {
        const kid = el("div", "ht-kid");
        kid.append(branch(child));
        kids.append(kid);
      }
      row.append(kids);
    }
    return row;
  };

  const drawTree = () => {
    const shape = { notes: cycleNotes(pattern), perBar: pattern.stepsPerBar, length };
    const tree = buildVariationTree(pattern.name, shape, view.runs, view.strength, createRng(view.seed), ornaments);
    treeBox.replaceChildren(branch(tree));
  };

  const top = el("div", "controls");
  // The tabs choose among patterns, so they are only there where there is a choice.
  if (patterns.length > 1) top.append(
    tabs(
      "Pattern",
      patterns.map((p): [string, string] => [p.id, p.name]),
      pattern.id,
      (id) => {
        view.patternId = id;
        rebuild();
      },
    ),
  );

  const options = el("div", "controls");
  const runs = el("label", "field", "Runs");
  const runSelect = el("select");
  for (const n of [1, 2, 3, 4, 6, 8]) runSelect.add(new Option(String(n), String(n)));
  runSelect.value = String(view.runs);
  runSelect.title = "How many times the riff is played in the phrase";
  runSelect.addEventListener("change", () => {
    view.runs = Number(runSelect.value);
    drawTree();
  });
  runs.append(runSelect);
  const again = el("button", "", "Another take");
  again.type = "button";
  again.title = "Draw the tree again with other random choices";
  again.addEventListener("click", () => {
    view.seed += 1;
    drawTree();
  });
  const reset = el("button", "", "Reset");
  reset.type = "button";
  reset.title = "Back to the standard amounts";
  reset.addEventListener("click", () => {
    settings.ornaments = defaultOrnamentSettings();
    onChange();
    rebuild();
  });
  options.append(
    el("span", "hint", "Detail"),
    tabs(
      "Detail",
      ([0, 1, 2, 3] as OrnamentDetail[]).map((d): [string, string, string] => [String(d), DETAIL_LABELS[d].label, DETAIL_LABELS[d].text]),
      String(ornaments.detail),
      (v) => {
        ornaments.detail = Number(v) as OrnamentDetail;
        onChange();
        rebuild();
      },
    ),
    runs,
    again,
    reset,
  );

  const sliders = el("div", "otree-sliders");
  const slider = (label: string, level: string, text: string, min: number, max: number, step: number, value: number, set: (v: number) => void) => {
    const row = el("label", "otree-slider");
    const name = el("span", "", label);
    name.append(el("small", "", level));
    const input = el("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    const shown = el("output", "", `${Math.round(value * 100)}%`);
    row.title = text;
    input.addEventListener("input", () => {
      shown.textContent = `${Math.round(Number(input.value) * 100)}%`;
      set(Number(input.value));
      drawTree();
    });
    input.addEventListener("change", onChange);
    row.append(name, input, shown);
    return row;
  };
  sliders.append(
    slider("Plain answers", "run", "How often every other run is the plain riff again.", 0, 1, 0.05, ornaments.plainAnswer, (v) => (ornaments.plainAnswer = v)),
    slider("Preview strength", "preview", "How strongly the arrangement varies; in a song the expression of each bar sets it.", 0, 1, 0.05, view.strength, (v) => (view.strength = v)),
  );
  for (const kind of ORNAMENT_KINDS) {
    const info = ORNAMENT_INFO[kind];
    sliders.append(slider(info.label, `level ${info.level}`, info.text, 0, 2, 0.05, ornaments.amounts[kind], (v) => (ornaments.amounts[kind] = v)));
  }

  drawTree();
  panel.append(top, options, sliders, treeBox);
  return panel;
}
