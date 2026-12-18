// The pianist's rhythm figures, drawn on a grid of eighths: each can be switched
// off, preferred or heard alone, and own figures can be drawn.

import { eighthsOf, FIGURES, figuresOfStyle } from "../engine/figures";
import type { Figure, FigureStyle, RhythmSettings, Stab } from "../engine/figures";

const STYLES: { id: FigureStyle; name: string }[] = [
  { id: "swing", name: "Swing" },
  { id: "twoFeel", name: "Two-feel" },
  { id: "ballad", name: "Ballad" },
  { id: "bossa", name: "Bossa nova" },
  { id: "samba", name: "Samba" },
  { id: "afro", name: "Afro-Cuban" },
  { id: "funk", name: "Jazz-Funk" },
  ...["3/4", "5/4", "6/8", "6/4", "7/4", "2/4", "12/8", "2/2", "3/2"].map((id) => ({ id, name: id })),
];

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

/** The two bars of a figure as sixteen boxes; a filled run is a chord and its length. */
export function figurePicture(stabs: Stab[], perBar = 8): HTMLElement {
  const grid = element("div", "figure-grid");
  grid.style.gridTemplateColumns = `repeat(${perBar * 2}, 1fr)`;
  grid.setAttribute("role", "img");
  grid.setAttribute(
    "aria-label",
    stabs.map(([p, l]) => `bar ${Math.floor(p / perBar) + 1} beat ${Math.floor((p % perBar) / 2) + 1}${p % 2 ? " and" : ""}, ${l} eighths`).join("; "),
  );
  for (let i = 0; i < perBar * 2; i++) {
    const cell = element("span");
    cell.textContent = i % 2 ? "" : String((i % perBar) / 2 + 1);
    const from = stabs.find(([p]) => p === i);
    const inside = stabs.find(([p, l]) => i > p && i < p + l);
    if (from) cell.className = "on";
    else if (inside) cell.className = "held";
    if (i === perBar) cell.classList.add("bar");
    grid.append(cell);
  }
  return grid;
}

export function createRhythmbook(container: HTMLElement, settings: RhythmSettings, onChange: () => void) {
  let style: FigureStyle = "swing";
  let playing = "";
  /** The figure being drawn: its strokes. */
  let draft: Stab[] = [];
  let rows = new Map<string, HTMLElement>();

  const weightOf = (f: Figure) => settings.weights[f.id] ?? 1;
  const all = () => figuresOfStyle(settings, style);

  function changed() {
    render();
    onChange();
  }

  function row(figure: Figure) {
    const line = element("div", "figure");
    line.classList.toggle("off", weightOf(figure) === 0);
    line.classList.toggle("playing", figure.id === playing);
    const select = element("select");
    select.setAttribute("aria-label", `How often: ${figure.name}`);
    for (const [value, label] of [[0, "never"], [0.4, "rarely"], [1, "normal"], [3, "often"]] as const) {
      select.add(new Option(label, String(value)));
    }
    select.value = String(weightOf(figure));
    select.addEventListener("change", () => {
      settings.weights[figure.id] = Number(select.value);
      changed();
    });
    const alone = element("button", "", "only");
    alone.title = "Play this figure alone";
    alone.addEventListener("click", () => {
      for (const f of all()) settings.weights[f.id] = f.id === figure.id ? 1 : 0;
      changed();
    });
    line.append(element("span", "figure-name", figure.name), figurePicture(figure.stabs, eighthsOf(style)), select, alone);
    if (settings.own.includes(figure)) {
      const remove = element("button", "", "delete");
      remove.addEventListener("click", () => {
        settings.own.splice(settings.own.indexOf(figure), 1);
        delete settings.weights[figure.id];
        changed();
      });
      line.append(remove);
    }
    rows.set(figure.id, line);
    return line;
  }

  function editor() {
    const box = element("div", "figure own-figure");
    const grid = element("div", "figure-grid editable");
    const perBar = eighthsOf(style);
    grid.style.gridTemplateColumns = `repeat(${perBar * 2}, 1fr)`;
    for (let i = 0; i < perBar * 2; i++) {
      const stab = draft.find(([p, l]) => i >= p && i < p + l);
      const cell = element("button", stab ? (stab[0] === i ? "on" : "held") : "", i % 2 ? "" : String((i % perBar) / 2 + 1));
      if (i === perBar) cell.classList.add("bar");
      cell.setAttribute("aria-label", `Bar ${Math.floor(i / perBar) + 1}, ${i % 2 ? "and of " : "beat "}${Math.floor((i % perBar) / 2) + 1}`);
      // Click: short chord, then longer by an eighth each click on the box after it, or off.
      cell.addEventListener("click", () => {
        const before = draft.find(([p, l]) => p + l === i && !stab);
        if (stab?.[0] === i) draft = draft.filter((s) => s !== stab);
        else if (stab) stab[1] = i - stab[0];
        else if (before) before[1]++;
        else draft = [...draft, [i, 1] as Stab].sort((a, b) => a[0] - b[0]);
        render();
      });
      grid.append(cell);
    }
    const add = element("button", "", "Add figure");
    add.disabled = draft.length === 0;
    add.addEventListener("click", () => {
      const n = settings.own.length + 1;
      settings.own.push({ id: `own: ${Date.now()}`, name: `Own figure ${n}`, style, stabs: draft, weight: 1.5 });
      draft = [];
      changed();
    });
    box.append(element("span", "figure-name", "Draw your own"), grid, add);
    return box;
  }

  function render() {
    rows = new Map();
    const tabs = element("div", "strip");
    for (const s of STYLES) {
      const b = element("button", "", s.name);
      b.setAttribute("aria-pressed", String(s.id === style));
      b.addEventListener("click", () => {
        style = s.id;
        draft = [];
        render();
      });
      tabs.append(b);
    }
    const on = element("button", "", "All on");
    on.addEventListener("click", () => {
      for (const f of all()) delete settings.weights[f.id];
      changed();
    });
    const head = element("div", "controls");
    head.append(tabs, on);

    const options = element("div", "controls");
    const length = element("label", "", "Chord length ");
    const slider = element("input");
    slider.type = "range";
    slider.min = "0.5";
    slider.max = "1.5";
    slider.step = "0.1";
    slider.value = String(settings.length);
    const out = element("output", "", `${Math.round(settings.length * 100)} %`);
    slider.addEventListener("input", () => {
      settings.length = Number(slider.value);
      out.textContent = `${Math.round(settings.length * 100)} %`;
      onChange();
    });
    length.append(slider, out);
    const vary = element("label");
    const box = element("input");
    box.type = "checkbox";
    box.checked = settings.vary;
    box.addEventListener("change", () => {
      settings.vary = box.checked;
      onChange();
    });
    vary.append(box, " Vary repetitions");
    options.append(length, vary);

    container.replaceChildren(head, options, ...all().map(row), editor());
  }

  render();
  return {
    render,
    /** Marks the figure that is sounding and brings its style forward. */
    setPlaying(id: string) {
      if (id === playing) return;
      rows.get(playing)?.classList.remove("playing");
      playing = id;
      const sounding = [...FIGURES, ...settings.own, ...STYLES.flatMap((s) => figuresOfStyle(settings, s.id))].find((f) => f.id === id);
      // Not while a figure is being drawn: switching would throw the drawing away.
      if (sounding && sounding.style !== style && draft.length === 0) {
        style = sounding.style;
        render();
      } else rows.get(playing)?.classList.add("playing");
    },
  };
}
