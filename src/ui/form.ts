// The Form view: fast builder for short and large jazz forms.
// Consecutive choruses with the same role (Theme or Soloist #) are grouped into
// editable sections so even 12–24 chorus forms take just a few clicks to build
// or resize. Individual chorus overrides remain accessible under Details.

import type { ChorusPlan, Feel } from "../engine/types";

export const MAX_CHORUSES = 24;

export interface FormSection {
  start: number;
  count: number;
  isTheme: boolean;
  soloist: number;
  bass: Feel;
  drums: Feel;
  sameParts: boolean;
  mixedBass: boolean;
  mixedDrums: boolean;
}

export type FeelPart = "bass" | "drums" | "both";

export interface FormOptions {
  choruses(): ChorusPlan[];
  /** True if the melody is played in this chorus (1-based). */
  isTheme(chorus: number): boolean;
  /** 0-based soloist index for this chorus, or undefined if unassigned. */
  soloist(index: number): number | undefined;
  /** Bars of one chorus. */
  bars(): number;
  ending(): string;
  hasMelody(): boolean;
  /** No chorus can be added or removed while the band plays. */
  locked(): boolean;
  setTheme(chorus: number, theme: boolean): void;
  setSoloist(index: number, soloist: number): void;
  setFeel(index: number, part: FeelPart, feel: Feel): void;
  /** Inserts a copy of a chorus after it. */
  repeat(index: number): void;
  remove(index: number): void;
  /** Theme, `soloists` × `perSolo` solo choruses, theme (or solo-only when `noHead`). */
  standard(soloists: number, perSolo: number, noHead?: boolean): void;
  /** Appends a new section of `count` choruses. */
  addSection(opts: { theme: boolean; soloist: number; count: number; feel: Feel }): void;
  /** Adds or removes one chorus inside a section. */
  resizeSection(start: number, count: number, delta: 1 | -1): void;
  /** Moves a section up (-1) or down (+1) in the form. */
  moveSection(start: number, count: number, dir: -1 | 1): void;
  /** Removes an entire section. */
  removeSection(start: number, count: number): void;
  /** Updates the role/soloist of every chorus in a section. */
  setSectionRole(start: number, count: number, theme: boolean, soloist: number): void;
  /** Updates bass, drums, or both feels for every chorus in a section. */
  setSectionFeel(start: number, count: number, part: FeelPart, feel: Feel): void;
}

const FEELS: [Feel, string][] = [
  ["swing", "swing"],
  ["halftime", "half-time"],
  ["ballad", "ballad"],
  ["bossa", "bossa nova"],
  ["samba", "samba"],
  ["afro", "afro-cuban"],
  ["funk", "jazz-funk"],
  ["blues", "blues shuffle"],
];

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") =>
  Object.assign(document.createElement(tag), { textContent: text, className });

const QUICK_TEMPLATES: { label: string; soloists: number; perSolo: number; noHead?: boolean }[] = [
  { label: "Head – 1×2 – Head", soloists: 1, perSolo: 2 },
  { label: "Head – 2×2 – Head", soloists: 2, perSolo: 2 },
  { label: "Head – 3×2 – Head", soloists: 3, perSolo: 2 },
  { label: "Jam (Head · 4×2 · Head)", soloists: 4, perSolo: 2 },
  { label: "Blues (Head · 3×3 · Head)", soloists: 3, perSolo: 3 },
  { label: "Solo practice (4 ch.)", soloists: 1, perSolo: 4, noHead: true },
];

export function createForm(root: HTMLElement, options: FormOptions) {
  let soloists = 2;
  let perSolo = 2;
  let addRole: "theme" | number = 0;
  let addCount = 2;
  let addFeel: Feel = "swing";
  let sounding = -1;
  let timeline: HTMLElement[] = [];
  const splitSections = new Set<number>();
  const splitRows = new Set<number>();

  function button(text: string, act: () => void, disabled = false, className = "") {
    const node = element("button", text, className);
    node.type = "button";
    node.disabled = disabled;
    node.addEventListener("click", act);
    return node;
  }

  function feelLabel(id: Feel): string {
    return FEELS.find(([f]) => f === id)![1];
  }

  function feelSelect(label: string, current: Feel | "", onPick: (feel: Feel) => void): HTMLLabelElement {
    const sel = element("select");
    for (const [id, text] of FEELS) sel.add(new Option(text, id, false, current === id));
    if (current === "") sel.add(new Option("mixed", "", true, true));
    sel.addEventListener("change", () => {
      if (sel.value) onPick(sel.value as Feel);
    });
    const wrap = element("label", `${label} `, "style-inline");
    wrap.append(sel);
    return wrap;
  }

  function buildFeelGroup(opts: {
    bass: Feel;
    drums: Feel;
    sameParts: boolean;
    mixedBass: boolean;
    mixedDrums: boolean;
    split: boolean;
    onSplitChange: (split: boolean) => void;
    onPick: (part: FeelPart, feel: Feel) => void;
  }): HTMLElement[] {
    const separate = opts.split || !opts.sameParts;
    if (!separate) {
      const toggle = button("⇄", () => opts.onSplitChange(true), false, "feel-split-btn");
      toggle.title = "Set bass and drums styles separately";
      return [feelSelect("Style", opts.mixedDrums ? "" : opts.drums, (feel) => opts.onPick("both", feel)), toggle];
    }
    const toggle = button("⇄", () => opts.onSplitChange(false), false, "feel-split-btn active");
    toggle.title = "Use one shared style for bass and drums";
    return [
      feelSelect("Bass", opts.mixedBass ? "" : opts.bass, (feel) => opts.onPick("bass", feel)),
      feelSelect("Drums", opts.mixedDrums ? "" : opts.drums, (feel) => opts.onPick("drums", feel)),
      toggle,
    ];
  }

  function groupSections(choruses: ChorusPlan[]): FormSection[] {
    const sections: FormSection[] = [];
    let i = 0;
    while (i < choruses.length) {
      const isTheme = options.isTheme(i + 1);
      const soloist = options.soloist(i) ?? 0;
      let end = i + 1;
      while (end < choruses.length) {
        const nextTheme = options.isTheme(end + 1);
        if (nextTheme !== isTheme) break;
        if (!isTheme && (options.soloist(end) ?? 0) !== soloist) break;
        end++;
      }
      const slice = choruses.slice(i, end);
      const sameParts = slice.every((c) => c.bass === c.drums);
      const mixedBass = slice.some((c) => c.bass !== slice[0].bass);
      const mixedDrums = slice.some((c) => c.drums !== slice[0].drums);
      sections.push({
        start: i,
        count: end - i,
        isTheme,
        soloist,
        bass: slice[0].bass,
        drums: slice[0].drums,
        sameParts,
        mixedBass,
        mixedDrums,
      });
      i = end;
    }
    return sections;
  }

  function render() {
    const choruses = options.choruses();
    const locked = options.locked();
    const sections = groupSections(choruses);
    const totalBars = choruses.length * options.bars();

    // 1. Visual timeline overview
    const overview = element("div", "", "form-line");
    timeline = [];
    for (const sec of sections) {
      for (let k = 0; k < sec.count; k++) {
        const c = choruses[sec.start + k];
        const block = element("div", "", sec.isTheme ? "form-block theme" : "form-block");
        if (!sec.isTheme) block.dataset.soloist = String(sec.soloist % 4);
        block.append(
          element("strong", sec.isTheme ? "Theme" : `Solo ${sec.soloist + 1}`),
          ...(sec.count > 1 ? [element("small", `${k + 1}/${sec.count}`)] : []),
          element("span", c.bass === c.drums ? feelLabel(c.drums) : `${feelLabel(c.bass)} / ${feelLabel(c.drums)}`),
        );
        timeline.push(block);
      }
    }
    const ends = element("div", "", "form-block end");
    ends.append(element("strong", "End"), element("span", options.ending()));
    overview.append(element("div", "Count-in", "form-block end"), ...timeline, ends);

    // 2. Quick 1-click form templates + custom N x M setup
    const quickCard = element("div", "", "form-builder card");

    const tplRow = element("div", "", "form-templates");
    tplRow.append(element("span", "Quick forms", "form-sec-label"));
    for (const tpl of QUICK_TEMPLATES) {
      tplRow.append(
        button(
          tpl.label,
          () => {
            soloists = tpl.soloists;
            perSolo = tpl.perSolo;
            options.standard(tpl.soloists, tpl.perSolo, tpl.noHead);
          },
          locked,
          "trend-chip",
        ),
      );
    }

    const customRow = element("div", "", "controls form-custom");
    const soloistsInput = element("input");
    Object.assign(soloistsInput, { type: "number", min: "0", max: "6", value: String(soloists) });
    soloistsInput.addEventListener("change", () => (soloists = Math.min(6, Math.max(0, Math.round(Number(soloistsInput.value)) || 0))));
    const perSoloInput = element("input");
    Object.assign(perSoloInput, { type: "number", min: "1", max: "6", value: String(perSolo) });
    perSoloInput.addEventListener("change", () => (perSolo = Math.min(6, Math.max(1, Math.round(Number(perSoloInput.value)) || 1))));
    const l1 = element("label", "Soloists ");
    l1.append(soloistsInput);
    const l2 = element("label", "Choruses each ");
    l2.append(perSoloInput);

    // "+ Add section" inline builder
    const rolePick = element("select");
    rolePick.add(new Option("Theme", "theme", false, addRole === "theme"));
    for (let s = 0; s < 6; s++) rolePick.add(new Option(`Soloist ${s + 1}`, String(s), false, addRole === s));
    rolePick.addEventListener("change", () => (addRole = rolePick.value === "theme" ? "theme" : Number(rolePick.value)));

    const countPick = element("select");
    for (const n of [1, 2, 3, 4, 6]) countPick.add(new Option(`${n} ch.`, String(n), false, addCount === n));
    countPick.addEventListener("change", () => (addCount = Number(countPick.value)));

    const feelPick = element("select");
    for (const [id, text] of FEELS) feelPick.add(new Option(text, id, false, addFeel === id));
    feelPick.addEventListener("change", () => (addFeel = feelPick.value as Feel));

    const addBtn = button(
      "+ Add section",
      () => {
        options.addSection({
          theme: addRole === "theme",
          soloist: addRole === "theme" ? 0 : addRole,
          count: addCount,
          feel: addFeel,
        });
        // Auto-advance default soloist for the next quick addition!
        if (typeof addRole === "number") addRole = (addRole + 1) % 6;
      },
      locked || choruses.length >= MAX_CHORUSES,
      "primary",
    );

    customRow.append(
      l1,
      l2,
      button("Build Head – Solos – Head", () => options.standard(soloists, perSolo), locked),
      element("span", "│", "form-sep"),
      rolePick,
      countPick,
      feelPick,
      addBtn,
    );

    quickCard.append(tplRow, customRow);

    // 3. Section list (grouped choruses — clean even for 12–24 chorus forms!)
    const sectionList = element("div", "", "form-sections");
    sections.forEach((sec, idx) => {
      const card = element("div", "", "form-section");
      if (sec.isTheme) card.classList.add("theme");
      else card.dataset.soloist = String(sec.soloist % 4);

      const rangeText = sec.count === 1 ? `Chorus ${sec.start + 1}` : `Choruses ${sec.start + 1}–${sec.start + sec.count}`;
      const badge = element("div", "", "form-sec-head");
      badge.append(
        element("strong", sec.isTheme ? "Theme" : `Solo ${sec.soloist + 1}`),
        element("span", rangeText, "hint"),
      );

      // Count stepper [- N +]
      const stepper = element("div", "", "form-stepper");
      stepper.append(
        button("−", () => options.resizeSection(sec.start, sec.count, -1), locked || choruses.length <= 1, "step-btn"),
        element("span", `${sec.count} ch.`, "step-val"),
        button("+", () => options.resizeSection(sec.start, sec.count, 1), locked || choruses.length >= MAX_CHORUSES, "step-btn"),
      );

      // Role / soloist selector
      const secRole = element("select");
      secRole.add(new Option("Theme", "theme", false, sec.isTheme));
      for (let s = 0; s < 6; s++) secRole.add(new Option(`Soloist ${s + 1}`, String(s), false, !sec.isTheme && sec.soloist === s));
      secRole.addEventListener("change", () => {
        const theme = secRole.value === "theme";
        options.setSectionRole(sec.start, sec.count, theme, theme ? sec.soloist : Number(secRole.value));
      });

      const feelNodes = buildFeelGroup({
        bass: sec.bass,
        drums: sec.drums,
        sameParts: sec.sameParts,
        mixedBass: sec.mixedBass,
        mixedDrums: sec.mixedDrums,
        split: splitSections.has(sec.start),
        onSplitChange: (split) => {
          if (split) {
            splitSections.add(sec.start);
            render();
          } else {
            splitSections.delete(sec.start);
            options.setSectionFeel(sec.start, sec.count, "both", sec.drums);
          }
        },
        onPick: (part, feel) => options.setSectionFeel(sec.start, sec.count, part, feel),
      });

      const actions = element("div", "", "form-sec-actions");
      actions.append(
        button("↑", () => options.moveSection(sec.start, sec.count, -1), locked || idx === 0, "step-btn"),
        button("↓", () => options.moveSection(sec.start, sec.count, 1), locked || idx === sections.length - 1, "step-btn"),
        button("×", () => options.removeSection(sec.start, sec.count), locked || choruses.length <= sec.count, "step-btn"),
      );

      card.append(badge, stepper, secRole, ...feelNodes, actions);
      sectionList.append(card);
    });

    // 4. Optional per-chorus details fold for fine-grained feel switches mid-solo
    const details = element("details", "", "fold");
    details.append(element("summary", `Per-chorus details (${choruses.length} choruses)`));
    for (let i = 0; i < choruses.length; i++) {
      const c = choruses[i];
      const row = element("div", "", "form-row");
      const isTheme = options.isTheme(i + 1);
      const roles = element("div", "", "segmented");
      for (const theme of [true, false]) {
        const pick = button(theme ? "Theme" : "Solo", () => options.setTheme(i + 1, theme));
        pick.setAttribute("aria-pressed", String(isTheme === theme));
        roles.append(pick);
      }
      const soloPick = element("select");
      soloPick.disabled = isTheme;
      for (let s = 0; s < 6; s++) soloPick.add(new Option(`Soloist ${s + 1}`, String(s), false, (options.soloist(i) ?? 0) === s));
      soloPick.addEventListener("change", () => options.setSoloist(i, Number(soloPick.value)));

      const rowFeels = buildFeelGroup({
        bass: c.bass,
        drums: c.drums,
        sameParts: c.bass === c.drums,
        mixedBass: false,
        mixedDrums: false,
        split: splitRows.has(i),
        onSplitChange: (split) => {
          if (split) {
            splitRows.add(i);
            render();
          } else {
            splitRows.delete(i);
            options.setFeel(i, "both", c.drums);
          }
        },
        onPick: (part, feel) => options.setFeel(i, part, feel),
      });
      row.append(
        element("span", `Chorus ${i + 1}`, "form-name"),
        roles,
        soloPick,
        ...rowFeels,
        button("Repeat", () => options.repeat(i), locked || choruses.length >= MAX_CHORUSES),
        button("Remove", () => options.remove(i), locked || choruses.length === 1),
      );
      details.append(row);
    }

    const notes = [
      `${choruses.length} choruses (${totalBars} bars), then ${options.ending()}.`,
      options.hasMelody() ? "" : "Add a melody in Score to distinguish Theme from Solo; Style presets already use your soloist sections.",
      locked ? "Stop the band to add, move, or remove choruses." : "",
    ];
    root.replaceChildren(overview, element("p", notes.filter(Boolean).join(" "), "hint"), quickCard, sectionList, details);
    mark(sounding);
  }

  /** Marks the chorus that is sounding. */
  function mark(chorus: number) {
    sounding = chorus;
    timeline.forEach((block, i) => block.classList.toggle("now", i === chorus));
  }

  return { render, mark };
}
