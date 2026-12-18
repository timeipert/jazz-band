// A chord must not sound into music it does not belong to: it ends before the
// next piano chord and at the latest when the harmony changes.

import type { Timeline } from "./timeline";
import type { NoteEvent } from "./types";

const GAP = 0.08;
/** Before a change of harmony the chord ends a little earlier: the piano sample still rings for its release time. */
const GAP_BEFORE_CHANGE = 0.16;

/** `events` use song beats (count-in excluded). Hits and the ending keep their length. */
export function releaseChords(events: NoteEvent[], timeline: Timeline): NoteEvent[] {
  const onsets = [...new Set(events.map((e) => e.beat))].sort((a, b) => a - b);
  return events.map((e) => {
    if (e.tag === "hit" || e.tag === "ending") return e;
    // An offbeat chord anticipates the harmony of the following beat.
    const chordBeat = e.beat % 1 === 0.5 ? e.beat + 0.5 : e.beat;
    const symbol = timeline.chordAt(chordBeat).symbol;
    let change = timeline.nextChangeAfter(chordBeat);
    while (change < timeline.length && timeline.chordAt(change).symbol === symbol) change = timeline.nextChangeAfter(change);
    const onset = onsets.find((b) => b > e.beat + 1e-9) ?? timeline.length;
    const latest = Math.min(onset - GAP, change - GAP_BEFORE_CHANGE) - e.beat;
    return e.duration > latest ? { ...e, duration: Math.max(0.2, latest) } : e;
  });
}
