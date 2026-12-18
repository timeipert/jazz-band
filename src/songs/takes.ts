// The history of takes: for each take the numbers of its analysis, not the notes and
// never the sound. Pure functions; the browser storage is read and written in main.ts.

import type { TakeSummary } from "../engine/analysis";

export interface SavedTake {
  /** Title of the piece. */
  piece: string;
  /** Date and time, "2026-12-18 21:05". */
  date: string;
  seed: number;
  tempo: number;
  summary: TakeSummary;
}

/** At most this many takes are kept per piece, and in all. */
export const MAX_PER_PIECE = 15;
export const MAX_TAKES = 60;

const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Reads the stored list; entries that do not look like a take are dropped. */
export function checkTakes(data: unknown): SavedTake[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((entry) => {
    const t = (entry ?? {}) as Partial<SavedTake>;
    const s = t.summary as Partial<TakeSummary> | undefined;
    const ok =
      typeof t.piece === "string" &&
      typeof t.date === "string" &&
      isNumber(t.seed) &&
      isNumber(t.tempo) &&
      !!s &&
      isNumber(s.notes) &&
      isNumber(s.restShare) &&
      Array.isArray(s.bars) &&
      Array.isArray(s.positions);
    return ok ? [t as SavedTake] : [];
  });
}

/** Adds a take (the list is oldest first) and drops the oldest ones over the limits. */
export function addTake(list: SavedTake[], take: SavedTake): SavedTake[] {
  const all = [...list, take];
  const mine = all.filter((t) => t.piece === take.piece);
  const dropped = new Set(mine.slice(0, Math.max(0, mine.length - MAX_PER_PIECE)));
  return all.filter((t) => !dropped.has(t)).slice(-MAX_TAKES);
}

/** The takes of one piece, newest first. */
export const takesOf = (list: SavedTake[], piece: string): SavedTake[] => list.filter((t) => t.piece === piece).reverse();
