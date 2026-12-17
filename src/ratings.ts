// Listening feedback: "good" and "odd" marks with the notes that were sounding,
// kept in the browser and exported as JSON so a passage can be inspected later.

import type { Expression, NoteEvent } from "./engine/types";

export interface Rating {
  verdict: "good" | "odd";
  time: string;
  seed: number;
  tempo: number;
  piano: string;
  chorus: number;
  /** Bar of the form in which the button was pressed (1-based). */
  formBar: number;
  expression: Expression;
  /** Notes of that bar and the three bars before it, beats counted from the first of them. */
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
