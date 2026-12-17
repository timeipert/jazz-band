// The Form view: the whole piece from the count-in to the final chord. Each
// chorus (one pass through the chords) has its role, theme or solo, and the
// feel of bass and drums; choruses are added, repeated and removed here.

import type { ChorusPlan, Feel } from "../engine/types";

export const MAX_CHORUSES = 12;

export interface FormOptions {
  choruses(): ChorusPlan[];
  /** True if the melody is played in this chorus (1-based). */
  isTheme(chorus: number): boolean;
  /** Bars of one chorus. */
  bars(): number;
  ending(): string;
  hasMelody(): boolean;
  /** No chorus can be added or removed while the band plays. */
  locked(): boolean;
  setTheme(chorus: number, theme: boolean): void;
  setFeel(index: number, part: "bass" | "drums", feel: Feel): void;
  /** Inserts a copy of a chorus after it. */
  repeat(index: number): void;
  remove(index: number): void;
  /** Theme, a number of solo choruses, theme. */
  standard(solos: number): void;
}

const FEELS: [Feel, string][] = [["swing", "swing"], ["halftime", "half-time"], ["bossa", "bossa nova"]];

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") => Object.assign(document.createElement(tag), { textContent: text, className });

export function createForm(root: HTMLElement, options: FormOptions) {
  let solos = 2;
  let sounding = -1;
  let timeline: HTMLElement[] = [];

  function button(text: string, act: () => void, disabled = false) {
    const node = element("button", text);
    node.type = "button";
    node.disabled = disabled;
    node.addEventListener("click", act);
    return node;
  }

  function render() {
    const choruses = options.choruses();
    const locked = options.locked();
    const role = (i: number) => (options.isTheme(i + 1) ? "Theme" : "Solo");

    const overview = element("div", "", "form-line");
    timeline = choruses.map((c, i) => {
      const block = element("div", "", options.isTheme(i + 1) ? "form-block theme" : "form-block");
      block.append(element("strong", role(i)), element("span", FEELS.find(([id]) => id === c.drums)![1]));
      return block;
    });
    const ends = element("div", "", "form-block end");
    ends.append(element("strong", "End"), element("span", options.ending()));
    overview.append(element("div", "Count-in", "form-block end"), ...timeline, ends);

    const count = element("input");
    Object.assign(count, { type: "number", min: "0", max: String(MAX_CHORUSES - 2), value: String(solos) });
    count.addEventListener("change", () => (solos = Math.min(MAX_CHORUSES - 2, Math.max(0, Math.round(Number(count.value)) || 0))));
    const label = element("label", "Solo choruses ");
    label.append(count);
    const quick = element("div", "", "controls");
    quick.append(label, button("Set up theme – solos – theme", () => options.standard(solos), locked));

    const rows = choruses.map((c, i) => {
      const row = element("div", "", "form-row");
      const roles = element("div", "", "segmented");
      for (const theme of [true, false]) {
        const pick = button(theme ? "Theme" : "Solo", () => options.setTheme(i + 1, theme));
        pick.setAttribute("aria-pressed", String(options.isTheme(i + 1) === theme));
        roles.append(pick);
      }
      const feel = (part: "bass" | "drums", name: string) => {
        const select = element("select");
        for (const [id, text] of FEELS) select.add(new Option(text, id, false, c[part] === id));
        select.addEventListener("change", () => options.setFeel(i, part, select.value as Feel));
        const wrap = element("label", `${name} `);
        wrap.append(select);
        return wrap;
      };
      row.append(
        element("span", `Chorus ${i + 1}`, "form-name"),
        roles,
        feel("bass", "Bass"),
        feel("drums", "Drums"),
        button("Repeat", () => options.repeat(i), locked || choruses.length >= MAX_CHORUSES),
        button("Remove", () => options.remove(i), locked || choruses.length === 1),
      );
      return row;
    });

    const notes = [
      `${choruses.length} × ${options.bars()} bars, then the final chord.`,
      options.hasMelody() ? "" : "No melody is written yet, so theme and solo choruses sound alike (Score view).",
      locked ? "Stop the band to add or remove choruses." : "",
    ];
    root.replaceChildren(overview, element("p", notes.filter(Boolean).join(" "), "hint"), quick, ...rows);
    mark(sounding);
  }

  /** Marks the chorus that is sounding. */
  function mark(chorus: number) {
    sounding = chorus;
    timeline.forEach((block, i) => block.classList.toggle("now", i === chorus));
  }

  return { render, mark };
}
