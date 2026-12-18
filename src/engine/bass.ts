// The bass player: a walking line in quarter notes for swing (solved per phrase
// by a 2nd-order HMM/Viterbi model in bassHmm.ts), a two-feel for half-time,
// triplet drops, and the hits of the arrangement.
//
// The approach, root, and interval weights follow:
//   - Shiga & Kitahara (CMMR 2019 / LNCS 2021), "Generating Walking Bass Lines with HMM"
//   - Riley & Dixon (ISMIR 2023), "FiloBass" (arXiv:2311.02023)

import { chordTones, nearest } from "./chords";
import { OPEN_STRINGS, solveWalkingPhrase } from "./bassHmm";
import type { WalkBeatSpec } from "./bassHmm";
import { RESPONSE } from "./response";
import { hitLength } from "./timeline";
import type { Timeline } from "./timeline";
import type { Rng } from "./rng";
import type { Phrase } from "./plan";
import { groupStarts } from "./meter";
import { isBusy } from "./types";
import type { Chord, NoteEvent } from "./types";

/** The pitch class the bass owes a chord: its root, or the note after the slash. */
const low = (chord: Chord) => chord.bass ?? chord.root;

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

  const add = (beat: number, midi: number, duration: number, velocity: number, tag?: string, jitter?: number) => {
    events.push({
      instrument: "bass",
      beat,
      duration,
      midi,
      velocity: Math.round(Math.max(1, Math.min(127, velocity))),
      jitterMs: jitter ?? rng.range(-2.2, 2.2),
      bar: timeline.barAt(Math.max(0, beat)).index,
      tag,
    });
    prev = midi;
  };

  const phraseOf = (beat: number) => {
    const bar = timeline.barAt(beat).index;
    return phrases.find((p) => bar >= p.startBar && bar < p.startBar + p.bars.length);
  };
  /** True on the last beat of a phrase in which the bandleader gave the fill to the bass. */
  const bassFills = (beat: number) => {
    const p = phraseOf(beat);
    const last = p?.bars[p.bars.length - 1];
    return p?.fill === "bass" && !!last && beat === last.start + last.beats - 1;
  };

  /** Beats where the bass rests because a hit is held. */
  const silent = (beat: number) =>
    timeline.hits.some((h) => beat > h.beat + 1e-9 && beat < h.beat + hitLength(h) - 1e-9);
  const hitWithin = (from: number, to: number) => timeline.hits.some((h) => h.beat >= from - 1e-9 && h.beat < to - 1e-9);
  const strength = (beat: number) => (timeline.barAt(beat).expression.intensity - 0.5) * 16;

  interface PendingWalk extends WalkBeatSpec {
    holdBeats?: number;
  }

  let pendingWalk: PendingWalk[] = [];
  let lastBreathBar = -3;
  let lastBarNotes = new Map<number, number>();
  let lastBarChord = "";

  const flushWalk = () => {
    if (pendingWalk.length === 0) return;
    const midis = solveWalkingPhrase(pendingWalk, rng, {
      lo: BASS_LO,
      hi: BASS_HI,
      center: CENTER,
      prevMidi: prev,
    });
    for (let i = 0; i < pendingWalk.length; i++) {
      const { beat, beatInBar, barSplit, holdBeats, chord, barIndex } = pendingWalk[i];
      const midi = midis[i];
      if (i === 0 || pendingWalk[i - 1].barIndex !== barIndex) {
        if (i > 0) lastBarNotes = new Map();
      }
      lastBarNotes.set(beatInBar, midi);
      lastBarChord = chord.symbol;
      const hitSoon = hitWithin(beat + 0.25, beat + 1);
      const { ornaments, pocket } = timeline.barAt(beat).expression;
      const pocketScale = 0.3 + pocket * 1.4;
      const isStrong = beatInBar === 0 || beatInBar === barSplit;
      const accent = beat % 2 === 1 ? 6 : 0; // a slight lift on 2 and 4
      const openBonus = OPEN_STRINGS.has(midi) ? 3 : 0;
      const upperLift = midi >= 46 ? 2 : 0;
      const velocity = rng.range(84, 92) + accent + openBonus + upperLift + strength(beat);

      // Expressive articulation & microtiming:
      // Strong beats sit deep and slightly fuller; weak beats and high G-string notes breathe a touch lighter.
      const baseDur = holdBeats ?? (isStrong ? 0.98 : rng.range(0.89, 0.95));
      const dur = hitSoon ? 0.45 : Math.min(holdBeats ?? 1.0, baseDur + (OPEN_STRINGS.has(midi) ? 0.03 : 0));
      const jitter = (isStrong ? rng.range(-1.5, 1.5) : midi >= 46 ? rng.range(-2.8, 2.8) : rng.range(-2.3, 2.3)) * pocketScale;
      add(beat, midi, dur, velocity, undefined, jitter);

      // Skip or tonal triplet pickup on the last triplet before the next beat.
      if (!hitSoon && !holdBeats && rng.chance(RESPONSE.bassSkip(ornaments))) {
        events[events.length - 1].duration = 0.64;
        const nextMidi = midis[i + 1];
        const tonalPickup = nextMidi !== undefined && ornaments > 0.35 && rng.chance(0.4);
        const pickupMidi = tonalPickup
          ? Math.max(BASS_LO, Math.min(BASS_HI, nextMidi + (rng.chance(0.6) ? -1 : 1)))
          : midi;
        events.push({
          ...events[events.length - 1],
          beat: beat + 2 / 3,
          midi: pickupMidi,
          duration: tonalPickup ? 0.24 : 0.2,
          velocity: tonalPickup ? Math.round(velocity * 0.72) : 48,
          jitterMs: rng.range(-2.5, 2.5) * pocketScale,
          tag: "skip",
        });
      }
    }
    pendingWalk = [];
  };

  for (const bar of timeline.bars) {
    const start = bar.start;

    if (bar.isEnding) {
      flushWalk();
      if (!silent(start) && !timeline.hits.some((h) => h.final)) {
        add(start, nearest(low(bar.slots[0].chord), 33, BASS_LO, BASS_HI), bar.beats, 92, "ending");
      }
      continue;
    }

    if (isBusy(bar) && (bar.plan.bass !== "swing" || bar.meter.compound)) {
      flushWalk();
      busyBar(bar);
    } else if (bar.meter.compound) {
      flushWalk();
      compoundBar(bar);
    } else if (bar.plan.bass === "bossa" && bar.meter.sig === "4/4") {
      flushWalk();
      bossaBar(start);
    } else if (bar.plan.bass === "samba" && bar.meter.sig === "4/4") {
      flushWalk();
      sambaBar(start);
    } else if (bar.plan.bass === "afro" && bar.meter.sig === "4/4") {
      flushWalk();
      afroBar(start);
    } else if (bar.plan.bass === "funk" && bar.meter.sig === "4/4") {
      flushWalk();
      funkBar(start);
    } else if (bar.plan.bass === "ballad" && bar.meter.sig === "4/4") {
      flushWalk();
      balladBar(start);
    } else if (bar.plan.bass === "halftime" || bar.plan.bass === "bossa" || bar.plan.bass === "samba" || bar.plan.bass === "afro" || bar.plan.bass === "funk" || bar.plan.bass === "ballad") {
      flushWalk();
      halftimeBar(start);
    } else {
      const phrase = phraseOf(start);
      const { intensity, bassMotion, bassSpace } = bar.expression;
      const registerBias = (intensity - 0.5) * 6 + (phrase?.role === "build" ? 2.5 : 0);

      // Occasional rhythmic "space" (a held half-note breath leaving beat 2 or beat 4 silent)
      // driven directly by the Style `bassSpace` curve.
      let skipBeat = -1;
      const minGap = bassSpace > 0.7 ? 2 : 3;
      if (
        bar.meter.sig === "4/4" &&
        !isBusy(bar) &&
        bar.index > 0 &&
        bar.index - lastBreathBar >= minGap &&
        !hitWithin(start, start + bar.beats + 0.5)
      ) {
        const breathChance = bassSpace * 0.34;
        if (rng.chance(breathChance)) {
          if (!chordStartsAt(start + 1) && rng.chance(0.55)) skipBeat = 1;
          else if (!chordStartsAt(start + 3) && !bassFills(start + 3)) skipBeat = 3;
          if (skipBeat !== -1) lastBreathBar = bar.index;
        }
      }

      for (let b = 0; b < bar.beats; b++) {
        if (b === skipBeat) continue;
        const beat = start + b;
        if (silent(beat) || timeline.hits.some((h) => h.beat === beat)) {
          flushWalk();
          continue;
        }
        if (bassFills(beat)) {
          flushWalk();
          const accent = beat % 2 === 1 ? 6 : 0;
          const velocity = rng.range(84, 92) + accent + strength(beat);
          if (tripletDrop(beat, velocity)) continue;
        }
        const nextChange = timeline.nextChangeAfter(beat);
        const lockedMidi = promised?.beat === beat ? promised.midi : undefined;
        if (lockedMidi !== undefined) promised = undefined;
        const holdsBreath = (skipBeat === 1 && b === 0) || (skipBeat === 3 && b === 2);
        const chord = timeline.chordAt(beat);
        const avoidMidi = pendingWalk.length === 0 && chord.symbol === lastBarChord ? lastBarNotes.get(b) : undefined;
        pendingWalk.push({
          beat,
          barIndex: bar.index,
          beatInBar: b,
          barSplit: bar.meter.split,
          chord,
          nextChord: timeline.chordAt(nextChange),
          isNewChord: chordStartsAt(beat),
          isBusy: isBusy(bar),
          isApproach: nextChange - beat === 1 || (skipBeat === 3 && b === 2 && nextChange === start + bar.beats),
          motion: bassMotion,
          registerBias,
          avoidMidi,
          lockedMidi,
          ...(holdsBreath ? { holdBeats: 1.8 } : {}),
        });
      }
      // Solve one phrase at a time so the HMM plans over 4-bar harmonic arcs.
      const isLastInPhrase = phrase && bar.index === phrase.startBar + phrase.bars.length - 1;
      if (isLastInPhrase || pendingWalk.length >= 16) flushWalk();
    }

    const barHits = timeline.hits.filter((h) => h.beat >= start && h.beat < start + bar.beats);
    if (barHits.length > 0) flushWalk();
    for (const hit of barHits) {
      // The hit plays the root of the chord it lands on (anticipated if it falls on an offbeat).
      const chord = timeline.chordAt(hit.beat + 0.5);
      add(hit.beat, nearest(low(chord), hit.final ? 33 : prev, BASS_LO, BASS_HI), hitLength(hit), [90, 100, 108][hit.strength - 1], "hit");
    }
  }
  flushWalk();

  /** A bar with many chords, outside a walking line: the root of each. */
  function busyBar(bar: (typeof timeline.bars)[number]) {
    bar.slots.forEach((slot, i) => {
      const beat = bar.start + slot.beat;
      if (silent(beat) || timeline.hits.some((h) => h.beat === beat)) return;
      const until = bar.slots[i + 1]?.beat ?? bar.beats;
      add(beat, rootNote(slot.chord), hitWithin(beat + 0.25, beat + 1) ? 0.45 : until - slot.beat - 0.1, rng.range(86, 94) + strength(beat));
    });
  }

  /** 6/8 and 12/8: one note per dotted quarter, the root where a chord starts, else the fifth. */
  function compoundBar(bar: (typeof timeline.bars)[number]) {
    for (const [i, offset] of groupStarts(bar.meter).entries()) {
      const beat = bar.start + offset;
      if (silent(beat) || timeline.hits.some((h) => h.beat === beat)) continue;
      const chord = timeline.chordAt(beat);
      const note = chordStartsAt(beat)
        ? rootNote(chord)
        : nearest((chord.root + chordTones(chord)[2]) % 12, prev, BASS_LO, BASS_HI);
      add(beat, note, hitWithin(beat + 0.25, beat + 1.5) ? 0.45 : bar.meter.groups[i] - 0.1, rng.range(84, 92) + strength(beat));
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
      const root = nearest(low(chord), 36, BASS_LO, BASS_HI - 8);
      const fifth = nearest((chord.root + chordTones(chord)[2]) % 12, root + 5, BASS_LO, BASS_HI);
      const note = half === 0 || bar.slots.length === 2 ? root : fifth;
      if (free(beat)) add(beat, note, hitWithin(beat + 0.5, beat + 2) ? 1 : 1.45, velocity());
      const pickup = beat + 1.5;
      if (free(pickup) && !hitWithin(pickup, pickup + 0.5)) {
        const nextChord = timeline.chordAt(beat + 2);
        const towards = half === 0 && bar.slots.length === 1 ? fifth : nearest(low(nextChord), 36, BASS_LO, BASS_HI - 8);
        add(pickup, towards, 0.45, velocity() - 22, "pickup");
      }
    }
  }

  /** Samba: driving surdo 1 & 3 with buoyant 16th-note pickups into the next harmonic anchor. */
  function sambaBar(start: number) {
    const bar = timeline.barAt(start);
    const vel = () => rng.range(84, 92) + strength(start);
    const free = (beat: number) => !silent(beat) && !timeline.hits.some((h) => h.beat === beat);
    for (const half of [0, 2]) {
      const beat = start + half;
      const chord = timeline.chordAt(beat);
      const root = nearest(low(chord), 36, BASS_LO, BASS_HI - 6);
      const fifth = nearest((chord.root + chordTones(chord)[2]) % 12, root + 5, BASS_LO, BASS_HI);
      const note = half === 0 || bar.slots.length === 2 ? root : fifth;
      const accent = half === 2 ? 6 : 0; // beat 2 of the 2/4 samba cycle carries the open surdo
      if (free(beat)) add(beat, note, hitWithin(beat + 0.5, beat + 2) ? 0.9 : 1.6, vel() + accent);
      const pickup = beat + 1.75;
      if (free(pickup) && !hitWithin(pickup, pickup + 0.25)) {
        const nextChord = timeline.chordAt(beat + 2);
        const towards = half === 0 && bar.slots.length === 1 ? fifth : nearest(low(nextChord), 36, BASS_LO, BASS_HI - 6);
        add(pickup, towards, 0.22, vel() - 20, "pickup");
      }
    }
  }

  /** Afro-Cuban Tumbao: syncopated anticipation on the "and" of 2 and beat 4 into the next bar. */
  function afroBar(start: number) {
    const bar = timeline.barAt(start);
    const vel = () => rng.range(85, 93) + strength(start);
    const free = (beat: number) => !silent(beat) && !timeline.hits.some((h) => h.beat === beat);
    const c1 = timeline.chordAt(start);
    if (bar.slots.length >= 2) {
      const r1 = nearest(low(c1), 36, BASS_LO, BASS_HI - 4);
      const c2 = timeline.chordAt(start + 2);
      const r2 = nearest(low(c2), r1, BASS_LO, BASS_HI - 4);
      if (free(start)) add(start, r1, 1.35, vel());
      if (free(start + 1.5) && !hitWithin(start + 1.5, start + 2)) {
        add(start + 1.5, nearest((c1.root + chordTones(c1)[2]) % 12, r1 + 5, BASS_LO, BASS_HI), 0.42, vel() - 12, "pickup");
      }
      if (free(start + 2)) add(start + 2, r2, 1.35, vel() + 4);
      if (free(start + 3.5) && !hitWithin(start + 3.5, start + 4)) {
        const next = timeline.chordAt(start + 4);
        add(start + 3.5, nearest(low(next), 36, BASS_LO, BASS_HI - 4), 0.45, vel() - 10, "pickup");
      }
      return;
    }
    const root = nearest(low(c1), 36, BASS_LO, BASS_HI - 4);
    const fifth = nearest((c1.root + chordTones(c1)[2]) % 12, root + 5, BASS_LO, BASS_HI);
    if (chordStartsAt(start) && free(start)) add(start, root, 1.35, vel() - 4);
    if (free(start + 1.5) && !hitWithin(start + 1.5, start + 2.8)) add(start + 1.5, fifth, 1.35, vel() + 4);
    if (free(start + 3) && !hitWithin(start + 3, start + 4)) {
      const next = timeline.chordAt(start + 4);
      const antRoot = nearest(low(next), root, BASS_LO, BASS_HI - 4);
      add(start + 3, antRoot, chordStartsAt(start + 4) ? 0.95 : 1.45, vel() + 6, "pickup");
    }
  }

  /** Jazz-Funk: locked beat 1, syncopated 16th ghost/octave bounce, and punchy "and" of 3. */
  function funkBar(start: number) {
    const bar = timeline.barAt(start);
    const vel = () => rng.range(86, 95) + strength(start);
    const free = (beat: number) => !silent(beat) && !timeline.hits.some((h) => h.beat === beat);
    const c1 = timeline.chordAt(start);
    const root = nearest(low(c1), 34, BASS_LO, BASS_HI - 8);
    const oct = Math.min(BASS_HI, root + 12);
    const fifth = nearest((c1.root + chordTones(c1)[2]) % 12, root + 5, BASS_LO, BASS_HI);
    const seventh = nearest((c1.root + chordTones(c1)[3]) % 12, root + 10, BASS_LO, BASS_HI);

    if (free(start)) add(start, root, 0.72, vel() + 6);
    if (bar.expression.ornaments > 0.25 && free(start + 0.75) && !hitWithin(start + 0.75, start + 1.25)) {
      add(start + 0.75, oct, 0.2, vel() - 24, "skip");
    }
    if (free(start + 1.5) && !hitWithin(start + 1.5, start + 2)) {
      add(start + 1.5, rng.chance(0.55) ? seventh : fifth, 0.48, vel() - 8);
    }
    if (bar.slots.length >= 2) {
      const c2 = timeline.chordAt(start + 2);
      const r2 = nearest(low(c2), root, BASS_LO, BASS_HI - 6);
      if (free(start + 2)) add(start + 2, r2, 1.2, vel() + 3);
      if (free(start + 3.5) && !hitWithin(start + 3.5, start + 4)) {
        add(start + 3.5, nearest(low(timeline.chordAt(start + 4)), r2, BASS_LO, BASS_HI - 6), 0.4, vel() - 12, "pickup");
      }
      return;
    }
    if (free(start + 2.5) && !hitWithin(start + 2.5, start + 3.5)) add(start + 2.5, fifth, 0.85, vel() + 2);
    if (free(start + 3.75) && !hitWithin(start + 3.75, start + 4)) {
      const next = timeline.chordAt(start + 4);
      const target = nearest(low(next), root, BASS_LO + 2, BASS_HI - 6);
      add(start + 3.75, Math.max(BASS_LO, target + (rng.chance(0.5) ? -2 : 0)), 0.22, vel() - 16, "pickup");
    }
  }

  /** Ballad: spacious half-notes and whole-notes with gentle chromatic pickups. */
  function balladBar(start: number) {
    const bar = timeline.barAt(start);
    const { intensity, ornaments } = bar.expression;
    const vel = () => rng.range(72, 82) + strength(start) * 0.7;
    const free = (beat: number) => !silent(beat) && !timeline.hits.some((h) => h.beat === beat);
    const c1 = timeline.chordAt(start);
    const root = promised?.beat === start ? promised.midi : rootNote(c1);
    if (promised?.beat === start) promised = undefined;

    const twoChords = bar.slots.length >= 2;
    const playBeat3 = twoChords || rng.chance(0.55 + intensity * 0.3);
    const hasPickup = !hitWithin(start + 3, start + 4.5) && rng.chance(0.25 + ornaments * 0.65);

    if (free(start)) {
      const dur = playBeat3 ? (hitWithin(start + 0.5, start + 2) ? 1.4 : 1.9) : hasPickup ? 3.35 : 3.75;
      add(start, root, dur, vel());
    }
    if (playBeat3 && free(start + 2)) {
      const c2 = timeline.chordAt(start + 2);
      const note = twoChords
        ? rootNote(c2)
        : nearest((c1.root + chordTones(c1)[rng.chance(0.7) ? 2 : 1]) % 12, prev + 3, BASS_LO, BASS_HI);
      add(start + 2, note, hasPickup ? 1.35 : 1.85, vel() - 3);
    }
    if (hasPickup && free(start + 3.5)) {
      const target = nearest(low(timeline.chordAt(start + 4)), Math.round((prev * 2 + CENTER) / 3), BASS_LO + 1, BASS_HI - 2);
      const approach = target + (rng.chance(0.5) ? -1 : 1);
      add(start + 3.5, Math.max(BASS_LO, Math.min(BASS_HI, approach)), 0.45, vel() - 12, "pickup");
      promised = { beat: start + 4, midi: target };
    }
  }

  /** Where the root of a chord that starts now should sit. */
  function rootNote(chord: Chord): number {
    const note = nearest(low(chord), Math.round((prev * 2 + CENTER) / 3), BASS_LO, BASS_HI);
    // Repeating the same note on a chord change sounds stuck: take the other octave.
    if (note !== prev) return note;
    const other = nearest(low(chord), note > CENTER ? note - 12 : note + 12, BASS_LO, BASS_HI);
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

  /**
   * Triplet drop: the hand rolls down across the strings in an eighth-note
   * triplet and lands on the root of the next chord, for example towards G:
   * Bb2 – G2 – D2 → G1 (third, octave, fifth, then the low root).
   */
  function tripletDrop(beat: number, velocity: number): boolean {
    const landing = beat + 1;
    if (hitWithin(beat, landing + 1) || silent(beat) || landing >= timeline.bars[timeline.bars.length - 1].start) return false;
    const chord = timeline.chordAt(landing);
    const target = nearest(low(chord), 33, BASS_LO, BASS_LO + 11);
    const [, third, fifth, seventh] = chordTones(chord);
    const notes = (target + 12 + third <= DROP_HI ? [12 + third, 12, fifth] : [12, seventh, fifth]).map((i) => target + i);
    add(beat, notes[0], 0.34, velocity + 4, "drop");
    add(beat + 1 / 3, notes[1], 0.34, velocity - 16, "drop");
    add(beat + 2 / 3, notes[2], 0.33, velocity - 10, "drop");
    promised = { beat: landing, midi: target };
    return true;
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
    const nextBar = start + bar.beats;
    const { split } = bar.meter;
    const chord = timeline.chordAt(start);

    if (!silent(start) && !timeline.hits.some((h) => h.beat === start)) {
      const root = promised?.beat === start ? promised.midi : rootNote(chord);
      add(start, root, hitWithin(start + 0.5, start + split) ? Math.min(1.4, split - 0.1) : split - 0.1, velocity());
    }

    const third = start + split;
    if (silent(third) || timeline.hits.some((h) => h.beat === third)) return;
    const here = timeline.chordAt(third);
    let second: number;
    if (bar.slots.length === 2) {
      second = rootNote(here);
    } else if (phrase?.bassPattern === "third") {
      second = nearest((here.root + chordTones(here)[1]) % 12, prev + 3, BASS_LO, BASS_HI);
    } else {
      // The fifth below a high root, above a low one.
      second = nearest((here.root + chordTones(here)[2]) % 12, prev + (prev > CENTER ? -5 : 7), BASS_LO, BASS_HI);
    }

    const free = !hitWithin(third + 0.5, nextBar + 1);
    const lastBar = !!phrase && bar.index === phrase.startBar + phrase.bars.length - 1;
    // In short bars the second note already is the last beat: no room for a figure after it.
    const room = bar.beats - split >= 2;
    const last = nextBar - 1;
    const drop = room && free && bassFills(last);
    // A pickup belongs to the end of the phrase, now and then to the middle of it.
    const middle = !!phrase && bar.index === phrase.startBar + 1;
    const pickup = room && free && !drop && ((lastBar && phrase?.fill === "none" && rng.chance(0.3 + ornaments)) || (middle && rng.chance(ornaments * 0.6)));

    const rest = bar.beats - split - 0.1;
    add(third, second, drop || pickup ? last - third - 0.05 : free ? rest : Math.min(1.4, rest), velocity());
    if (drop) {
      tripletDrop(last, velocity());
    } else if (pickup) {
      const target = nearest(low(timeline.chordAt(nextBar)), Math.round((prev * 2 + CENTER) / 3), BASS_LO + 1, BASS_HI - 2);
      add(last, approachNote(target), 0.95, velocity() - 8, "pickup");
      promised = { beat: nextBar, midi: target };
    }
  }

  return events;
}
