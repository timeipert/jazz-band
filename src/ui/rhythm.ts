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
  svg.setAttribute("viewBox", `0 -6 ${WIDTH} 38`);
  svg.setAttribute("preserveAspectRatio", "xMinYMid meet");
  svg.setAttribute("aria-hidden", "true");
  if (!on.some(Boolean)) return svg;
  const path = (d: string, fill = true, opacity = "1") => {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", fill ? "currentColor" : "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", fill ? "0.4" : "1.35");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    if (opacity !== "1") p.setAttribute("opacity", opacity);
    svg.append(p);
  };
  /** A compact slash note head with its stem. */
  const note = (x: number) => {
    path(`M${x} 27 L${x + 5} 20 L${x + 8.5} 20 L${x + 3.5} 27 Z`);
    path(`M${x + 8} 20 V6`, false);
  };
  for (let beat = 0; beat < beats; beat++) {
    const x = beat * BEAT + 5;
    const [down, up] = [on[2 * beat], on[2 * beat + 1]];
    if (down && up) {
      note(x);
      note(x + 17);
      path(`M${x + 7.5} 6 H${x + 25.5} V9 H${x + 7.5} Z`); // beam
    } else if (down) {
      note(x);
    } else if (up) {
      path(`M${x + 2} 17 a1.6 1.6 0 1 0 0.1 0 M${x + 2} 19.5 q3.5 1.8 6 -2.5`, true, "0.45"); // subtle eighth rest
      path(`M${x + 8} 16 L${x + 4} 27`, false, "0.45");
      note(x + 17);
      path(`M${x + 25} 6 q6 3.5 4.5 10`, false); // flag
    } else {
      // Subtle beat dot / light rest instead of a heavy oversized squiggle.
      path(`M${x + 6} 12 l5 5 l-4 3.5 l4.5 5 q-5 -2.2 -3 3`, false, "0.35");
    }
  }
  // Accents above the notes: ">" for a hit, "^" for a big one.
  strengths.forEach((strength, i) => {
    if (strength < 2) return;
    const x = Math.floor(i / 2) * BEAT + 5 + (i % 2) * 17 + 5;
    path(strength === 2 ? `M${x - 1} -4 l7.5 2.5 l-7.5 2.5` : `M${x - 1} 1 l3.8 -5 l3.8 5`, false);
  });
  return svg;
}
