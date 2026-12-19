// A chord must not sound into music it does not belong to: it ends before the
// next piano chord and at the latest when the harmony changes.

import type { Timeline } from "./timeline";
import type { NoteEvent } from "./types";

const GAP = 0.08;
/** Before a change of harmony the chord ends a little earlier: the piano sample still rings for its release time. */
const GAP_BEFORE_CHANGE = 0.16;

/** `events` use song beats (count-in excluded). Hits, ending, and muted chucks keep their length. */
export function releaseChords(events: NoteEvent[], timeline: Timeline): NoteEvent[] {
  const onsets = [...new Set(events.filter((e) => e.tag !== "chuck").map((e) => e.beat))].sort((a, b) => a - b);
  return events.map((e) => {
    if (e.tag === "hit" || e.tag === "ending" || e.tag === "chuck") return e;
    // Offbeat chords (8th on .5 or 16th on .75) anticipate the harmony of the following beat.
    const frac = e.beat - Math.floor(e.beat);
    const chordBeat = Math.abs(frac - 0.5) < 1e-6 ? e.beat + 0.5 : Math.abs(frac - 0.75) < 1e-6 ? e.beat + 0.25 : e.beat;
    const symbol = timeline.chordAt(chordBeat).symbol;
    let change = timeline.nextChangeAfter(chordBeat);
    while (change < timeline.length && timeline.chordAt(change).symbol === symbol) change = timeline.nextChangeAfter(change);
    const onset = onsets.find((b) => b > e.beat + 1e-9) ?? timeline.length;
    const latest = Math.min(onset - GAP, change - GAP_BEFORE_CHANGE) - e.beat;
    const minDur = onset - e.beat < 0.35 ? 0.16 : 0.2;
    return e.duration > latest ? { ...e, duration: Math.max(minDur, latest) } : e;
  });
}
