// One slider per playing-style value. A slider moves the curve of a stretch of
// the piece up or down as a whole and keeps its shape.

import { PARAMETERS, shiftTo } from "../engine/curves";
import type { Curves } from "../engine/curves";

export interface LevelOptions {
  curves(): Curves;
  /** First bar and bar after the last one that the sliders act on. */
  range(): [number, number];
  onEdit(): void;
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / (values.length || 1);

export function createLevels(container: HTMLElement, options: LevelOptions) {
  const rows = PARAMETERS.map(({ key, label, low, high }) => {
    const row = document.createElement("label");
    row.className = "level";
    const name = document.createElement("span");
    name.textContent = label;
    const from = document.createElement("span");
    from.className = "end";
    from.textContent = low;
    const input = document.createElement("input");
    input.type = "range";
    input.min = "0";
    input.max = "100";
    input.setAttribute("aria-label", label);
    const to = document.createElement("span");
    to.className = "end";
    to.textContent = high;
    const output = document.createElement("output");
    row.append(name, from, input, to, output);
    container.append(row);

    // The values as they were when dragging began, so dragging back restores the shape.
    let before: { at: number; values: number[] } | undefined;
    input.addEventListener("input", () => {
      const curve = options.curves()[key];
      if (!before) {
        const [a, b] = options.range();
        before = { at: a, values: curve.slice(a, b) };
      }
      curve.splice(before.at, before.values.length, ...shiftTo(before.values, Number(input.value) / 100));
      output.textContent = input.value;
      options.onEdit();
    });
    input.addEventListener("change", () => (before = undefined));
    return { key, input, output };
  });

  return {
    /** Shows the mean of each curve over the stretch the sliders act on. */
    sync() {
      const [a, b] = options.range();
      for (const { key, input, output } of rows) {
        const value = String(Math.round(mean(options.curves()[key].slice(a, b)) * 100));
        input.value = value;
        output.textContent = value;
      }
    },
  };
}
