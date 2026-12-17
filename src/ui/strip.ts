// The rhythm strip of the Play view: the two bars that are sounding, with one
// block for every chord the pianist or guitarist strikes. A block is as long as
// the chord is held; the numbers above are the beats.

import type { Stab } from "../engine/figures";

const element = (className: string, text = "") => Object.assign(document.createElement("div"), { className, textContent: text });

/** Stroke positions and lengths are in eighths from the start of the first bar. */
export function strokeStrip(stabs: Stab[], perBar: number) {
  const root = element("strokes");
  root.setAttribute("role", "img");
  root.setAttribute(
    "aria-label",
    stabs.map(([p]) => `bar ${Math.floor(p / perBar) + 1} beat ${Math.floor((p % perBar) / 2) + 1}${p % 2 ? " and" : ""}`).join(", "),
  );
  const share = (eighths: number) => `${(eighths / perBar) * 100}%`;
  const tracks = [0, 1].map((bar) => {
    const box = element("strokes-bar");
    const beats = element("strokes-beats");
    for (let i = 0; i < perBar; i += 2) beats.append(element("", String(i / 2 + 1)));
    const track = element("strokes-track");
    stabs.forEach(([struck, held], i) => {
      // A chord pushed in before the first bar is still sounding at its start.
      const from = Math.max(0, struck);
      const length = held - (from - struck);
      if (length <= 0) return;
      if (from < bar * perBar || from >= (bar + 1) * perBar) return;
      // A block ends where the next chord is struck or the bar ends.
      const until = Math.min(from + length, stabs[i + 1]?.[0] ?? Infinity, (bar + 1) * perBar);
      if (until <= from) return;
      const block = element(struck < 0 ? "stroke tied" : "stroke");
      block.style.left = share(from - bar * perBar);
      block.style.width = share(until - from);
      track.append(block);
    });
    box.append(beats, track);
    root.append(box);
    return track;
  });
  const cursor = element("strokes-cursor");
  return {
    root,
    /** Marks the sounding eighth; a negative position hides the mark. */
    at(eighth: number) {
      const track = tracks[Math.floor(eighth / perBar)];
      if (eighth < 0 || !track) return cursor.remove();
      cursor.style.left = share(eighth % perBar);
      cursor.style.width = share(1);
      if (cursor.parentElement !== track) track.append(cursor);
    },
  };
}
