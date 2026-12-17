// The repertoire: the pieces kept in this browser, with tags and setlists.
// Pure functions over plain data; reading and writing the browser storage is
// left to the page.

import type { Chart } from "./ireal";
import { checkPiece } from "./piece";
import type { Piece } from "./piece";

/** Setlists by name, each an ordered list of piece titles. */
export type Setlists = Record<string, string[]>;

export interface Backup {
  pieces: Piece[];
  setlists: Setlists;
}

export function chartToPiece(chart: Chart, tags: string[]): Piece {
  return checkPiece({
    title: chart.title,
    chart: chart.form.map((bar) => bar.join(" ")).join(" | "),
    ending: chart.form[0][0],
    feels: [chart.feel, chart.feel, chart.feel],
    composer: chart.composer,
    style: chart.style,
    key: chart.key,
    tempo: chart.tempo,
    tags,
  });
}

/**
 * Adds pieces without overwriting: an identical chart under the same title is
 * left out, a different one gets a number.
 */
export function addPieces(library: Piece[], incoming: Piece[]) {
  const byTitle = new Map(library.map((p) => [p.title, p]));
  const added: Piece[] = [];
  let known = 0;
  for (const piece of incoming) {
    let title = piece.title;
    for (let n = 2; byTitle.has(title) && byTitle.get(title)!.chart !== piece.chart; n++) title = `${piece.title.slice(0, 74)} (${n})`;
    if (byTitle.has(title)) known++;
    else {
      const next = { ...piece, title };
      byTitle.set(title, next);
      added.push(next);
    }
  }
  return { library: [...library, ...added], added: added.length, known };
}

export interface Filter {
  text: string;
  /** Empty: any tag. */
  tag: string;
  /** Empty: the whole library, sorted by title; else the setlist in its order. */
  setlist: string;
}

export function search(library: Piece[], setlists: Setlists, { text, tag, setlist }: Filter): Piece[] {
  let pieces: Piece[];
  if (setlist) {
    const byTitle = new Map(library.map((p) => [p.title, p]));
    pieces = (setlists[setlist] ?? []).flatMap((title) => byTitle.get(title) ?? []);
  } else pieces = [...library].sort((a, b) => a.title.localeCompare(b.title));
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return pieces.filter((p) => {
    if (tag && !p.tags?.includes(tag)) return false;
    const all = [p.title, p.composer, p.style, p.key, ...(p.tags ?? [])].join(" ").toLowerCase();
    return words.every((word) => all.includes(word));
  });
}

export const allTags = (library: Piece[]) => [...new Set(library.flatMap((p) => p.tags ?? []))].sort((a, b) => a.localeCompare(b));

export function checkSetlists(data: unknown): Setlists {
  const out: Setlists = {};
  for (const [name, titles] of Object.entries((data ?? {}) as Record<string, unknown>)) {
    if (Array.isArray(titles) && name && name !== "__proto__") out[name.slice(0, 80)] = titles.filter((t): t is string => typeof t === "string");
  }
  return out;
}

/** A backup file as written by the page; unreadable pieces are dropped. */
export function readBackup(data: unknown): Backup {
  const d = (data ?? {}) as { pieces?: unknown; setlists?: unknown };
  if (!Array.isArray(d.pieces)) throw new Error("Not a repertoire backup.");
  const pieces = d.pieces.flatMap((p) => {
    try {
      return [checkPiece(p)];
    } catch {
      return [];
    }
  });
  return { pieces, setlists: checkSetlists(d.setlists) };
}
