// The bass player: a walking line in quarter notes for swing, a two-feel for
// half-time, triplet drops, and the hits of the arrangement.
//
// The approach and root weights follow the corpus study of 48 transcribed jazz
// bass lines by Riley and Dixon, "FiloBass" (ISMIR 2023, arXiv:2311.02023):
// about 68 % roots on a new chord; approaches to the next root mostly by
// semitone from above (27 %) or below (21 %), then whole step, fourth, fifth.

import { CHORD_SCALES, CHORD_TONES, nearest, notesInRange, pitchClassesOf } from "./chords";
import { RESPONSE } from "./response";
import { hitLength } from "./timeline";
import type { Timeline } from "./timeline";
import type { Rng } from "./rng";
import type { Phrase } from "./plan";
import { BEATS_PER_BAR } from "./types";
import type { Chord, NoteEvent } from "./types";

/** Range of the walking line on an upright bass: E1 to D3. */
export const BASS_LO = 28;
export const BASS_HI = 50;
/** Triplet drops start higher up on the G string. */
export const DROP_HI = 58;
/** The line is pulled towards this note so it does not stay at the bottom or top. */
const CENTER = 38;

/** Approach note relative to the target root, with the corpus share as weight. */
const APPROACHES: [offset: number, weight: number][] = [
  [1, 27], // semitone from above
  [-1, 21], // semitone from below
  [-2, 12], // whole step from below
  [-5, 10], // fifth of the target, from below
  [7, 4], // fifth of the target, from above
  [2, 4], // whole step from above
];

export function generateBass(timeline: Timeline, rng: Rng, phrases: Phrase[]): NoteEvent[] {
  const events: NoteEvent[] = [];
  let prev = 41; // F2: a central starting point
  /** When a figure was aimed at a note, the next downbeat plays exactly that note. */
  let promised: { beat: number; midi: number } | undefined;

  const add = (beat: number, midi: number, duration: number, velocity: number, tag?: string) => {
    events.push({
      instrument: "bass",
      beat,
      duration,
      midi,
      velocity: Math.round(Math.max(1, Math.min(127, velocity))),
      jitterMs: rng.range(-4, 4),
      bar: Math.floor(beat / BEATS_PER_BAR),
      tag,
    });
    prev = midi;
  };

  const phraseOf = (beat: number) => {
    const bar = Math.floor(beat / BEATS_PER_BAR);
    return phrases.find((p) => bar >= p.startBar && bar < p.startBar + p.bars.length);
  };
  /** True on the last beat of a phrase in which the bandleader gave the fill to the bass. */
  const bassFills = (beat: number) => {
    const p = phraseOf(beat);
    return p?.fill === "bass" && beat === (p.startBar + p.bars.length) * BEATS_PER_BAR - 1;
  };

  /** Beats where the bass rests because a hit is held. */
  const silent = (beat: number) =>
    timeline.hits.some((h) => beat > h.beat + 1e-9 && beat < h.beat + hitLength(h) - 1e-9);
  const hitWithin = (from: number, to: number) => timeline.hits.some((h) => h.beat >= from - 1e-9 && h.beat < to - 1e-9);
  const strength = (beat: number) => (timeline.barAt(beat).expression.intensity - 0.5) * 16;

  for (const bar of timeline.bars) {
    const start = bar.index * BEATS_PER_BAR;

    if (bar.isEnding) {
      if (!silent(start) && !timeline.hits.some((h) => h.final)) {
        add(start, nearest(bar.slots[0].chord.root, 33, BASS_LO, BASS_HI), 4, 92, "ending");
      }
      continue;
    }

    if (bar.plan.bass === "bossa") {
      bossaBar(start);
    } else if (bar.plan.bass === "halftime") {
      halftimeBar(start);
    } else {
      for (let b = 0; b < BEATS_PER_BAR; b++) walkBeat(start + b);
    }

    for (const hit of timeline.hits.filter((h) => h.beat >= start && h.beat < start + BEATS_PER_BAR)) {
      // The hit plays the root of the chord it lands on (anticipated if it falls on an offbeat).
      const chord = timeline.chordAt(hit.beat + 0.5);
      add(hit.beat, nearest(chord.root, hit.final ? 33 : prev, BASS_LO, BASS_HI), hitLength(hit), [90, 100, 108][hit.strength - 1], "hit");
    }
  }

  /** Bossa nova: root and fifth on 1 and 3, each with a short pickup eighth before the next. */
  function bossaBar(start: number) {
    const bar = timeline.barAt(start);
    const velocity = () => rng.range(84, 92) + strength(start);
    const free = (beat: number) => !silent(beat) && !timeline.hits.some((h) => h.beat === beat);
    for (const half of [0, 2]) {
      const beat = start + half;
      const chord = timeline.chordAt(beat);
      const root = nearest(chord.root, 36, BASS_LO, BASS_HI - 8);
      const fifth = nearest((chord.root + CHORD_TONES[chord.quality][2]) % 12, root + 5, BASS_LO, BASS_HI);
      const note = half === 0 || bar.slots.length === 2 ? root : fifth;
      if (free(beat)) add(beat, note, hitWithin(beat + 0.5, beat + 2) ? 1 : 1.45, velocity());
      const pickup = beat + 1.5;
      if (free(pickup) && !hitWithin(pickup, pickup + 0.5)) {
        const nextChord = timeline.chordAt(beat + 2);
        const towards = half === 0 && bar.slots.length === 1 ? fifth : nearest(nextChord.root, 36, BASS_LO, BASS_HI - 8);
        add(pickup, towards, 0.45, velocity() - 22, "pickup");
      }
    }
  }

  /** Where the root of a chord that starts now should sit. */
  function rootNote(chord: Chord): number {
    const note = nearest(chord.root, Math.round((prev * 2 + CENTER) / 3), BASS_LO, BASS_HI);
    // Repeating the same note on a chord change sounds stuck: take the other octave.
    if (note !== prev) return note;
    const other = nearest(chord.root, note > CENTER ? note - 12 : note + 12, BASS_LO, BASS_HI);
    return other;
  }

  function chordStartsAt(beat: number): boolean {
    return beat === 0 || timeline.nextChangeAfter(beat - 0.5) === beat;
  }

  function approachNote(target: number): number {
    const options = APPROACHES.map(([offset, weight]) => ({ note: target + offset, weight })).filter(
      (o) => o.note >= BASS_LO && o.note <= BASS_HI && o.note !== prev,
    );
    // The corpus weights, reduced for notes that would need a wide leap to reach.
    return rng.weighted(options, (o) => o.weight / (1 + Math.max(0, Math.abs(o.note - prev) - 4) ** 2 / 3)).note;
  }

  function downbeat(beat: number, chord: Chord): number {
    if (promised?.beat === beat) return promised.midi;
    const root = rootNote(chord);
    // A semitone or whole-step approach resolves to the root.
    if (Math.abs(root - prev) <= 2 || rng.chance(0.65)) return root;
    const [, third, fifth] = CHORD_TONES[chord.quality];
    return nearest((chord.root + rng.pick([third, fifth])) % 12, prev, BASS_LO, BASS_HI);
  }

  /**
   * Triplet drop: the hand rolls down across the strings in an eighth-note
   * triplet and lands on the root of the next chord, for example towards G:
   * Bb2 – G2 – D2 → G1 (third, octave, fifth, then the low root).
   */
  function tripletDrop(beat: number, velocity: number): boolean {
    const landing = beat + 1;
    if (hitWithin(beat, landing + 1) || silent(beat) || landing >= timeline.length - BEATS_PER_BAR) return false;
    const chord = timeline.chordAt(landing);
    const target = nearest(chord.root, 33, BASS_LO, BASS_LO + 11);
    const [, third, fifth, seventh] = CHORD_TONES[chord.quality];
    const notes = (target + 12 + third <= DROP_HI ? [12 + third, 12, fifth] : [12, seventh, fifth]).map((i) => target + i);
    add(beat, notes[0], 0.34, velocity + 4, "drop");
    add(beat + 1 / 3, notes[1], 0.34, velocity - 16, "drop");
    add(beat + 2 / 3, notes[2], 0.33, velocity - 10, "drop");
    promised = { beat: landing, midi: target };
    return true;
  }

  function walkBeat(beat: number) {
    if (silent(beat) || timeline.hits.some((h) => h.beat === beat)) return;
    const hitSoon = hitWithin(beat + 0.25, beat + 1);
    const { ornaments } = timeline.barAt(beat).expression;
    const chord = timeline.chordAt(beat);
    const nextChange = timeline.nextChangeAfter(beat);
    const beatsLeft = nextChange - beat; // 1 = last beat before the next chord
    const accent = beat % 2 === 1 ? 6 : 0; // a slight lift on 2 and 4
    const velocity = rng.range(84, 92) + accent + strength(beat);

    // A triplet drop only where the plan calls for it.
    if (bassFills(beat) && tripletDrop(beat, velocity)) return;

    let note: number;
    if (chordStartsAt(beat)) note = downbeat(beat, chord);
    else if (beatsLeft === 1) note = approachNote(rootNote(timeline.chordAt(nextChange)));
    else note = passing(chord, rootNote(timeline.chordAt(nextChange)), beatsLeft, beat % 2 === 0);
    add(beat, note, hitSoon ? 0.45 : 0.96, velocity);

    // Skip: a short muted note on the last triplet, a typical walking ornament.
    if (!hitSoon && rng.chance(RESPONSE.bassSkip(ornaments))) {
      events[events.length - 1].duration = 0.65;
      events.push({ ...events[events.length - 1], beat: beat + 2 / 3, duration: 0.2, velocity: 48, tag: "skip" });
    }
  }

  /** Inner beats: scale tones that move towards the target in a line that keeps its direction. */
  function passing(chord: Chord, target: number, beatsLeft: number, strong: boolean): number {
    const scale = notesInRange(pitchClassesOf(chord, CHORD_SCALES[chord.quality]), BASS_LO, BASS_HI);
    const tones = pitchClassesOf(chord, CHORD_TONES[chord.quality]);
    const last = events.length > 1 ? events[events.length - 2].midi! : prev;
    const direction = Math.sign(prev - last);
    // Aim a few notes past a near target, so the line has somewhere to travel.
    const aim = Math.abs(target - prev) < 4 ? target + (prev < CENTER ? 5 : -5) : target;
    const ideal = prev + (aim - prev) / beatsLeft;
    let best = scale[0];
    let bestCost = Infinity;
    for (const n of scale) {
      if (n === prev || Math.abs(n - prev) > 7) continue;
      let cost = Math.abs(n - ideal) + rng.next() * 2;
      if (strong && !tones.has(n % 12)) cost += 1.5;
      if (n === target) cost += 3; // arriving early weakens the next downbeat
      if (direction !== 0 && Math.sign(n - prev) !== direction) cost += 1;
      if (n === last) cost += 2; // no rocking back and forth
      if (cost < bestCost) {
        bestCost = cost;
        best = n;
      }
    }
    return best;
  }

  /**
   * Half-time ("two feel"): chord tones carry the line. The root on 1, on 3 the
   * fifth or third (one pattern for the whole phrase). Notes outside the chord
   * appear only as a short pickup into the next root.
   */
  function halftimeBar(start: number) {
    const bar = timeline.barAt(start);
    const phrase = phraseOf(start);
    const { ornaments } = bar.expression;
    const velocity = () => rng.range(86, 94) + strength(start);
    const nextBar = start + BEATS_PER_BAR;
    const chord = timeline.chordAt(start);

    if (!silent(start) && !timeline.hits.some((h) => h.beat === start)) {
      const root = promised?.beat === start ? promised.midi : rootNote(chord);
      add(start, root, hitWithin(start + 0.5, start + 2) ? 1.4 : 1.9, velocity());
    }

    const third = start + 2;
    if (silent(third) || timeline.hits.some((h) => h.beat === third)) return;
    const here = timeline.chordAt(third);
    let second: number;
    if (bar.slots.length === 2) {
      second = rootNote(here);
    } else if (phrase?.bassPattern === "third") {
      second = nearest((here.root + CHORD_TONES[here.quality][1]) % 12, prev + 3, BASS_LO, BASS_HI);
    } else {
      // The fifth below a high root, above a low one.
      second = nearest((here.root + CHORD_TONES[here.quality][2]) % 12, prev + (prev > CENTER ? -5 : 7), BASS_LO, BASS_HI);
    }

    const free = !hitWithin(third + 0.5, nextBar + 1);
    const lastBar = !!phrase && bar.index === phrase.startBar + phrase.bars.length - 1;
    const drop = free && bassFills(start + 3);
    // A pickup belongs to the end of the phrase, now and then to the middle of it.
    const middle = !!phrase && bar.index === phrase.startBar + 1;
    const pickup = free && !drop && ((lastBar && phrase?.fill === "none" && rng.chance(0.3 + ornaments)) || (middle && rng.chance(ornaments * 0.6)));

    add(third, second, drop || pickup ? 0.95 : free ? 1.9 : 1.4, velocity());
    if (drop) {
      tripletDrop(start + 3, velocity());
    } else if (pickup) {
      const target = nearest(timeline.chordAt(nextBar).root, Math.round((prev * 2 + CENTER) / 3), BASS_LO + 1, BASS_HI - 2);
      add(start + 3, approachNote(target), 0.95, velocity() - 8, "pickup");
      promised = { beat: nextBar, midi: target };
    }
  }

  return events;
}
