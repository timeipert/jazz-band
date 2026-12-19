// Global Shape Deck for the Style view: one compact card per parameter group.
// Each card shapes the entire group over the active scope via:
//   - Level (shifts values up/down keeping relative shape)
//   - Climax (moves the musical mass earlier or later while keeping a soft ending)
//   - Contrast (smooths or amplifies dynamic range around the mean)
//   - Musical contour chips and a "Link" toggle for the inline lane sliders below.

import { contrastCurve, focusCurve, PARAMETER_GROUPS, PARAMETERS, shapeContour, shiftTo } from "../engine/curves";
import type { Curves, GroupContour, Parameter, ParameterGroup } from "../engine/curves";

export interface LevelOptions {
  curves(): Curves;
  /** First bar and bar after the last one that the global controls act on. */
  range(): [number, number];
  onEdit(): void;
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / (values.length || 1);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

interface GroupCard {
  id: ParameterGroup;
  keys: Parameter[];
  levelInput: HTMLInputElement;
  levelOutput: HTMLOutputElement;
  link: HTMLInputElement;
}

const CONTOURS: { id: GroupContour; glyph: string; label: string }[] = [
  { id: "headSolo", glyph: "♪", label: "Head–Solo" },
  { id: "latePeak", glyph: "⌒", label: "Late peak" },
  { id: "arch", glyph: "⌢", label: "Arch" },
  { id: "waves", glyph: "∿", label: "Waves" },
  { id: "flat", glyph: "—", label: "Flat" },
];

export function createLevels(container: HTMLElement, options: LevelOptions) {
  const cards: GroupCard[] = [];

  for (const group of PARAMETER_GROUPS) {
    const keys = PARAMETERS.filter((p) => p.group === group.id).map((p) => p.key);

    const card = document.createElement("section");
    card.className = "trend-card";
    card.dataset.group = group.id;

    const head = document.createElement("div");
    head.className = "trend-head";
    const title = document.createElement("h3");
    title.textContent = group.title;

    const linkLabel = document.createElement("label");
    linkLabel.className = "trend-link";
    linkLabel.title = "When enabled, moving any lane slider in this group shifts the whole group together.";
    const link = document.createElement("input");
    link.type = "checkbox";
    linkLabel.append(link, " Link");
    head.append(title, linkLabel);

    // 1. Group Level control (moves all curves in the group while keeping their shapes).
    const levelRow = document.createElement("label");
    levelRow.className = "trend-row";
    const levelName = document.createElement("span");
    levelName.textContent = "Level";
    const levelInput = document.createElement("input");
    levelInput.type = "range";
    levelInput.min = "0";
    levelInput.max = "100";
    levelInput.setAttribute("aria-label", `${group.title} level`);
    const levelOutput = document.createElement("output");
    levelRow.append(levelName, levelInput, levelOutput);

    // 2. Climax Position control: shifts musical peak earlier or later with a natural soft ending.
    const focusRow = document.createElement("label");
    focusRow.className = "trend-row";
    const focusName = document.createElement("span");
    focusName.textContent = "Climax";
    focusName.title = "Shift where the peak sits (early vs. late climax) while still easing off at the end.";
    const focusInput = document.createElement("input");
    focusInput.type = "range";
    focusInput.min = "-100";
    focusInput.max = "100";
    focusInput.value = "0";
    focusInput.setAttribute("aria-label", `${group.title} climax position`);
    const focusOutput = document.createElement("output");
    focusOutput.textContent = "mid";
    focusRow.append(focusName, focusInput, focusOutput);

    // 3. Contrast control: compresses or expands dynamic range around the curve mean.
    const contrastRow = document.createElement("label");
    contrastRow.className = "trend-row";
    const contrastName = document.createElement("span");
    contrastName.textContent = "Contrast";
    contrastName.title = "Smooth out curves toward steady, or amplify their highs and lows.";
    const contrastInput = document.createElement("input");
    contrastInput.type = "range";
    contrastInput.min = "-100";
    contrastInput.max = "100";
    contrastInput.value = "0";
    contrastInput.setAttribute("aria-label", `${group.title} dynamic contrast`);
    const contrastOutput = document.createElement("output");
    contrastOutput.textContent = "0";
    contrastRow.append(contrastName, contrastInput, contrastOutput);

    // 4. Musical contour chips centered on each curve's current level.
    const chips = document.createElement("div");
    chips.className = "trend-chips";
    for (const { id, glyph, label } of CONTOURS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "trend-chip";
      btn.textContent = `${glyph} ${label}`;
      btn.title = `Shape ${group.title} into a ${label.toLowerCase()} contour over the selected range`;
      btn.addEventListener("click", () => {
        const curves = options.curves();
        const [a, b] = options.range();
        for (const key of keys) {
          const slice = curves[key].slice(a, b);
          curves[key].splice(a, slice.length, ...shapeContour(slice, id));
        }
        syncCard(groupCard, a, b);
        options.onEdit();
      });
      chips.append(btn);
    }

    card.append(head, levelRow, focusRow, contrastRow, chips);
    container.append(card);

    const groupCard: GroupCard = { id: group.id, keys, levelInput, levelOutput, link };
    cards.push(groupCard);

    // Level drag interaction
    let levelBefore: { at: number; startGroupMean: number; items: { key: Parameter; values: number[]; startMean: number }[] } | undefined;
    levelInput.addEventListener("input", () => {
      const curves = options.curves();
      if (!levelBefore) {
        const [a, b] = options.range();
        const items = keys.map((key) => {
          const values = curves[key].slice(a, b);
          return { key, values, startMean: mean(values) };
        });
        levelBefore = { at: a, startGroupMean: mean(items.map((x) => x.startMean)), items };
      }
      const delta = Number(levelInput.value) / 100 - levelBefore.startGroupMean;
      for (const item of levelBefore.items) {
        curves[item.key].splice(levelBefore.at, item.values.length, ...shiftTo(item.values, clamp01(item.startMean + delta)));
      }
      levelOutput.textContent = levelInput.value;
      options.onEdit();
    });
    levelInput.addEventListener("change", () => (levelBefore = undefined));

    // Climax position drag: shifts peak earlier/later while keeping ending soft; springs back to center on release.
    let focusBefore: { at: number; items: { key: Parameter; values: number[] }[] } | undefined;
    focusInput.addEventListener("input", () => {
      const curves = options.curves();
      if (!focusBefore) {
        const [a, b] = options.range();
        focusBefore = { at: a, items: keys.map((key) => ({ key, values: curves[key].slice(a, b) })) };
      }
      const v = Number(focusInput.value);
      for (const item of focusBefore.items) {
        curves[item.key].splice(focusBefore.at, item.values.length, ...focusCurve(item.values, v / 100));
      }
      focusOutput.textContent = Math.abs(v) < 10 ? "mid" : v > 0 ? "late" : "early";
      options.onEdit();
    });
    focusInput.addEventListener("change", () => {
      focusBefore = undefined;
      focusInput.value = "0";
      focusOutput.textContent = "mid";
    });

    // Contrast drag: smooths or expands dynamic range around the mean; springs back to 0 on release.
    let contrastBefore: { at: number; items: { key: Parameter; values: number[] }[] } | undefined;
    contrastInput.addEventListener("input", () => {
      const curves = options.curves();
      if (!contrastBefore) {
        const [a, b] = options.range();
        contrastBefore = { at: a, items: keys.map((key) => ({ key, values: curves[key].slice(a, b) })) };
      }
      const v = Number(contrastInput.value);
      for (const item of contrastBefore.items) {
        curves[item.key].splice(contrastBefore.at, item.values.length, ...contrastCurve(item.values, v / 100));
      }
      contrastOutput.textContent = (v > 0 ? "+" : "") + String(v);
      options.onEdit();
    });
    contrastInput.addEventListener("change", () => {
      contrastBefore = undefined;
      contrastInput.value = "0";
      contrastOutput.textContent = "0";
    });
  }

  function syncCard(card: GroupCard, a: number, b: number) {
    const curves = options.curves();
    const groupMean = mean(card.keys.map((k) => mean(curves[k].slice(a, b))));
    const val = String(Math.round(groupMean * 100));
    if (document.activeElement !== card.levelInput) card.levelInput.value = val;
    card.levelOutput.textContent = val;
  }

  return {
    /** Returns true when individual lane sliders in `group` should move together. */
    isLinked(group: ParameterGroup): boolean {
      return cards.find((c) => c.id === group)?.link.checked ?? false;
    },
    /** Updates every group card's level readout from the current curves. */
    sync() {
      const [a, b] = options.range();
      for (const card of cards) syncCard(card, a, b);
    },
  };
}
