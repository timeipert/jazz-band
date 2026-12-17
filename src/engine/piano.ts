// The pianist: comping with short chord stabs in the style of
// Wynton Kelly and Red Garland (medium swing), rootless voicings and the hits.
//
// Comping works in rhythmic cells of one bar. A cell lists where the pianist
// plays and how long the chord sounds. Offbeat stabs (x.5) take the chord of the
// following beat: that is the "anticipation" typical for this style.

import { releaseChords } from "./release";
import { chooseVoicing } from "./voicings";
import { hitLength } from "./timeline";
import type { Timeline } from "./timeline";
import type { Rng } from "./rng";
import { BEATS_PER_BAR } from "./types";
import type { NoteEvent } from "./types";

interface Cell {
  name: string;
  /** [beat in bar, length in beats] */
  stabs: [number, number][];
  weight: number;
}

const CELLS: Cell[] = [
  { name: "charleston", stabs: [[0, 0.6], [1.5, 0.4]], weight: 3 },
  { name: "and-of-2, and-of-4", stabs: [[1.5, 0.4], [3.5, 0.9]], weight: 2.5 },
  { name: "and-of-3", stabs: [[2.5, 0.4]], weight: 2 },
  { name: "and-of-2", stabs: [[1.5, 0.45]], weight: 2 },
  { name: "anticipation", stabs: [[3.5, 0.9]], weight: 2 },
  { name: "2 and and-of-3", stabs: [[1, 0.4], [2.5, 0.4]], weight: 1.5 },
  { name: "and-of-3, and-of-4", stabs: [[2.5, 0.35], [3.5, 0.8]], weight: 1.2 },
  { name: "held downbeat", stabs: [[0, 1.6]], weight: 1.2 },
  { name: "1 and 3", stabs: [[0, 0.45], [2, 0.45]], weight: 0.8 },
  { name: "rest", stabs: [], weight: 2 },
];

export function generatePiano(timeline: Timeline, rng: Rng): NoteEvent[] {
  const events: NoteEvent[] = [];
  let previous: number[] | undefined;
  let lastCell: Cell | undefined;
  let tiedIntoBar = false;

  const play = (beat: number, duration: number, velocity: number, tag?: string) => {
    const chord = timeline.chordAt(beat % 1 === 0.5 ? beat + 0.5 : beat);
    const next = timeline.chordAt(timeline.nextChangeAfter(beat + 0.5));
    const notes = chooseVoicing(chord, { previous, next }, rng);
    previous = notes;
    const roll = rng.range(0, 2.5); // the hand never strikes all keys at exactly the same moment
    notes.forEach((midi, i) =>
      events.push({
        instrument: "piano",
        beat,
        duration,
        midi,
        velocity: Math.round(velocity + (i === notes.length - 1 ? 6 : 0) + rng.range(-3, 3)),
        jitterMs: rng.range(-3, 3) + i * roll,
        bar: Math.floor(beat / BEATS_PER_BAR),
        tag,
      }),
    );
  };

  /** The pianist leaves room around a hit. */
  const nearHit = (beat: number) =>
    timeline.hits.some((h) => beat > h.beat - 1 - 1e-9 && beat < h.beat + hitLength(h) - 1e-9);

  for (const bar of timeline.bars) {
    const start = bar.index * BEATS_PER_BAR;
    const hits = timeline.hits.filter((h) => h.beat >= start && h.beat < start + BEATS_PER_BAR);

    if (bar.isEnding) {
      if (!timeline.hits.some((h) => h.final)) play(start, 4, 80, "ending");
      continue;
    }

    const density = bar.expression.activity;
    const long = density < 0.4; // sparse sections: fewer, longer chords
    const firstOfPair = bar.formBar % 2 === 1;
    const cell = rng.weighted(CELLS, (c) => {
      if (c === lastCell) return 0;
      if (tiedIntoBar && c.stabs.some(([pos]) => pos === 0)) return 0;
      const busy = c.stabs.length;
      let w = c.weight * (c.stabs.length === 0 ? 1.6 - density * 1.2 : 0.4 + density * busy * 0.5);
      // Two-bar phrasing: a busy first bar is more often answered by a quiet second bar.
      if (!firstOfPair && lastCell && lastCell.stabs.length >= 2 && busy >= 2) w *= 0.4;
      return w;
    });
    lastCell = cell;

    const stabs = cell.stabs.map(([pos, len]) => [pos, long ? len * 2 : len] as [number, number]);

    // Two chords in the bar: make sure both are heard.
    if (bar.slots.length === 2) {
      if (!tiedIntoBar && !stabs.some(([pos]) => pos < 1.5)) stabs.unshift([0, 0.45]);
      if (!stabs.some(([pos]) => pos >= 1.5 && pos < 3.5)) stabs.push([1.5, 0.45]);
    }

    tiedIntoBar = false;
    for (const [pos, len] of stabs) {
      const beat = start + pos;
      if (nearHit(beat)) continue;
      if (pos === 3.5) tiedIntoBar = true;
      const accent = pos % 1 === 0.5 ? 6 : 0;
      play(beat, len, rng.range(62, 74) + accent);
    }

    for (const hit of hits) play(hit.beat, hitLength(hit), 100, "hit");
  }

  return releaseChords(events, timeline);
}
