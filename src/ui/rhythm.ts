// The hits of one bar: shown in rhythmic notation (slash heads), set by clicking
// one of the eight eighth-note positions below it.

import type { Hit } from "../engine/types";

const NS = "http://www.w3.org/2000/svg";
const WIDTH = 160;

const STRENGTH = ["no hit", "light accent", "hit", "big hit"];

/**
 * `hits` are those of the bar, `chorus` the one shown (0: all together). A click
 * steps a position through off, light, hit, big.
 */
export function barRhythm(bar: number, hits: Hit[], chorus: number, onCycle: (beat: number) => void, beats = 4): HTMLElement {
  const COUNT = Array.from({ length: Math.round(beats * 2) }, (_, i) => (i % 2 ? "+" : String(i / 2 + 1)));
  const at = (i: number) => hits.filter((h) => h.beat === i / 2 && (!chorus || (h.choruses?.includes(chorus) ?? true)));
  const strengths = COUNT.map((_, i) => Math.max(0, ...at(i).map((h) => h.strength ?? 2)));
  const box = document.createElement("div");
  box.className = "rhythm";
  box.append(notation(strengths));
  const row = document.createElement("div");
  row.className = "eighths";
  row.style.gridTemplateColumns = `repeat(${COUNT.length}, 1fr)`;
  COUNT.forEach((label, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.dataset.strength = String(strengths[i]);
    button.setAttribute("aria-label", `Bar ${bar}, ${i % 2 ? "the and of " : "beat "}${Math.floor(i / 2) + 1}: ${STRENGTH[strengths[i]]}`);
    button.title = STRENGTH[strengths[i]];
    // In the view of all choruses, a number tells where a hit is limited to some.
    const only = [...new Set(at(i).flatMap((h) => h.choruses ?? []))].sort((a, b) => a - b);
    if (!chorus && only.length > 0 && !at(i).some((h) => !h.choruses)) {
      const note = document.createElement("small");
      note.textContent = only.join(",");
      button.append(note);
      button.title += `, only in chorus ${only.join(", ")}`;
      button.setAttribute("aria-label", `${button.getAttribute("aria-label")}, only in chorus ${only.join(", ")}`);
    }
    button.addEventListener("click", () => onCycle(i / 2));
    row.append(button);
  });
  box.append(row);
  return box;
}

function notation(strengths: number[]): SVGSVGElement {
  const beats = strengths.length / 2;
  const BEAT = WIDTH / beats;
  const on = strengths.map((s) => s > 0);
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 -6 ${WIDTH} 40`);
  svg.setAttribute("aria-hidden", "true");
  if (!on.some(Boolean)) return svg;
  const path = (d: string, fill = true) => {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", fill ? "currentColor" : "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", fill ? "0.5" : "1.6");
    svg.append(p);
  };
  /** A slash note head with its stem. */
  const note = (x: number) => {
    path(`M${x} 30 L${x + 6} 22 L${x + 10} 22 L${x + 4} 30 Z`);
    path(`M${x + 9.5} 22 V5`, false);
  };
  for (let beat = 0; beat < beats; beat++) {
    const x = beat * BEAT + 5;
    const [down, up] = [on[2 * beat], on[2 * beat + 1]];
    if (down && up) {
      note(x);
      note(x + 18);
      path(`M${x + 9} 5 H${x + 28} V9 H${x + 9} Z`); // beam
    } else if (down) {
      note(x);
    } else if (up) {
      path(`M${x + 2} 17 a2 2 0 1 0 0.1 0 M${x + 2} 20 q4 2 7 -3`); // eighth rest
      path(`M${x + 9} 16 L${x + 4} 30`, false);
      note(x + 18);
      path(`M${x + 27.5} 5 q7 4 5 12`, false); // flag
    } else {
      path(`M${x + 6} 10 l7 7 l-5 4 l6 7 q-7 -3 -4 4`, false); // quarter rest
    }
  }
  // Accents above the notes: ">" for a hit, "^" for a big one.
  strengths.forEach((strength, i) => {
    if (strength < 2) return;
    const x = Math.floor(i / 2) * BEAT + 5 + (i % 2) * 18 + 6;
    path(strength === 2 ? `M${x - 1} -5 l9 3 l-9 3` : `M${x - 1} 1 l4.5 -6 l4.5 6`, false);
  });
  return svg;
}
