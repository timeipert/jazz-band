// Piano comping, version 2. The rhythm comes from the phrase plan of the
// bandleader (plan.ts); this file decides how the chords are voiced and struck.
//
// - Two kinds of voicing: compact rootless voicings for short stabs, two-handed
//   spread voicings for held chords, accents, hits and the ending.
// - Fresh voicings on a repeated chord, and in the last phrase of a chorus now
//   and then a chromatic "slip" chord a half step above, before a downbeat stab.
// - A chord ends before the next one and before the harmony changes (release.ts).

import { chooseSpread, chooseVoicing } from "./voicings";
import { hitLength } from "./timeline";
import type { Timeline } from "./timeline";
import type { Rng } from "./rng";
import { BEATS_PER_BAR } from "./types";
import type { NoteEvent } from "./types";
import type { Phrase, Stab } from "./plan";
import { releaseChords } from "./release";

export function generateComping(timeline: Timeline, rng: Rng, phrases: Phrase[]): NoteEvent[] {
  const events: NoteEvent[] = [];
  let previous: number[] | undefined;
  let previousChordSymbol = "";
  let tiedIn = false;

  const nearHit = (beat: number) =>
    timeline.hits.some((h) => beat > h.beat - 1 - 1e-9 && beat < h.beat + hitLength(h) - 1e-9);

  /** Chooses the voicing for a stab and remembers it for voice leading. */
  const voice = (beat: number, spread: boolean): number[] => {
    const chord = timeline.chordAt(beat % 1 === 0.5 ? beat + 0.5 : beat);
    const next = timeline.chordAt(timeline.nextChangeAfter(beat + 0.5));
    const repeated = chord.symbol === previousChordSymbol;
    const ctx = { previous, next, avoid: repeated && rng.chance(0.45) ? previous : undefined };
    const notes = spread ? chooseSpread(chord, ctx, rng) : chooseVoicing(chord, ctx, rng);
    previous = notes;
    previousChordSymbol = chord.symbol;
    return notes;
  };

  /** Inner voices softer than the top voice, which carries the line. */
  const balance = (i: number, size: number) => (i === size - 1 ? 8 : i === 0 ? -1 : -5);

  const emit = (beat: number, beats: number, velocity: number, notes: number[], tag?: string) => {
    const roll = rng.range(0, notes.length > 4 ? 4 : 2.5); // the hands never strike all keys at once
    notes.forEach((midi, i) =>
      events.push({
        instrument: "piano",
        beat,
        duration: beats,
        midi,
        velocity: Math.max(1, Math.min(127, Math.round(velocity + balance(i, notes.length) + rng.range(-2, 2)))),
        jitterMs: rng.range(-3, 3) + i * roll,
        bar: Math.floor(beat / BEATS_PER_BAR),
        tag,
      }),
    );
  };

  for (const phrase of phrases) {
    const { bars } = phrase;
    const first = bars[0];
    const start = first.index * BEATS_PER_BAR;
    const { intensity, sustain, activity } = first.expression;
    const stabs: Stab[] = phrase.stabs.map(([p, l]) => [p, l]);

    // Each chord of a two-chord bar must be heard.
    bars.forEach((bar, k) => {
      if (bar.slots.length !== 2) return;
      const base = k * 8;
      // An anticipation on the "and" of the previous beat 4 (position base - 1) already sounds the first chord.
      if (!stabs.some(([p]) => p >= base - 1 && p < base + 3) && !(k === 0 && tiedIn)) stabs.push([base, 2]);
      if (!stabs.some(([p]) => p >= base + 3 && p < base + 7)) stabs.push([phrase.twoFeel ? base + 4 : base + 3, 2]);
    });
    stabs.sort((a, b) => a[0] - b[0]);

    let nextTiedIn = false;
    stabs.forEach(([pos, len], i) => {
      if (pos === 0 && tiedIn) return;
      const beat = start + pos / 2;
      if (nearHit(beat)) return;
      if (pos === bars.length * 8 - 1) nextTiedIn = true;
      const offbeat = pos % 2 === 1;
      const spread = len >= 3 || (first.formBar === 1 && i === 0) || (offbeat && len >= 2 && rng.chance(0.2 + intensity * 0.5));
      const velocity = 52 + intensity * 28 + (offbeat ? 4 : 0) + (pos / (bars.length * 8)) * 6;

      const before = beat - 0.5;
      const slip =
        phrase.role === "build" && !phrase.twoFeel && !offbeat && pos > 0 &&
        !stabs.some(([p]) => p === pos - 1) && !nearHit(before) && rng.chance(activity * 0.15);
      const notes = voice(beat, spread);
      if (slip) emit(before, 0.45, velocity - 16, notes.map((n) => n + 1), "approach");
      // Articulation: even a short stab rings a little; with high sustain the chords connect.
      emit(beat, Math.max(0.55, (len / 2) * (0.8 + sustain) + sustain * 0.8), velocity, notes);
    });
    tiedIn = nextTiedIn;

    const end = start + bars.length * BEATS_PER_BAR;
    for (const hit of timeline.hits.filter((h) => h.beat >= start && h.beat < end)) {
      emit(hit.beat, hitLength(hit), 102, voice(hit.beat, true), "hit");
    }
  }

  const ending = timeline.bars[timeline.bars.length - 1];
  if (!timeline.hits.some((h) => h.final)) {
    const beat = ending.index * BEATS_PER_BAR;
    emit(beat, 4, 84, voice(beat, true), "ending");
  }

  return releaseChords(events.sort((a, b) => a.beat - b.beat), timeline);
}
