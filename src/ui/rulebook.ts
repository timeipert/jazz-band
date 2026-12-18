// Two views that make the chord playing transparent: the list of voicing rules,
// each of which can be switched off or weighted, and a "lens" on single chords
// that shows the notes, the points each rule gave them, and the next best choices.

import { chordStaff } from "./notation";
import type { Voicing } from "../engine/comping";
import { chordTabSummary, fretAssignment, GUITAR_TUNING } from "../engine/guitar";
import { DEFAULT_WEIGHTS, RULE_GROUPS, RULES, ruleLabel, total } from "../engine/rules";
import type { Penalties, RuleId, RuleWeights } from "../engine/rules";

const NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
export const noteName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

// --- the rules --------------------------------------------------------------

export function createRulePanel(container: HTMLElement, weights: RuleWeights, onChange: () => void) {
  /** The strength a rule returns to when it is switched on again. */
  const strength = { ...DEFAULT_WEIGHTS };

  function render() {
    container.replaceChildren(
      ...RULE_GROUPS.map((group) => {
        const block = element("fieldset", "rules");
        block.append(element("legend", "", group.title));
        for (const rule of RULES.filter((r) => r.group === group.id)) block.append(row(rule.id, rule.label, rule.help));
        return block;
      }),
    );
  }

  function row(id: RuleId, label: string, help: string) {
    const line = element("div", "rule");
    const box = element("input");
    box.type = "checkbox";
    box.checked = weights[id] > 0;
    box.id = `rule-${id}`;
    const text = element("label");
    text.htmlFor = box.id;
    text.append(element("span", "rule-name", label), element("span", "rule-help", help));
    const slider = element("input");
    slider.type = "range";
    slider.min = "0.25";
    slider.max = "2";
    slider.step = "0.25";
    slider.value = String(weights[id] || strength[id]);
    slider.disabled = !box.checked;
    slider.setAttribute("aria-label", `Strength of: ${label}`);
    const value = element("output", "", box.checked ? `${Math.round(weights[id] * 100)} %` : "off");
    const set = () => {
      strength[id] = Number(slider.value);
      weights[id] = box.checked ? strength[id] : 0;
      slider.disabled = !box.checked;
      value.textContent = box.checked ? `${Math.round(weights[id] * 100)} %` : "off";
      onChange();
    };
    box.addEventListener("change", set);
    slider.addEventListener("input", set);
    line.append(box, text, slider, value);
    return line;
  }

  render();
  return {
    reset() {
      Object.assign(weights, DEFAULT_WEIGHTS);
      Object.assign(strength, DEFAULT_WEIGHTS);
      render();
      onChange();
    },
  };
}

// --- the chord lens ---------------------------------------------------------

export interface LensOptions {
  voicings(): Voicing[];
  /** "Chorus 2, bar 5, beat 3" for a song beat. */
  place(beat: number): string;
  listen(notes: number[]): void;
  /** True when the chord instrument is a guitar, so the lens shows fretboard + TAB. */
  isGuitar?(): boolean;
}

export function createLens(container: HTMLElement, options: LensOptions) {
  let index = 0;

  function show(next = index) {
    const all = options.voicings();
    index = Math.min(all.length - 1, Math.max(0, next));
    const v = all[index];
    if (!v) return container.replaceChildren();
    const guitar = options.isGuitar?.() ?? false;

    const head = element("div", "lens-head");
    const back = element("button", "", "◀");
    back.setAttribute("aria-label", "Previous chord");
    back.disabled = index === 0;
    back.addEventListener("click", () => show(index - 1));
    const on = element("button", "", "▶");
    on.setAttribute("aria-label", "Next chord");
    on.disabled = index === all.length - 1;
    on.addEventListener("click", () => show(index + 1));
    const title = element("strong", "", v.chord);
    head.append(back, on, title, element("span", "", `${options.place(v.beat)} · chord ${index + 1} of ${all.length}`));

    const note = v.moved
      ? element("p", "hint", `Played as an ${v.moved === "approach" ? "approach chord, a half step off" : "passing chord, a scale step up"}. The points below belong to the voicing it was made from.`)
      : element("p", "hint", "Fewer points are better. Points include the step from the chord before.");

    const diagram = guitar ? fretboard(v.notes) : keyboard(v.notes);
    container.replaceChildren(head, diagram, note, choice("Played", v.chord, v.notes, v.family, v.penalties, guitar));
    const others = v.alternatives();
    if (others.length > 0) {
      container.append(element("p", "lens-sub", "Next best for this spot"));
      for (const a of others) container.append(choice("", v.chord, a.notes, a.family, a.penalties, guitar));
    }
  }

  function choice(label: string, symbol: string, notes: number[], family: RuleId, penalties: Penalties, guitar: boolean) {
    const line = element("div", "choice");
    const listen = element("button", "", "Listen");
    listen.addEventListener("click", () => options.listen(notes));
    const reasons = (Object.entries(penalties) as [RuleId, number][])
      .filter(([, x]) => x >= 0.05)
      .sort((a, b) => b[1] - a[1])
      .map(([id, x]) => `${id === family ? "fits colour and loudness less" : ruleLabel(id)} ${x.toFixed(1)}`)
      .join(" · ");
    const pos = guitar ? fretAssignment(notes) : null;
    const fretText = pos ? ` · tab [${chordTabSummary(pos)}]` : "";
    const text = element("div");
    text.append(
      element("div", "choice-notes", `${label ? `${label}: ` : ""}${notes.map(noteName).join(" ")}${fretText} (${ruleLabel(family).toLowerCase()}), ${total(penalties).toFixed(1)} points`),
      element("div", "rule-help", reasons || "nothing against it"),
    );
    line.append(chordStaff(notes, symbol, guitar), text, listen);
    return line;
  }

  return {
    show,
    /** Shows the chord that sounds at a song beat. */
    follow(beat: number) {
      const all = options.voicings();
      let at = 0;
      while (at + 1 < all.length && all[at + 1].beat <= beat + 1e-9) at++;
      if (at !== index) show(at);
    },
  };
}

/** A horizontal 6-string fretboard (frets 0–15) showing the exact guitar voicing. */
function fretboard(notes: number[]): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  const pos = fretAssignment(notes) ?? [];
  const byStr = new Map(pos.map((p) => [p.str, p]));
  svg.setAttribute("class", "fretboard");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", pos.length ? `Guitar frets ${chordTabSummary(pos)}` : `Notes ${notes.map(noteName).join(", ")}`);

  const frets = 15;
  const x0 = 32;
  const fw = 27;
  const y0 = 10;
  const sg = 11;
  svg.setAttribute("viewBox", `0 0 ${x0 + frets * fw + 14} ${y0 + 5 * sg + 20}`);
  const add = (tag: string, attributes: Record<string, string | number>) => {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, String(v));
    svg.append(node);
    return node;
  };

  // Fret markers (single dot on 3, 5, 7, 9, 15; double dot on 12).
  for (const f of [3, 5, 7, 9, 12, 15]) {
    const cx = x0 + (f - 0.5) * fw;
    if (f === 12) {
      add("circle", { cx, cy: y0 + 1.5 * sg, r: 2.3, fill: "currentColor", opacity: 0.22 });
      add("circle", { cx, cy: y0 + 3.5 * sg, r: 2.3, fill: "currentColor", opacity: 0.22 });
    } else {
      add("circle", { cx, cy: y0 + 2.5 * sg, r: 2.5, fill: "currentColor", opacity: 0.22 });
    }
  }

  // Nut and fret wires + fret numbers below.
  for (let f = 0; f <= frets; f++) {
    const x = x0 + f * fw;
    add("line", { x1: x, y1: y0, x2: x, y2: y0 + 5 * sg, stroke: "currentColor", "stroke-width": f === 0 ? 3.2 : 1, opacity: f === 0 ? 0.85 : 0.3 });
    if ([0, 3, 5, 7, 9, 12, 15].includes(f)) {
      add("text", { x: f === 0 ? x : x - fw / 2, y: y0 + 5 * sg + 15, "font-size": 8.5, "text-anchor": "middle", fill: "currentColor", opacity: 0.65 }).textContent = String(f);
    }
  }

  // Strings (1 = high e at top, 6 = low E at bottom, matching TAB order).
  for (const tune of GUITAR_TUNING) {
    const row = tune.str - 1;
    const y = y0 + row * sg;
    add("line", { x1: x0, y1: y, x2: x0 + frets * fw, y2: y, stroke: "currentColor", "stroke-width": 0.8 + (tune.str - 1) * 0.18, opacity: 0.65 });
    add("text", { x: 8, y: y + 3, "font-size": 8.5, fill: "currentColor", opacity: 0.75 }).textContent = tune.name;

    const hit = byStr.get(tune.str);
    if (!hit) {
      add("text", { x: x0 - 11, y: y + 3.2, "font-size": 9, "text-anchor": "middle", fill: "currentColor", opacity: 0.45 }).textContent = "×";
    } else if (hit.fret === 0) {
      add("circle", { cx: x0 - 11, cy: y, r: 3.6, fill: "none", stroke: "var(--accent)", "stroke-width": 1.6 });
    } else if (hit.fret <= frets) {
      const cx = x0 + (hit.fret - 0.5) * fw;
      add("circle", { cx, cy: y, r: 5.2, fill: "var(--accent)" });
      add("text", { x: cx, y: y + 2.6, "font-size": 6.8, "font-weight": 700, "text-anchor": "middle", fill: "var(--accent-fg)" }).textContent = String(hit.fret);
    } else {
      add("text", { x: x0 + frets * fw + 7, y: y + 3, "font-size": 8, fill: "var(--accent)" }).textContent = String(hit.fret);
    }
  }
  return svg;
}

/** A piano keyboard from E2 to C6 with the sounding keys marked. */
function keyboard(notes: number[]): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "keyboard");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Keys ${notes.map(noteName).join(", ")}`);
  const black = (m: number) => [1, 3, 6, 8, 10].includes(m % 12);
  const keys = Array.from({ length: 84 - 40 + 1 }, (_, i) => 40 + i);
  const whites = keys.filter((m) => !black(m));
  const w = 14;
  svg.setAttribute("viewBox", `0 0 ${whites.length * w + 1} 62`);
  const add = (tag: string, attributes: Record<string, string | number>) => {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, String(v));
    svg.append(node);
    return node;
  };
  const x = (m: number) => whites.filter((k) => k < m).length * w;
  for (const m of whites) {
    add("rect", { x: x(m) + 0.5, y: 0.5, width: w, height: 50, fill: "#fff", stroke: "#000" });
    if (notes.includes(m)) add("circle", { cx: x(m) + w / 2 + 0.5, cy: 42, r: 4.5, fill: "#000" });
    if (m % 12 === 0) add("text", { x: x(m) + 2, y: 60, "font-size": 8, fill: "currentColor" }).textContent = noteName(m);
  }
  for (const m of keys.filter(black)) {
    add("rect", { x: x(m) - 4, y: 0.5, width: 9, height: 30, fill: "#000" });
    if (notes.includes(m)) add("circle", { cx: x(m) + 0.5, cy: 23, r: 3, fill: "#fff" });
  }
  return svg;
}
