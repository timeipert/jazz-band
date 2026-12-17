// Entry point of the engine: lead sheet + arrangement + seed → list of notes.

import { generateBass } from "./bass";
import { generateDrums } from "./drums";
import { generateComping } from "./comping";
import { generatePiano } from "./piano";
import { planPhrases } from "./plan";
import type { Phrase } from "./plan";
import { createRng, streamSeed } from "./rng";
import { buildTimeline } from "./timeline";
import type { Timeline } from "./timeline";
import { BEATS_PER_BAR } from "./types";
import type { Arrangement, NoteEvent, Song } from "./types";

export interface Performance {
  events: NoteEvent[];
  timeline: Timeline;
  /** The bandleader's plan, one entry per four-bar phrase. */
  phrases: Phrase[];
  /** Beat (count-in included) at which the first chorus starts. */
  songStart: number;
  /** Total length in beats, count-in included. */
  totalBeats: number;
}

/**
 * Comping algorithm of the pianist: "cells" is version 1 (one-bar cells, piano.ts),
 * "phrases" is version 2 (two-bar phrases with motifs, comping.ts). Both stay
 * available so they can be compared by ear on the same seed.
 */
export type PianoStyle = "cells" | "phrases";

export interface PerformOptions {
  piano?: PianoStyle;
}

export function perform(song: Song, arrangement: Arrangement, seed: number, options: PerformOptions = {}): Performance {
  const timeline = buildTimeline(song, arrangement);
  const phrases = planPhrases(timeline, createRng(streamSeed(seed, "plan")));
  const bass = generateBass(timeline, createRng(streamSeed(seed, "bass")), phrases);
  const pianoRng = createRng(streamSeed(seed, "piano"));
  const piano = options.piano === "cells" ? generatePiano(timeline, pianoRng) : generateComping(timeline, pianoRng, phrases);
  // The drummer listens to the pianist, so the drums are generated after the piano.
  const stabs = [...new Set(piano.filter((e) => e.tag === undefined).map((e) => e.beat))];
  const drums = generateDrums(timeline, createRng(streamSeed(seed, "drums")), arrangement.countInBars, stabs, phrases);

  const songStart = arrangement.countInBars * BEATS_PER_BAR;
  const events = [...bass, ...drums, ...piano]
    .map((e) => ({ ...e, beat: e.beat + songStart }))
    .sort((a, b) => a.beat - b.beat || a.instrument.localeCompare(b.instrument));

  return { events, timeline, phrases, songStart, totalBeats: songStart + timeline.length };
}
