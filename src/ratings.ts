// Listening feedback: a mark points at one moment, not at the whole performance.
// "odd" means "something right here is wrong", optionally in one instrument;
// everything else stays unjudged. Marks are kept in the browser and exported as JSON.

import type { Expression, Instrument, NoteEvent } from "./engine/types";

/** Beats kept before and after the mark. Listeners react late, so most of it lies before. */
export const BEFORE = 6;
export const AFTER = 1;

export interface Rating {
  verdict: "good" | "odd";
  /** Set when the listener named the instrument. */
  instrument?: Instrument;
  time: string;
  seed: number;
  tempo: number;
  /** Chord scheme and comping instrument. */
  piano: string;
  chorus: number;
  /** Bar of the form (1-based) and beat in it (1–4.99) at which the key was pressed. */
  formBar: number;
  beat: number;
  expression: Expression;
  /** Notes around the mark. Their beats are relative to the moment of the key press (negative = before). */
  /** Voicing rules that differed from the built-in strength. */
  rules?: Record<string, number>;
  events: NoteEvent[];
}

const KEY = "jazz-band-ratings";

export function loadRatings(): Rating[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Rating[];
  } catch {
    return [];
  }
}

export function addRating(rating: Rating): number {
  const all = [...loadRatings(), rating];
  localStorage.setItem(KEY, JSON.stringify(all));
  return all.length;
}

export function removeLastRating(): Rating[] {
  const all = loadRatings().slice(0, -1);
  localStorage.setItem(KEY, JSON.stringify(all));
  return all;
}
