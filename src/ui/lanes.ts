// The playing style over the whole piece, drawn as compact grouped timeline
// lanes with inline sliders, active-scope shading, area fills, and hover
// bar/value feedback. Dragging draws freely; Shift-drag draws a straight ramp;
// double-clicking flattens the active range to 50%.

import { PARAMETER_GROUPS, PARAMETERS, shiftTo } from "../engine/curves";
import type { Curves, Parameter, ParameterGroup } from "../engine/curves";

export interface LaneOptions {
  curves(): Curves;
  /** Called after bars of a curve were changed. */
  onEdit(): void;
  choruses(): number;
  /** Active bar range [start, end) shaped by the inline and global controls. */
  range?(): [number, number];
  /** Returns true when inline sliders of `group` move together. */
  isLinked?(group: ParameterGroup): boolean;
}

const HEIGHT = 34;
const PAD = 3;
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / (values.length || 1);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function createLanes(container: HTMLElement, options: LaneOptions) {
  /** Sounding position in bars, or a negative number when nothing plays. */
  let playhead = -1;
  let hover: { key: Parameter; bar: number; value: number } | undefined;

  const lanes: { key: Parameter; group: ParameterGroup; canvas: HTMLCanvasElement; slider: HTMLInputElement; output: HTMLOutputElement }[] = [];

  for (const group of PARAMETER_GROUPS) {
    const section = document.createElement("div");
    section.className = "lane-group";
    section.dataset.group = group.id;

    const title = document.createElement("div");
    title.className = "lane-group-title";
    title.textContent = group.title;
    section.append(title);

    const groupParams = PARAMETERS.filter((p) => p.group === group.id);
    for (const { key, label, low, high } of groupParams) {
      const row = document.createElement("div");
      row.className = "lane";

      const left = document.createElement("div");
      left.className = "lane-ctrl";

      const top = document.createElement("div");
      top.className = "lane-head";
      const name = document.createElement("span");
      name.className = "lane-label";
      name.textContent = label;
      name.title = `${low} → ${high}`;
      const output = document.createElement("output");
      output.className = "lane-val";
      top.append(name, output);

      const slider = document.createElement("input");
      slider.type = "range";
      slider.min = "0";
      slider.max = "100";
      slider.className = "lane-slider";
      slider.setAttribute("aria-label", `${label} level (${low} to ${high})`);

      left.append(top, slider);

      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-label", `${label} over the piece`);
      row.append(left, canvas);
      section.append(row);

      attachCanvas(key, canvas);
      attachSlider(key, group.id, slider);
      lanes.push({ key, group: group.id, canvas, slider, output });
    }
    container.append(section);
  }

  function activeRange(total: number): [number, number] {
    return options.range ? options.range() : [0, total];
  }

  function attachSlider(key: Parameter, group: ParameterGroup, slider: HTMLInputElement) {
    let before: { at: number; startMean: number; items: { key: Parameter; values: number[]; startMean: number }[] } | undefined;
    slider.addEventListener("input", () => {
      const curves = options.curves();
      if (!before) {
        const [a, b] = activeRange(curves[key].length);
        const linked = options.isLinked?.(group) ?? false;
        const activeKeys = linked ? lanes.filter((l) => l.group === group).map((l) => l.key) : [key];
        const items = activeKeys.map((k) => {
          const values = curves[k].slice(a, b);
          return { key: k, values, startMean: mean(values) };
        });
        before = { at: a, startMean: mean(curves[key].slice(a, b)), items };
      }
      const delta = Number(slider.value) / 100 - before.startMean;
      for (const item of before.items) {
        curves[item.key].splice(before.at, item.values.length, ...shiftTo(item.values, clamp01(item.startMean + delta)));
      }
      syncSliders();
      draw();
      options.onEdit();
    });
    slider.addEventListener("change", () => (before = undefined));
  }

  function attachCanvas(key: Parameter, canvas: HTMLCanvasElement) {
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
      hover = { key, bar: now.bar, value: options.curves()[key][now.bar] ?? now.value };
      if (event.shiftKey && start) {
        options.curves()[key].splice(0, start.before.length, ...start.before);
        line(start, now);
      } else {
        line(last ?? now, now);
      }
      hover = { key, bar: now.bar, value: options.curves()[key][now.bar] };
      last = now;
      syncSliders();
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
      if (canvas.hasPointerCapture(event.pointerId)) {
        move(event);
      } else {
        const now = at(event);
        hover = { key, bar: now.bar, value: options.curves()[key][now.bar] };
        draw();
      }
    });
    canvas.addEventListener("pointerleave", () => {
      if (hover?.key === key) {
        hover = undefined;
        draw();
      }
    });
    canvas.addEventListener("dblclick", () => {
      const values = options.curves()[key];
      const [a, b] = activeRange(values.length);
      for (let i = a; i < b; i++) values[i] = 0.5;
      syncSliders();
      draw();
      options.onEdit();
    });
  }

  function syncSliders() {
    const curves = options.curves();
    for (const { key, slider, output } of lanes) {
      const [a, b] = activeRange(curves[key].length);
      const val = String(Math.round(mean(curves[key].slice(a, b)) * 100));
      if (document.activeElement !== slider) slider.value = val;
      output.textContent = val;
    }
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
      const style = getComputedStyle(canvas);
      const ink = style.getPropertyValue("--group-accent").trim() || style.getPropertyValue("--fg");
      const fg = style.getPropertyValue("--fg");
      const faint = style.getPropertyValue("--faint");

      const values = curves[key];
      const x = (bar: number) => (bar / values.length) * width;
      const y = (value: number) => PAD + (1 - value) * (HEIGHT - 2 * PAD);

      // Shade bars outside the active scope so global/inline edits clearly show what they act on.
      const [scopeA, scopeB] = activeRange(values.length);
      if (scopeA > 0 || scopeB < values.length) {
        g.fillStyle = faint;
        g.globalAlpha = 0.4;
        if (scopeA > 0) g.fillRect(0, 0, x(scopeA), HEIGHT);
        if (scopeB < values.length) g.fillRect(x(scopeB), 0, width - x(scopeB), HEIGHT);
        g.globalAlpha = 1;
      }

      // Subtle 50% neutral midline.
      g.fillStyle = faint;
      g.globalAlpha = 0.65;
      g.fillRect(0, Math.round(y(0.5)), width, 1);
      g.globalAlpha = 1;

      // Chorus borders (stronger) and 4-bar phrase dividers (faint).
      const perChorus = values.length / options.choruses();
      for (let bar = 4; bar < values.length; bar += 4) {
        g.fillStyle = bar % perChorus === 0 ? fg : faint;
        g.globalAlpha = bar % perChorus === 0 ? 0.35 : 0.7;
        g.fillRect(Math.round(x(bar)), 0, 1, HEIGHT);
      }
      g.globalAlpha = 1;

      // Area fill under the curve.
      g.beginPath();
      g.moveTo(0, HEIGHT);
      g.lineTo(0, y(values[0]));
      values.forEach((value, bar) => g.lineTo(x(bar + 0.5), y(value)));
      g.lineTo(width, y(values[values.length - 1]));
      g.lineTo(width, HEIGHT);
      g.closePath();
      g.fillStyle = ink;
      g.globalAlpha = 0.14;
      g.fill();
      g.globalAlpha = 1;

      // Curve line.
      g.beginPath();
      values.forEach((value, bar) => {
        const px = x(bar + 0.5);
        if (bar === 0) g.moveTo(0, y(value));
        g.lineTo(px, y(value));
      });
      g.lineTo(width, y(values[values.length - 1]));
      g.strokeStyle = ink;
      g.lineWidth = 1.75;
      g.stroke();

      // Hover guide + bar/value badge.
      if (hover?.key === key) {
        const hx = x(hover.bar + 0.5);
        const hy = y(hover.value);
        g.fillStyle = fg;
        g.globalAlpha = 0.25;
        g.fillRect(Math.round(hx), 0, 1, HEIGHT);
        g.globalAlpha = 1;
        g.beginPath();
        g.arc(hx, hy, 3, 0, Math.PI * 2);
        g.fillStyle = ink;
        g.fill();
        const tag = `Bar ${hover.bar + 1} · ${Math.round(hover.value * 100)}%`;
        g.font = "600 10px system-ui, sans-serif";
        const tw = g.measureText(tag).width + 8;
        const tx = Math.min(width - tw - 2, Math.max(2, hx + 6));
        g.fillStyle = fg;
        g.globalAlpha = 0.85;
        g.fillRect(tx, 2, tw, 14);
        g.globalAlpha = 1;
        g.fillStyle = style.getPropertyValue("--bg");
        g.fillText(tag, tx + 4, 12.5);
      }

      if (playhead >= 0) {
        g.fillStyle = fg;
        g.fillRect(x(Math.min(playhead, values.length)) - 1, 0, 2.5, HEIGHT);
      }
    }
  }

  window.addEventListener("resize", draw);
  return {
    draw,
    sync: syncSliders,
    setPlayhead(bar: number) {
      playhead = bar;
      draw();
    },
  };
}
