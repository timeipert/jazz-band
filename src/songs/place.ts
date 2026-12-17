// Fits the chords of an imported bar, each with the beat it was written on, into
// the form this app stores: one to four symbols on the places of chordBeats.

import { chordBeats, MAX_CHORDS } from "../engine/meter";
import type { Meter } from "../engine/meter";

export function placeChords(chords: { beat: number; symbol: string }[], meter: Meter, notes: Set<string>): string[] {
  // On whole beats, later than the chord before, inside the bar.
  const placed: { beat: number; symbol: string }[] = [];
  let dropped = false;
  for (const { beat, symbol } of chords) {
    const last = placed[placed.length - 1];
    if (last?.symbol === symbol) continue;
    const at = last ? Math.max(last.beat + 1, Math.round(beat)) : 0;
    if (at < meter.beats && placed.length < MAX_CHORDS) placed.push({ beat: at, symbol });
    else dropped = true;
  }
  // More chords than fit, for example written small: they are spread evenly.
  if (dropped) {
    const all = chords.map((c) => c.symbol).filter((s, i, list) => s !== list[i - 1]);
    if (all.length > MAX_CHORDS) notes.add("Bars with more than four chords keep four.");
    return all.slice(0, MAX_CHORDS);
  }
  if (placed.length === 1) return [placed[0].symbol];
  const symbols = placed.map((p) => p.symbol);
  const usual = chordBeats(meter, symbols.length);
  if (placed.every((p, i) => p.beat === usual[i])) return symbols;
  // Elsewhere: one entry per beat, repeated while the chord holds.
  if (Number.isInteger(meter.beats) && meter.beats <= MAX_CHORDS) {
    return Array.from({ length: meter.beats }, (_, beat) => placed.filter((p) => p.beat <= beat).at(-1)!.symbol);
  }
  return symbols;
}
