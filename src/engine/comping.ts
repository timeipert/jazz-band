// The chord instrument. The rhythm comes from the phrase plan of the bandleader
// (plan.ts); this file decides how the chords are voiced and struck.
//
// - Register, colour, loudness and length follow the curves of the arrangement.
// - All chords of a phrase are voiced together (voicings.ts).
// - With much colour, some strokes of the figure change harmony: a chromatic
//   approach chord before a new harmony, a passing chord a scale step up on a
//   chord that lasts. They never add strokes, and they stay rare (response.ts).
// - Never two chords an eighth apart: with swing that sounds like a rushed
//   double stroke, especially when the second one falls on the downbeat.
// - A chord ends before the next one and before the harmony changes (release.ts).

import { voicePhrase } from "./voicings";
import type { Choice } from "./voicings";
import { DEFAULT_WEIGHTS } from "./rules";
import type { RuleWeights } from "./rules";
import { hitLength } from "./timeline";
import type { Timeline } from "./timeline";
import type { Rng } from "./rng";
import { chordScale } from "./chords";
import { RESPONSE } from "./response";
import { isBusy } from "./types";
import type { Chord, CompInstrument, NoteEvent } from "./types";
import type { Phrase } from "./plan";
import { defaultRhythm } from "./figures";
import type { RhythmSettings, Stab } from "./figures";
import { releaseChords } from "./release";

/** One chord as it was played, with the reasons for its voicing. */
export interface Voicing extends Choice {
  /** Song beat (count-in excluded). */
  beat: number;
  chord: string;
  /** Set when an approach or passing chord replaced the chosen voicing. */
  moved?: "approach" | "passing";
}

export function generateComping(
  timeline: Timeline,
  rng: Rng,
  phrases: Phrase[],
  instrument: CompInstrument = "piano",
  weights: RuleWeights = DEFAULT_WEIGHTS,
  log: Voicing[] = [],
  rhythm: RhythmSettings = defaultRhythm(),
  melody: NoteEvent[] = [],
): NoteEvent[] {
  const guitar = instrument === "guitar" || instrument === "guitar-four" || instrument === "acoustic-guitar";
  const events: NoteEvent[] = [];
  let previous: number[] | undefined;
  let tiedIn = false;

  const nearHit = (beat: number) =>
    timeline.hits.some((h) => beat > h.beat - 1 - 1e-9 && beat < h.beat + hitLength(h) - 1e-9);

  interface Stroke {
    beat: number;
    duration: number;
    velocity: number;
    tag?: string;
  }

  /** The chord a stroke belongs to: an anticipation already sounds the next one. */
  const chordFor = (beat: number) => timeline.chordAt(beat % 1 === 0.5 ? beat + 0.5 : beat);

  /** Melody MIDI pitches sounding during `[beat - 0.05, beat + duration]`. */
  const melodyAt = (beat: number, duration: number): number[] => {
    if (melody.length === 0) return [];
    const end = beat + duration;
    const out: number[] = [];
    for (const n of melody) {
      if (n.midi !== undefined && n.beat < end && n.beat + n.duration > beat - 0.05) out.push(n.midi);
    }
    return out;
  };

  /** Voices a group of strokes together and writes their notes. */
  const playGroup = (strokes: Stroke[], target: (beat: number, index: number) => number, leaps: Set<number>) => {
    strokes.sort((a, b) => a.beat - b.beat);
    const requests = strokes.map((s, i) => {
      const { color, intensity } = timeline.expressionAt(s.beat);
      const sounding = melodyAt(s.beat, s.duration);
      return {
        chord: chordFor(s.beat),
        next: timeline.chordAt(timeline.nextChangeAfter(s.beat + 0.5)),
        guitar,
        color,
        intensity,
        leap: leaps.has(i),
        target: target(s.beat, i),
        ...(sounding.length > 0 ? { melody: sounding } : {}),
      };
    });
    const choices = voicePhrase(requests, previous, rng, weights);
    const voiced = choices.map((c) => c.notes);
    const played = voiced.map((notes) => ({ notes, tag: undefined as string | undefined, moved: undefined as Voicing["moved"] }));
    const free = (i: number) => strokes[i].tag === undefined && !nearHit(strokes[i].beat);
    const same = (a: number, b: number) => requests[a].chord.symbol === requests[b].chord.symbol;

    // Colour never adds strokes: it changes the harmony of strokes the figure already has,
    // so the rhythm stays that of the figure. At most one of each kind per phrase.
    //
    // Approach chord ("sidestepping"): the stroke just before a new harmony that
    // lands on beat 1 or 3 takes the target voicing a half step above or below.
    // Only when the old harmony was already heard on an earlier stroke.
    const approaches = strokes
      .map((_, i) => i)
      .filter((i) => {
        const target = i + 1;
        if (target >= strokes.length || i < 1 || !free(i)) return false;
        const gap = strokes[target].beat - strokes[i].beat;
        const bar = timeline.barAt(strokes[target].beat);
        const strong = [0, bar.meter.split].includes(strokes[target].beat - bar.start);
        return !same(i, target) && same(i - 1, i) && gap >= 1 && gap <= 1.5 && strong;
      });
    for (const i of approaches) {
      if (!rng.chance(RESPONSE.approach(requests[i].color) * weights.approach)) continue;
      const shifted = voiced[i + 1].map((n) => n + (rng.chance(0.65) ? 1 : -1));
      if (shifted[0] < 46 || shifted[shifted.length - 1] > 84) continue;
      played[i] = { notes: shifted, tag: "approach", moved: "approach" };
      break;
    }
    // Passing chord: on a harmony that lasts, a weak stroke between two strokes of
    // the same chord moves the shape a scale step up; the next stroke returns.
    const passings = strokes
      .map((_, i) => i)
      .filter((i) => i >= 1 && i + 1 < strokes.length && free(i) && same(i - 1, i) && same(i, i + 1) && (strokes[i].beat - timeline.barAt(strokes[i].beat).start) % 2 !== 0);
    for (const i of passings) {
      if (played[i].tag || !rng.chance(RESPONSE.passing(requests[i].color) * weights.passing)) continue;
      const moved = voiced[i].map((n) => scaleStep(n, requests[i].chord));
      if (moved[moved.length - 1] > 84) continue;
      played[i] = { notes: moved, tag: "approach", moved: "passing" };
      break;
    }

    played.forEach(({ notes, moved }, i) =>
      log.push({ ...choices[i], notes, moved, beat: strokes[i].beat, chord: requests[i].chord.symbol }),
    );
    played.forEach(({ notes, tag }, i) =>
      emit(
        strokes[i].beat,
        strokes[i].duration,
        strokes[i].velocity - (tag ? 6 : 0),
        notes,
        tag ?? strokes[i].tag,
        guitar && strokes[i].beat % 1 !== 0 && strokes[i].duration <= 0.65,
      ),
    );
    previous = voiced[voiced.length - 1];
  };

  /** Inner voices softer than the top voice; guitars feather bass strings and articulate the top string. */
  const balance = (i: number, size: number) =>
    guitar ? (i === size - 1 ? 4 : i === 0 ? -4 : -1) : i === size - 1 ? 8 : i === 0 ? -1 : -5;

  const emit = (beat: number, beats: number, velocity: number, notes: number[], tag?: string, upstroke = false) => {
    const pocket = beat >= 0 ? timeline.barAt(beat).expression.pocket : 0.5;
    const roll = guitar ? rng.range(10, 17) : rng.range(0, notes.length > 4 ? 4 : 2.5); // a strum, or two hands
    const humanize = rng.range(-2.6, 2.6) * (0.3 + pocket * 1.4);
    notes.forEach((midi, i) => {
      const order = upstroke ? notes.length - 1 - i : i;
      events.push({
        instrument: "piano",
        beat,
        duration: beats,
        midi,
        velocity: Math.max(1, Math.min(127, Math.round(velocity + balance(i, notes.length) + rng.range(-2, 2)))),
        jitterMs: humanize + order * roll,
        bar: timeline.barAt(Math.max(0, beat)).index,
        tag,
      });
    });
  };

  for (const phrase of phrases) {
    const { bars } = phrase;
    const first = bars[0];
    const start = first.start;
    const eighths = first.beats * 2;
    const total = bars.reduce((sum, bar) => sum + bar.beats, 0);
    const stabs: Stab[] = phrase.stabs.map(([p, l]) => [p, l]);

    // A chord held across a change on beat 3 is struck again there, on the beat.
    // Nothing else is added to a figure: inserted strokes make its rhythm sound wrong.
    bars.forEach((bar, k) => {
      const base = k * eighths;
      const split = bar.meter.split * 2;
      if (bar.slots.length !== 2 || isBusy(bar) || bar.expression.density < 0.2 || stabs.some(([p]) => p >= base + split - 1 && p < base + eighths - 1)) return;
      const held = stabs.find(([p, l]) => p >= base - 1 && p < base + split - 1 && l >= 3 && p + l > base + split);
      if (held) stabs.push([base + split, Math.max(2, held[0] + held[1] - (base + split))]);
    });
    stabs.sort((a, b) => a[0] - b[0]);
    let spaced = withoutDoubleStrokes(stabs, eighths);
    // A figure cannot follow a bar with many chords: there the pianist strikes each one.
    bars.forEach((bar, k) => {
      if (!isBusy(bar)) return;
      const base = k * eighths;
      const anticipated = spaced.some(([p]) => p === base - 1);
      spaced = spaced.filter(([p]) => p < base || p >= base + eighths - 1);
      bar.slots.forEach((slot, i) => {
        if (i === 0 && anticipated) return;
        const until = bar.slots[i + 1]?.beat ?? bar.beats;
        spaced.push([base + slot.beat * 2, Math.max(2, (until - slot.beat) * 2 - 1)]);
      });
      spaced.sort((a, b) => a[0] - b[0]);
    });

    const strokes: Stroke[] = [];
    let nextTiedIn = false;
    const four = instrument === "guitar-four" && phrase.feel === "swing";

    if (four) {
      // "Freddie Green": crisp muted quarter-note chunks on every beat, leaning gently on 2 and 4.
      for (let b = 0; b < total; b++) {
        const beat = start + b;
        if (timeline.hits.some((h) => beat >= h.beat - 0.5 && beat < h.beat + hitLength(h))) continue;
        const { intensity, sustain } = timeline.expressionAt(beat);
        strokes.push({ beat, duration: 0.22 + sustain * 0.14, velocity: 38 + intensity * 26 + ((b % first.beats) % 2 ? 8 : 0) });
      }
    } else {
      spaced.forEach(([pos, len]) => {
        if (pos === 0 && tiedIn) return;
        const beat = start + pos / 2;
        if (nearHit(beat)) return;
        if (pos === total * 2 - 1) nextTiedIn = true;
        const offbeat = pos % 2 === 1;
        const { intensity, sustain } = timeline.expressionAt(beat);
        // A push or a held offbeat chord is an accent; a short offbeat stab is a light answer.
        // When a melody/soloist is active, duck slightly; answer with a gentle lift in rests.
        const bar = timeline.barAt(beat);
        const underMelody = melodyAt(beat, 0.5).length > 0;
        const inRest = melody.length > 0 && melodyAt(bar.start, bar.beats).length === 0;
        const feelVel = phrase.feel === "ballad" ? -8 : phrase.feel === "funk" ? 4 : 0;
        const dynamics = (underMelody ? -5 : inRest ? 4 : 0) + feelVel;
        const velocity = 46 + intensity * 40 + (offbeat ? (len >= 2 ? 9 : -3) : 0) + (pos / (total * 2)) * 5 + dynamics;
        // Articulation follows the figure and style: funk stays crisp, ballad rings softly.
        const straight = phrase.bossa || phrase.feel === "samba" || phrase.feel === "afro";
        const length = len === 1 ? (straight ? 0.42 : phrase.feel === "funk" ? 0.28 : 0.3) + sustain * 0.45 : (len / 2) * (0.7 + sustain * 0.35);
        strokes.push({ beat, duration: Math.max(0.25, length * rhythm.length), velocity });
      });
    }
    tiedIn = nextTiedIn;

    const end = start + total;
    for (const hit of timeline.hits.filter((h) => h.beat >= start && h.beat < end)) {
      strokes.push({ beat: hit.beat, duration: hitLength(hit), velocity: [72, 88, 102][hit.strength - 1], tag: "hit" });
    }
    strokes.sort((a, b) => a.beat - b.beat);

    // The register curve places the top voice; the phrase arches around it. Now
    // and then a phrase starts a little above or below, reached by a jump.
    const offset = !four && rng.chance(0.3) ? rng.pick([-5, 4, 5]) : 0;
    const target = (beat: number, i: number) => {
      const x = strokes.length > 1 ? i / (strokes.length - 1) : 0;
      const arch = phrase.role === "build" ? x * 4 - 1 : Math.sin(x * Math.PI) * 3 - 1;
      return (guitar ? 55 + timeline.expressionAt(beat).register * 12 : 58 + timeline.expressionAt(beat).register * 14) + offset * (1 - x) + arch;
    };
    // Where the wanted register is far from the hands, the first chord jumps there.
    const leaps = new Set<number>();
    if (!four && previous && strokes.length > 0 && Math.abs(target(strokes[0].beat, 0) - previous[previous.length - 1]) > 4) leaps.add(0);
    playGroup(strokes, target, leaps);
  }

  const ending = timeline.bars[timeline.bars.length - 1];
  if (!timeline.hits.some((h) => h.final)) {
    const beat = ending.start;
    playGroup([{ beat, duration: ending.beats, velocity: 84, tag: "ending" }], () => (guitar ? 64 : 72), new Set());
  }

  return releaseChords(events.sort((a, b) => a.beat - b.beat), timeline);
}

/**
 * Removes one of two stabs that are only an eighth apart. An anticipation on the
 * last eighth of a bar wins over the following downbeat; otherwise the later stab
 * stays, because it carries the newer harmony.
 */
function withoutDoubleStrokes(stabs: Stab[], eighths: number): Stab[] {
  const out: Stab[] = [];
  for (const stab of stabs) {
    const previous = out[out.length - 1];
    if (!previous || stab[0] - previous[0] >= 2) out.push(stab);
    else if (previous[0] % eighths !== eighths - 1) out[out.length - 1] = stab;
  }
  return out;
}

/** The next note of the chord's scale above `note`. */
function scaleStep(note: number, chord: Chord): number {
  const scale = chordScale(chord);
  for (let up = 1; up <= 3; up++) if (scale.includes((note + up - chord.root + 120) % 12)) return note + up;
  return note;
}
