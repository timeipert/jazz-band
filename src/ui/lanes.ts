// The playing style over the whole piece, drawn as one line per parameter (like
// an ECG trace). Dragging in a lane redraws the values of the bars passed over;
// with Shift held, a straight ramp is drawn from the starting point.

import { PARAMETERS } from "../engine/curves";
import type { Curves, Parameter } from "../engine/curves";

export interface LaneOptions {
  curves(): Curves;
  /** Called after bars of a curve were changed. */
  onEdit(): void;
  choruses(): number;
}

const HEIGHT = 46;
const PAD = 3;

export function createLanes(container: HTMLElement, options: LaneOptions) {
  /** Sounding position in bars, or a negative number when nothing plays. */
  let playhead = -1;

  const lanes = PARAMETERS.map(({ key, label, low, high }) => {
    const row = document.createElement("div");
    row.className = "lane";
    const name = document.createElement("div");
    name.className = "lane-name";
    name.innerHTML = `${label}<span>${low} → ${high}</span>`;
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", `${label} over the piece`);
    row.append(name, canvas);
    container.append(row);
    attach(key, canvas);
    return { key, canvas };
  });

  function attach(key: Parameter, canvas: HTMLCanvasElement) {
    let start: { bar: number; value: number; before: number[] } | undefined;
    let last: { bar: number; value: number } | undefined;

    const at = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      const bars = options.curves()[key].length;
      const bar = Math.min(bars - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * bars)));
      const value = 1 - (event.clientY - box.top - PAD) / (box.height - 2 * PAD);
      return { bar, value: Math.min(1, Math.max(0, value)) };
    };
    const line = (from: { bar: number; value: number }, to: { bar: number; value: number }) => {
      const values = options.curves()[key];
      const [a, b] = from.bar <= to.bar ? [from, to] : [to, from];
      for (let bar = a.bar; bar <= b.bar; bar++) {
        values[bar] = a.bar === b.bar ? to.value : a.value + ((b.value - a.value) * (bar - a.bar)) / (b.bar - a.bar);
      }
    };
    const move = (event: PointerEvent) => {
      const now = at(event);
      if (event.shiftKey && start) {
        // Redo the ramp from the start on the values as they were.
        options.curves()[key].splice(0, start.before.length, ...start.before);
        line(start, now);
      } else {
        line(last ?? now, now);
      }
      last = now;
      draw();
      options.onEdit();
    };
    canvas.addEventListener("pointerdown", (event) => {
      canvas.setPointerCapture(event.pointerId);
      start = { ...at(event), before: [...options.curves()[key]] };
      last = undefined;
      move(event);
    });
    canvas.addEventListener("pointermove", (event) => {
      if (canvas.hasPointerCapture(event.pointerId)) move(event);
    });
  }

  function draw() {
    const curves = options.curves();
    for (const { key, canvas } of lanes) {
      const ratio = window.devicePixelRatio || 1;
      const width = canvas.clientWidth || 600;
      if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
      if (canvas.height !== HEIGHT * ratio) canvas.height = HEIGHT * ratio;
      const g = canvas.getContext("2d")!;
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, width, HEIGHT);
      // The colours follow the theme of the page.
      const style = getComputedStyle(canvas);
      const ink = style.getPropertyValue("--fg");
      const faint = style.getPropertyValue("--faint");

      const values = curves[key];
      const x = (bar: number) => (bar / values.length) * width;
      const y = (value: number) => PAD + (1 - value) * (HEIGHT - 2 * PAD);

      // Chorus borders (solid) and every fourth bar (faint).
      const perChorus = values.length / options.choruses();
      for (let bar = 4; bar < values.length; bar += 4) {
        g.fillStyle = bar % perChorus === 0 ? ink : faint;
        g.fillRect(Math.round(x(bar)), 0, 1, HEIGHT);
      }

      g.beginPath();
      values.forEach((value, bar) => {
        const px = x(bar + 0.5);
        if (bar === 0) g.moveTo(0, y(value));
        g.lineTo(px, y(value));
      });
      g.lineTo(width, y(values[values.length - 1]));
      g.strokeStyle = ink;
      g.lineWidth = 1.5;
      g.stroke();

      if (playhead >= 0) {
        g.fillStyle = ink;
        g.fillRect(x(Math.min(playhead, values.length)) - 1, 0, 3, HEIGHT);
      }
    }
  }

  window.addEventListener("resize", draw);
  return {
    draw,
    setPlayhead(bar: number) {
      playhead = bar;
      draw();
    },
  };
}
