// Entry point of the engine: lead sheet + arrangement + seed → list of notes.

import { generateBass } from "./bass";
import type { BassPatternSettings } from "./bassPatterns";
import { generateDrums } from "./drums";
import { generateComping } from "./comping";
import type { Voicing } from "./comping";
import { DEFAULT_WEIGHTS } from "./rules";
import type { RuleWeights } from "./rules";
import { applyEnsemblePocket } from "./timing";
import type { RhythmSettings } from "./figures";
import { applyEdits, emptyEdits, melodyNotes } from "./score";
import { planPhrases } from "./plan";
import type { Phrase } from "./plan";
import { createRng, streamSeed } from "./rng";
import { buildTimeline } from "./timeline";
import type { Timeline } from "./timeline";
import type { Arrangement, CompInstrument, NoteEvent, Song } from "./types";

export interface Performance {
  events: NoteEvent[];
  timeline: Timeline;
  /** The bandleader's plan, one entry per four-bar phrase. */
  phrases: Phrase[];
  /** Beat (count-in included) at which the first chorus starts. */
  songStart: number;
  /** Total length in beats, count-in included. */
  totalBeats: number;
  /** Every chord of the chord instrument with the reasons for its voicing, in order. */
  voicings: Voicing[];
}

export interface PerformOptions {
  /** Which chord instrument comps; default is the acoustic piano. */
  comp?: CompInstrument;
  /** Strength of each voicing rule (rules.ts); default: all at 1. */
  rules?: RuleWeights;
  /** The pianist's figures and articulation (figures.ts). */
  rhythm?: RhythmSettings;
  /** Custom and weighted bass patterns for non-walking styles (bassPatterns.ts). */
  bassPatterns?: BassPatternSettings;
  /** The bass is played slap style: the notes get thumb slaps, pops and dead strokes (bassPhrasing.ts). */
  slap?: boolean;
}

export function perform(song: Song, arrangement: Arrangement, seed: number, options: PerformOptions = {}): Performance {
  const timeline = buildTimeline(song, arrangement);
  const phrases = planPhrases(timeline, createRng(streamSeed(seed, "plan")), options.rhythm);
  const edits = arrangement.edits ?? emptyEdits();
  const bass = applyEdits(generateBass(timeline, createRng(streamSeed(seed, "bass")), phrases, options.bassPatterns, options.slap), edits.bass, "bass", timeline.bars);
  const songStart = arrangement.countInBars * timeline.bars[0].beats;
  const tune: NoteEvent[] = !arrangement.melody
    ? []
    : melodyNotes(arrangement.melody, song.form.map((_, i) => song.meters?.[i]), arrangement.choruses.length)
        // A pickup may sound in the count-in, but not before it.
        .filter((n) => n.beat >= -songStart)
        .map((n) => ({
          instrument: "melody",
          beat: n.beat,
          duration: n.duration * 0.95,
          midi: n.midi,
          velocity: 84,
          jitterMs: 0,
          bar: n.beat < 0 ? -1 : timeline.barAt(n.beat).index,
        }));

  const voicings: Voicing[] = [];
  const comping = generateComping(timeline, createRng(streamSeed(seed, "piano")), phrases, options.comp, options.rules ?? DEFAULT_WEIGHTS, voicings, options.rhythm, tune);
  const piano = applyEdits(comping, edits.piano, "piano", timeline.bars);
  // The drummer listens to the pianist, so the drums are generated after the piano.
  const stabs = [...new Set(piano.filter((e) => e.tag === undefined).map((e) => e.beat))];
  const drums = generateDrums(timeline, createRng(streamSeed(seed, "drums")), arrangement.countInBars, stabs, phrases);

  const band = [...bass, ...drums, ...piano];
  applyEnsemblePocket(band, createRng(streamSeed(seed, "plan") ^ 0x517cc1b7), timeline.length, (beat) =>
    timeline.barAt(beat).expression.pocket,
  );

  const events = [...band, ...tune]
    .map((e) => {
      const straight = e.beat >= 0 ? timeline.barAt(e.beat).straight : 0;
      return { ...e, beat: e.beat + songStart, ...(straight ? { straight } : {}) };
    })
    .sort((a, b) => a.beat - b.beat || a.instrument.localeCompare(b.instrument));

  return { events, timeline, phrases, songStart, totalBeats: songStart + timeline.length, voicings };
}
