// The repertoire: the pieces kept in this browser, with tags and setlists.
// Pure functions over plain data; reading and writing the browser storage is
// left to the page.

import type { Chart } from "./ireal";
import { chartBars, checkPiece } from "./piece";
import type { Piece } from "./piece";

/** Setlists by name, each an ordered list of piece titles. */
export type Setlists = Record<string, string[]>;

export interface PracticeBackup {
  favorites?: string[];
  transcriptions?: unknown[];
  soloProgress?: Record<string, unknown>;
  sessionReviews?: Record<string, unknown>;
  practiceInst?: string;
}

export interface Backup {
  pieces: Piece[];
  setlists: Setlists;
  practice?: PracticeBackup;
}

export function chartToPiece(chart: Chart, tags: string[]): Piece {
  return checkPiece({
    title: chart.title,
    chart: chartBars(chart.form, chart.meters, chart.alts).join(" | "),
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
    const same = byTitle.get(title);
    if (same) {
      known++;
      // A song of two playlists belongs to both.
      const tags = [...new Set([...(same.tags ?? []), ...(piece.tags ?? [])])];
      if (tags.length > (same.tags?.length ?? 0)) byTitle.set(title, { ...same, tags });
    } else {
      const next = { ...piece, title };
      byTitle.set(title, next);
      added.push(next);
    }
  }
  return { library: [...byTitle.values()], added: added.length, known };
}

/**
 * Removes a playlist, which is a tag: a piece that has no other tag is deleted,
 * the others only lose this one.
 */
export function removeTag(library: Piece[], tag: string) {
  let deleted = 0;
  const kept = library.flatMap((piece) => {
    if (!piece.tags?.includes(tag)) return [piece];
    const tags = piece.tags.filter((t) => t !== tag);
    if (tags.length > 0) return [{ ...piece, tags }];
    deleted++;
    return [];
  });
  return { library: kept, deleted };
}

export type SortKey = "title" | "key" | "style" | "tempo-asc" | "tempo-desc";

export interface Filter {
  text: string;
  /** Empty: any tag. */
  tag: string;
  /** Empty: the whole library, sorted by `sort`; else the setlist in its order. */
  setlist: string;
  sort?: SortKey;
  onlyFavorites?: boolean;
  favorites?: Set<string>;
}

export function search(library: Piece[], setlists: Setlists, { text, tag, setlist, sort = "title", onlyFavorites = false, favorites }: Filter): Piece[] {
  let pieces: Piece[];
  if (setlist) {
    const byTitle = new Map(library.map((p) => [p.title, p]));
    pieces = (setlists[setlist] ?? []).flatMap((title) => byTitle.get(title) ?? []);
  } else {
    pieces = [...library].sort((a, b) => {
      if (sort === "key") return (a.key ?? "").localeCompare(b.key ?? "") || a.title.localeCompare(b.title);
      if (sort === "style") return (a.style ?? "").localeCompare(b.style ?? "") || a.title.localeCompare(b.title);
      if (sort === "tempo-asc") return (a.tempo ?? 999) - (b.tempo ?? 999) || a.title.localeCompare(b.title);
      if (sort === "tempo-desc") return (b.tempo ?? 0) - (a.tempo ?? 0) || a.title.localeCompare(b.title);
      return a.title.localeCompare(b.title);
    });
  }
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return pieces.filter((p) => {
    if (onlyFavorites && favorites && !favorites.has(`my:${p.title}`) && !favorites.has(p.title)) return false;
    if (tag && !p.tags?.includes(tag)) return false;
    const all = [p.title, p.composer, p.style, p.key, ...(p.tags ?? [])].join(" ").toLowerCase();
    return words.every((word) => all.includes(word));
  });
}

/** Renames a setlist without losing its ordered tracks. Returns the original object if invalid. */
export function renameSetlist(setlists: Setlists, from: string, to: string): Setlists {
  const nextName = to.trim().slice(0, 80);
  if (!from || !nextName || nextName === from || nextName === "__proto__" || !setlists[from]) return setlists;
  const out: Setlists = {};
  for (const [k, v] of Object.entries(setlists)) {
    out[k === from ? nextName : k] = k === from ? [...v] : v;
  }
  return out;
}

/** Creates a unique duplicate copy of `piece` inside `library`. */
export function duplicatePiece(library: Piece[], piece: Piece): { library: Piece[]; copy: Piece } {
  const titles = new Set(library.map((p) => p.title));
  let copyTitle = `${piece.title.slice(0, 72)} (copy)`;
  for (let n = 2; titles.has(copyTitle); n++) {
    copyTitle = `${piece.title.slice(0, 68)} (copy ${n})`;
  }
  const copy: Piece = { ...structuredClone(piece), title: copyTitle };
  return { library: [...library, copy], copy };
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
  const d = (data ?? {}) as { pieces?: unknown; setlists?: unknown; practice?: unknown };
  if (!Array.isArray(d.pieces)) throw new Error("Not a repertoire backup.");
  const pieces = d.pieces.flatMap((p) => {
    try {
      return [checkPiece(p)];
    } catch {
      return [];
    }
  });
  let practice: PracticeBackup | undefined;
  if (d.practice && typeof d.practice === "object") {
    const p = d.practice as Record<string, unknown>;
    practice = {
      favorites: Array.isArray(p.favorites) ? p.favorites.filter((x): x is string => typeof x === "string") : undefined,
      transcriptions: Array.isArray(p.transcriptions) ? p.transcriptions : undefined,
      soloProgress: p.soloProgress && typeof p.soloProgress === "object" ? (p.soloProgress as Record<string, unknown>) : undefined,
      sessionReviews: p.sessionReviews && typeof p.sessionReviews === "object" ? (p.sessionReviews as Record<string, unknown>) : undefined,
      practiceInst: typeof p.practiceInst === "string" ? p.practiceInst : undefined,
    };
  }
  return { pieces, setlists: checkSetlists(d.setlists), ...(practice ? { practice } : {}) };
}
