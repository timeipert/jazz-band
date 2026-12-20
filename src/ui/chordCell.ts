// Pure DOM builders for lead-sheet bar chord cells with slash-chord
// typography and beat-grid alignment matching the hits row.

import { chordBeats } from "../engine/meter";
import type { Meter } from "../engine/meter";
import { barSymbols } from "./symbols";

/** Renders one chord symbol, giving slash bass notes crisp smaller Real-Book typography. */
export function renderChordNode(label: string): HTMLElement {
  const item = document.createElement("span");
  const slashIdx = label.indexOf("/");
  if (slashIdx > 0 && slashIdx < label.length - 1) {
    item.className = "chord-slash";
    const top = document.createElement("span");
    top.className = "chord-top";
    top.textContent = label.slice(0, slashIdx);
    const sep = document.createElement("span");
    sep.className = "chord-sep";
    sep.textContent = "/";
    const bass = document.createElement("span");
    bass.className = "chord-bass";
    bass.textContent = label.slice(slashIdx + 1);
    item.append(top, sep, bass);
  } else {
    item.textContent = label;
  }
  return item;
}

/** Renders all chords of one bar aligned on the same eighth-note grid as the hits row. */
export function renderBarChords(
  symbols: string[],
  meter: Meter,
  readChord: (symbol: string) => string,
  className = "chords",
): HTMLDivElement {
  const cols = Math.round(meter.beats * 2);
  const row = document.createElement("div");
  const labels = barSymbols(symbols, readChord);
  const hasSlash = labels.some((l) => l.length > 1 && l.includes("/"));
  row.className = [className, labels.length >= 3 ? "is-dense" : "", hasSlash ? "has-slash" : ""].filter(Boolean).join(" ");
  row.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  const beats = chordBeats(meter, labels.length);
  labels.forEach((label, idx) => {
    const col = Math.round(beats[idx] * 2) + 1;
    const nextCol = idx + 1 < beats.length ? Math.round(beats[idx + 1] * 2) + 1 : cols + 1;
    const span = Math.max(1, nextCol - col);
    const item = renderChordNode(label);
    item.style.gridColumn = `${col} / span ${span}`;
    row.append(item);
  });
  return row;
}
