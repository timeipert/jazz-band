// The bass player: a walking line in quarter notes for swing (solved per phrase
// by a 2nd-order HMM/Viterbi model in bassHmm.ts), a two-feel for half-time,
// triplet drops, and the hits of the arrangement.
//
// The approach, root, and interval weights follow:
//   - Shiga & Kitahara (CMMR 2019 / LNCS 2021), "Generating Walking Bass Lines with HMM"
//   - Riley & Dixon (ISMIR 2023), "FiloBass" (arXiv:2311.02023)

import { chordScale, chordTones, nearest } from "./chords";
import { OPEN_STRINGS, solveWalkingPhrase } from "./bassHmm";
import type { WalkBeatSpec } from "./bassHmm";
import { RESPONSE } from "./response";
import { hitLength } from "./timeline";
import type { Timeline } from "./timeline";
import { createRng } from "./rng";
import type { Rng } from "./rng";
import type { Phrase } from "./plan";
import { groupStarts } from "./meter";
import { chooseBassPattern, chooseRoot, cycleLength, resolveDegreeMidi, varyCycle } from "./bassPatterns";
import { defaultOrnamentSettings, fillChance } from "./bassOrnaments";
import type { CycleNote } from "./bassPatterns";
import { PHRASING_AMOUNT, phraseBass, slapBass } from "./bassPhrasing";
import type { Articulation } from "./types";
import type { BassPattern, BassPatternSettings, BassPatternStyle } from "./bassPatterns";
import { isBusy } from "./types";
import type { Chord, NoteEvent } from "./types";

/** The pitch class the bass owes a chord: its root, or the note after the slash. */
const low = (chord: Chord) => chord.bass ?? chord.root;

/** Range of the walking line on an upright bass: E1 to D3. */
export const BASS_LO = 28;
export const BASS_HI = 50;
/** The highest note of a pattern: a riff that climbs an octave above its root needs room above the walking range. */
const PATTERN_HI = 55;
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

export function generateBass(
  timeline: Timeline,
  rng: Rng,
  phrases: Phrase[],
  bassPatterns?: BassPatternSettings,
  /** The bass is played slap style (thumb slaps, finger pops). */
  slap = false,
): NoteEvent[] {
  const events: NoteEvent[] = [];
  let prev = 41; // F2: a central starting point
  /** When a figure was aimed at a note, the next downbeat plays exactly that note. */
  let promised: { beat: number; midi: number } | undefined;

  const add = (beat: number, midi: number, duration: number, velocity: number, tag?: string, jitter?: number, art?: Articulation) => {
    events.push({
      instrument: "bass",
      beat,
      duration,
      midi,
      velocity: Math.round(Math.max(1, Math.min(127, velocity))),
      jitterMs: jitter ?? rng.range(-2.2, 2.2),
      bar: timeline.barAt(Math.max(0, beat)).index,
      tag,
      ...(art ? { art } : {}),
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
  const strength = (beat: number) => (timeline.barAt(beat).expression.intensity - 0.5) * 44;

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

  /** The varied notes of each run through a pattern, so every bar of a run reads the same version. */
  const runs = new Map<string, CycleNote[]>();
  const roots = new Map<string, number>();

  let funkPhraseStart = -1;
  let funkPocket = 0;
  let patternPhraseStart = -1;
  let patternStyle: BassPatternStyle | undefined;
  let activePattern: BassPattern | undefined;

  const isPatternStyle = (s: string): s is BassPatternStyle =>
    s === "funk" || s === "bossa" || s === "samba" || s === "afro" || s === "ballad" || s === "halftime" || s === "blues";

  const pickPatternForBar = (bar: (typeof timeline.bars)[number]): BassPattern | undefined => {
    if (!bassPatterns || bar.meter.sig !== "4/4" || !isPatternStyle(bar.plan.bass)) return undefined;
    const phrase = phraseOf(bar.start);
    const pStart = phrase?.startBar ?? bar.index;
    if (pStart !== patternPhraseStart || bar.plan.bass !== patternStyle) {
      patternPhraseStart = pStart;
      patternStyle = bar.plan.bass;
      activePattern = chooseBassPattern(bassPatterns, bar.plan.bass, rng, phrase?.bars.length);
    }
    return activePattern;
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

    const chosenPattern = !isBusy(bar) && !bar.meter.compound ? pickPatternForBar(bar) : undefined;
    if (chosenPattern) {
      flushWalk();
      patternBar(bar, chosenPattern, patternPhraseStart);
    } else if (isBusy(bar) && (bar.plan.bass !== "swing" || bar.meter.compound)) {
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
    } else if (bar.plan.bass === "halftime" || bar.plan.bass === "bossa" || bar.plan.bass === "samba" || bar.plan.bass === "afro" || bar.plan.bass === "funk" || bar.plan.bass === "ballad" || bar.plan.bass === "blues") {
      flushWalk();
      halftimeBar(start);
    } else {
      const phrase = phraseOf(start);
      const { intensity, bassMotion, bassSpace } = bar.expression;
      const registerBias = (intensity - 0.5) * 6 + (phrase?.role === "build" ? 2.5 : 0);

      // Occasional rhythmic "space" (a held half-note breath leaving beat 2 or beat 4 silent)
      // driven directly by the Style `bassSpace` curve.
      let skipBeat = -1;
      const minGap = bassSpace > 0.6 ? 1 : 2;
      if (
        bar.meter.sig === "4/4" &&
        !isBusy(bar) &&
        bar.index > 0 &&
        bar.index - lastBreathBar >= minGap &&
        !hitWithin(start, start + bar.beats + 0.5)
      ) {
        const breathChance = bassSpace * 0.65;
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

  function patternBar(bar: (typeof timeline.bars)[number], pattern: BassPattern, phraseStart: number) {
    const start = bar.start;
    const phrase = phraseOf(start);
    const { intensity, ornaments } = bar.expression;
    const evolution = bassPatterns?.evolution ?? pattern.evolution ?? "exact-then-vary";
    const varyAmount =
      evolution === "strict"
        ? 0
        : evolution === "exact-then-vary" && bar.chorus === 0
          ? 0
          : Math.min(1, 0.24 + ornaments * 0.58 + intensity * 0.22);

    const tree = bassPatterns?.ornaments ?? defaultOrnamentSettings();
    /** The octave the pattern is played in over a chord, so that its notes do not fold onto each other. */
    const patternRoot = (chord: Chord) => {
      const key = `${pattern.id}|${chord.symbol}`;
      let root = roots.get(key);
      if (root === undefined) {
        root = chooseRoot(chord, pattern.notes, BASS_LO, PATTERN_HI);
        roots.set(key, root);
      }
      return root;
    };
    const perBar = pattern.stepsPerBar;
    const length = cycleLength(pattern);
    const stepSize = 4 / perBar;
    const barInPhrase = Math.max(0, bar.index - phraseStart);
    const barOffset = barInPhrase % pattern.bars;
    const runIndex = Math.floor(barInPhrase / pattern.bars);
    const stepStart = barOffset * perBar;
    const stepEnd = stepStart + perBar;
    const isLastPhraseBar = !!phrase && bar.index === phrase.startBar + phrase.bars.length - 1;
    const doTurnaroundFill =
      varyAmount > 0.2 &&
      !hitWithin(start + 3, start + 4) &&
      (bassFills(start + 3) || (isLastPhraseBar && rng.chance(fillChance(varyAmount, tree))));

    const key = `${pattern.id}|${phraseStart}|${bar.chorus}|${runIndex}`;
    let cycle = runs.get(key);
    if (!cycle) {
      cycle = varyCycle(pattern, runIndex, varyAmount, rng, tree, phrase ? Math.ceil(phrase.bars.length / pattern.bars) : undefined);
      runs.set(key, cycle);
    }
    // A pickup note stands at the end of the cycle, ahead of the next run. At the end of the phrase
    // the next phrase plays its own pickup, so those are left out here.
    const steps = cycle.filter((n) => n.pos >= stepStart && n.pos < stepEnd && !(n.pickup && isLastPhraseBar));
    const cutoffBeat = doTurnaroundFill ? start + 3 : start + 4;

    /** @param target the downbeat a pickup note leads into: its degrees are read against the chord there */
    const put = (n: CycleNote, beat: number, limit: number, target?: number) => {
      if (beat >= limit - 1e-9) return;
      if (silent(beat) || timeline.hits.some((h) => h.beat === beat)) return;
      // A root, fifth or octave on the last step before a chord change anticipates the new chord, as a player pushes it.
      const change = timeline.nextChangeAfter(beat);
      const push = change > beat + 1e-9 && change - beat <= stepSize * 1.01 && ["1", "5", "8"].includes(n.degree) && !n.pickup;
      const chord = timeline.chordAt(target ?? (push ? change : beat));
      const anchor = patternRoot(chord);
      if (n.degree === "x") {
        add(beat, Math.max(BASS_LO, Math.min(BASS_HI, prev)), stepSize * 0.45, 48 + strength(beat) * 0.3, "skip");
        return;
      }
      let midi = resolveDegreeMidi(n.degree, chord, n.octave ?? 0, BASS_LO, PATTERN_HI, anchor);
      if (n.origin && n.shift) {
        // An ornament is a note beside a note of the riff, and it has to suit the chord it falls in.
        const rel = (m: number) => (((m - chord.root) % 12) + 12) % 12;
        const sign = Math.sign(n.shift);
        let shift = n.shift;
        if (n.origin === "approach") {
          // A semitone into a note leads in only if that note is one the chord has.
          if (!chordTones(chord).includes(rel(midi))) return;
        } else if (n.origin === "neighbour" || n.origin === "passing") {
          // A neighbour or passing note belongs to the scale of the chord.
          const scale = chordScale(chord);
          if (!scale.includes(rel(midi + shift))) {
            const other = [shift + sign, shift - sign].find((s) => s !== 0 && scale.includes(rel(midi + s)));
            if (other === undefined) return;
            shift = other;
          }
        }
        midi += shift;
      }
      midi = Math.max(BASS_LO, Math.min(PATTERN_HI, midi));
      // A note does not ring on into the next chord, unless it is the push into it.
      const end = push || change <= beat + 1e-9 ? limit : Math.min(limit, change);
      const rawDur = Math.min(n.len * stepSize, end - beat);
      const crisp = pattern.style === "funk" ? 0.78 : 0.9;
      const dur = hitWithin(beat + stepSize * 0.5, beat + rawDur) ? Math.min(rawDur, 0.38) : Math.max(0.12, rawDur * crisp);
      add(beat, midi, dur, rng.range(84, 92) + (n.accent ? 8 : 0) - (n.origin ? 6 : 0) + strength(beat), undefined, undefined, n.art);
    };

    // The pickup of the first run belongs to the bars before the pattern starts: it replaces what was written there.
    if (barInPhrase === 0 && bar.index > 0 && !bar.isEnding) {
      const lead = cycle.filter((n) => n.pickup);
      if (lead.length) {
        const first = start - (length - Math.min(...lead.map((n) => n.pos))) * stepSize;
        for (let i = events.length - 1; i >= 0; i--) {
          const e = events[i];
          if (e.instrument === "bass" && e.beat >= first - 1e-9 && e.beat < start - 1e-9 && e.tag !== "ending") events.splice(i, 1);
        }
        for (const n of lead) put(n, start - (length - n.pos) * stepSize, start, start);
      }
    }
    for (const n of steps) put(n, start + (n.pos - stepStart) * stepSize, cutoffBeat, n.pickup ? start + bar.beats : undefined);

    if (doTurnaroundFill) {
      const nextChord = timeline.chordAt(start + 4);
      const target = nearest(low(nextChord), 36, BASS_LO, BASS_HI - 6);
      const approach = target - 1 >= BASS_LO ? target - 1 : target + 2;
      const fifth = nearest((timeline.chordAt(start + 3).root + 7) % 12, target + 5, BASS_LO, BASS_HI);
      const step = perBar === 16 ? 0.25 : 0.5;
      if (!silent(start + 3)) add(start + 3, fifth, step * 0.85, 86 + strength(start + 3), "fill");
      if (!silent(start + 3 + step)) add(start + 3 + step, approach, step * 0.85, 82 + strength(start + 3), "fill");
      if (step === 0.25 && !silent(start + 3.5)) {
        add(start + 3.5, target, 0.22, 84 + strength(start + 3), "fill");
        if (!silent(start + 3.75)) add(start + 3.75, approach, 0.2, 80 + strength(start + 3), "fill");
      }
    }
  }

  /** Bossa nova: warm legato root and fifth on 1 and 3 with breathing space and gentle pickups. */
  function bossaBar(start: number) {
    const bar = timeline.barAt(start);
    const { bassSpace } = bar.expression;
    const velocity = () => rng.range(83, 91) + strength(start);
    const free = (beat: number) => !silent(beat) && !timeline.hits.some((h) => h.beat === beat);
    const breatheFirst = bar.slots.length === 1 && bassSpace > 0.45 && rng.chance(0.45);
    for (const half of [0, 2]) {
      const beat = start + half;
      const chord = timeline.chordAt(beat);
      const root = nearest(low(chord), 36, BASS_LO, BASS_HI - 8);
      const fifth = nearest((chord.root + chordTones(chord)[2]) % 12, root + 5, BASS_LO, BASS_HI);
      const note = half === 0 || bar.slots.length === 2 ? root : fifth;
      const skipPickup = half === 0 && breatheFirst;
      if (free(beat)) add(beat, note, hitWithin(beat + 0.5, beat + 2) ? 1 : skipPickup ? 1.88 : 1.55, velocity());
      if (skipPickup) continue;
      const pickup = beat + 1.5;
      if (free(pickup) && !hitWithin(pickup, pickup + 0.5)) {
        const nextChord = timeline.chordAt(beat + 2);
        const towards = half === 0 && bar.slots.length === 1 ? fifth : nearest(low(nextChord), 36, BASS_LO, BASS_HI - 8);
        add(pickup, towards, 0.45, velocity() - 20, "pickup");
      }
    }
  }

  /** Samba: muffled beat-1 surdo de primeira vs deep open beat-3 surdo de segunda with 16th pickups. */
  function sambaBar(start: number) {
    const bar = timeline.barAt(start);
    const vel = () => rng.range(83, 91) + strength(start);
    const free = (beat: number) => !silent(beat) && !timeline.hits.some((h) => h.beat === beat);
    for (const half of [0, 2]) {
      const beat = start + half;
      const chord = timeline.chordAt(beat);
      const root = nearest(low(chord), 36, BASS_LO, BASS_HI - 6);
      const fifth = nearest((chord.root + chordTones(chord)[2]) % 12, root + 5, BASS_LO, BASS_HI);
      const note = half === 0 || bar.slots.length === 2 ? root : fifth;
      const accent = half === 2 ? 7 : -5;
      const dur = hitWithin(beat + 0.5, beat + 2) ? 0.75 : half === 2 ? 1.6 : 0.85;
      if (free(beat)) add(beat, note, dur, vel() + accent);
      const pickup = beat + 1.75;
      if (free(pickup) && !hitWithin(pickup, pickup + 0.25)) {
        const nextChord = timeline.chordAt(beat + 2);
        const towards = half === 0 && bar.slots.length === 1 ? fifth : nearest(low(nextChord), 36, BASS_LO, BASS_HI - 6);
        add(pickup, towards, 0.22, vel() - 18, "pickup");
      }
    }
  }

  /** Afro-Cuban Tumbao: ties across beat 1 after phrase/chorus starts, pushing on "and" of 2 and beat 4. */
  function afroBar(start: number) {
    const bar = timeline.barAt(start);
    const vel = () => rng.range(85, 93) + strength(start);
    const free = (beat: number) => !silent(beat) && !timeline.hits.some((h) => h.beat === beat);
    const c1 = timeline.chordAt(start);
    const barStartChorus = bar.formBar === 1;
    const hitBefore = hitWithin(start - 1.5, start);
    if (bar.slots.length >= 2) {
      const r1 = nearest(low(c1), 36, BASS_LO, BASS_HI - 4);
      const c2 = timeline.chordAt(start + 2);
      const r2 = nearest(low(c2), r1, BASS_LO, BASS_HI - 4);
      if ((barStartChorus || hitBefore || promised?.beat !== start) && free(start)) add(start, r1, 1.35, vel());
      if (promised?.beat === start) promised = undefined;
      if (free(start + 1.5) && !hitWithin(start + 1.5, start + 2)) {
        add(start + 1.5, nearest((c1.root + chordTones(c1)[2]) % 12, r1 + 5, BASS_LO, BASS_HI), 0.42, vel() - 12, "pickup");
      }
      if (free(start + 2)) add(start + 2, r2, 1.35, vel() + 4);
      if (free(start + 3.5) && !hitWithin(start + 3.5, start + 4)) {
        const next = timeline.chordAt(start + 4);
        const antRoot = nearest(low(next), 36, BASS_LO, BASS_HI - 4);
        add(start + 3.5, antRoot, 0.45, vel() - 10, "pickup");
        promised = { beat: start + 4, midi: antRoot };
      }
      return;
    }
    const root = nearest(low(c1), 36, BASS_LO, BASS_HI - 4);
    const fifth = nearest((c1.root + chordTones(c1)[2]) % 12, root + 5, BASS_LO, BASS_HI);
    const needOne = barStartChorus || hitBefore || promised?.beat !== start;
    if (needOne && free(start)) add(start, root, 1.35, vel() - 3);
    if (promised?.beat === start) promised = undefined;
    if (free(start + 1.5) && !hitWithin(start + 1.5, start + 2.8)) add(start + 1.5, fifth, 1.35, vel() + 4);
    if (free(start + 3) && !hitWithin(start + 3, start + 4)) {
      const next = timeline.chordAt(start + 4);
      const antRoot = nearest(low(next), root, BASS_LO, BASS_HI - 4);
      add(start + 3, antRoot, 1.45, vel() + 6, "pickup");
      promised = { beat: start + 4, midi: antRoot };
    }
  }

  /**
   * James Brown / Bootsy & Vulfpeck / Joe Dart Funk Box:
   * - Stays anchored in the root/octave/low-b7 box (no boogie 1-3-5-6-b7 walking).
   * - Leaves Beat 2 open for the snare backbeat, using tight staccato 16ths and Bar-2 pentatonic fills.
   */
  function funkBar(start: number) {
    const bar = timeline.barAt(start);
    const { intensity, ornaments, bassMotion } = bar.expression;
    const phrase = phraseOf(start);
    if (phrase && phrase.startBar !== funkPhraseStart) {
      funkPhraseStart = phrase.startBar;
      funkPocket =
        bassMotion > 0.62 || intensity > 0.68
          ? rng.pick([1, 2])
          : intensity < 0.38
            ? 0
            : rng.weighted([0, 1, 2, 3], (p) => (p === 2 ? (bassMotion > 0.45 ? 1.1 : 0.45) : 1.4));
    }
    const barInPair = bar.index % 2;
    const vel = () => rng.range(85, 95) + strength(start);
    const free = (beat: number) => !silent(beat) && !timeline.hits.some((h) => h.beat === beat);
    const place = (offset: number, midi: number, dur: number, velocity: number, tag?: string) => {
      const beat = start + offset;
      if (!free(beat)) return;
      add(beat, Math.max(BASS_LO, Math.min(BASS_HI, midi)), dur, velocity, tag);
    };
    const can = (offset: number, span = 0.45) => !hitWithin(start + offset, start + offset + span);

    const c1 = timeline.chordAt(start);
    const root = promised?.beat === start ? promised.midi : nearest(low(c1), 35, 30, 41);
    if (promised?.beat === start) promised = undefined;

    const tones = chordTones(c1);
    const oct = Math.min(BASS_HI, root + 12);
    const fifth = nearest((c1.root + tones[2]) % 12, root + 7, BASS_LO, BASS_HI);
    const highSeventh = nearest((c1.root + tones[3]) % 12, root + 10, BASS_LO, BASS_HI);
    const isMajor = c1.quality === "maj7" || c1.quality === "maj6";
    // Signature funk low b7 two frets below the root (e.g. Eb under F).
    const lowSeventh = isMajor ? Math.max(BASS_LO, root - 5) : root - 2 >= BASS_LO ? root - 2 : highSeventh;
    const minorThird = Math.min(BASS_HI, root + 3);
    const majorThird = nearest((c1.root + tones[1]) % 12, root + 3.5, BASS_LO, BASS_HI);
    const fourth = Math.min(BASS_HI, root + 5);

    const next = timeline.chordAt(start + 4);
    const nextRoot = nearest(low(next), 35, 30, 41);
    const approach =
      nextRoot === root
        ? lowSeventh
        : Math.max(BASS_LO, Math.min(BASS_HI, nextRoot + (nextRoot > root ? -1 : 1)));

    if (bar.slots.length >= 2) {
      const c2 = timeline.chordAt(start + 2);
      const t2 = chordTones(c2);
      const r2 = nearest(low(c2), 35, 30, 41);
      const oct2 = Math.min(BASS_HI, r2 + 12);
      const isMaj2 = c2.quality === "maj7" || c2.quality === "maj6";
      const low7_2 = isMaj2 ? Math.max(BASS_LO, r2 - 5) : r2 - 2 >= BASS_LO ? r2 - 2 : nearest((c2.root + t2[3]) % 12, r2 + 10, BASS_LO, BASS_HI);
      place(0, root, 0.52, vel() + 8);
      if (ornaments > 0.3 && can(0.75, 0.35)) place(0.75, oct, 0.17, vel() - 22, "skip");
      const anticipate2 = ornaments > 0.52 && can(1.75, 0.5) && rng.chance(0.5);
      if (!anticipate2 && can(1.5, 0.45)) place(1.5, lowSeventh, 0.2, vel() - 8);
      if (anticipate2) place(1.75, r2, 0.52, vel() + 5);
      else place(2, r2, 0.36, vel() + 5);
      if (can(2.5, 0.5)) place(2.5, rng.chance(0.6) ? oct2 : r2, 0.24, vel() + 2);
      if (can(3.5, 0.5)) {
        place(3.5, low7_2, 0.19, vel() - 8);
        place(3.75, approach, 0.19, vel() - 12, "pickup");
        promised = { beat: start + 4, midi: nextRoot };
      }
      return;
    }

    if (funkPocket === 1) {
      // Archetype 1: Vulfpeck / Joe Dart "1612 / Back Pocket" bouncy staccato + Bar-2 pentatonic fill.
      place(0, root, 0.3, vel() + 7);
      if (can(0.75, 0.35)) place(0.75, root, 0.16, vel() - 22, "skip");
      if (can(1.5, 0.24)) place(1.5, lowSeventh, 0.2, vel() - 5);
      if (can(1.75, 0.5)) place(1.75, root, 0.3, vel() + 3);
      if (barInPair === 0) {
        if (can(2.5, 0.5)) place(2.5, oct, 0.24, vel() + 5);
        if (can(3.5, 0.5)) {
          place(3.5, lowSeventh, 0.19, vel() - 6);
          place(3.75, approach, 0.2, vel() - 10, "pickup");
          promised = { beat: start + 4, midi: nextRoot };
        }
      } else {
        if (can(2.5, 1.5)) {
          place(2.5, oct, 0.2, vel() + 5);
          place(2.75, highSeventh, 0.2, vel() - 2);
          place(3.0, fifth, 0.2, vel() + 2);
          place(3.25, fourth, 0.2, vel() - 3);
          place(3.5, minorThird, 0.2, vel() - 2);
          place(3.75, nextRoot === root ? majorThird : approach, 0.2, vel() - 4, "pickup");
          promised = { beat: start + 4, midi: nextRoot };
        }
      }
      return;
    }

    if (funkPocket === 2) {
      // Archetype 2: Joe Dart / Rocco "Dean Town" driving staccato 16th pedal (Beat 2 open for snare).
      const pulse = [
        [0, root, 0.19, 8],
        [0.25, root, 0.19, -10],
        [0.5, root, 0.19, -4],
        [0.75, oct, 0.19, 2],
        [1.25, root, 0.19, -8],
        [1.5, lowSeventh, 0.19, 1],
        [1.75, root, 0.19, 3],
        [2.25, root, 0.19, -8],
        [2.5, oct, 0.19, 5],
        [2.75, root, 0.19, -6],
      ] as const;
      for (const [off, midi, dur, dVel] of pulse) {
        if (can(off, 0.22)) place(off, midi, dur, vel() + dVel, off === 0.25 || off === 1.25 || off === 2.25 ? "skip" : undefined);
      }
      if (can(3.0, 1.0)) {
        if (barInPair === 0) {
          place(3.0, root, 0.19, vel() + 2);
          place(3.25, lowSeventh, 0.19, vel() - 4);
          place(3.5, root, 0.19, vel() + 1);
          place(3.75, approach, 0.19, vel() - 6, "pickup");
        } else {
          place(3.0, fourth, 0.19, vel() + 2);
          place(3.25, Math.min(BASS_HI, fourth + 1), 0.19, vel() + 1);
          place(3.5, fifth, 0.19, vel() + 4);
          place(3.75, approach, 0.19, vel() - 4, "pickup");
        }
        promised = { beat: start + 4, midi: nextRoot };
      }
      return;
    }

    if (funkPocket === 3) {
      // Archetype 3: Meters / Cissy Strut syncopated pocket riff.
      place(0, root, 0.42, vel() + 7);
      if (can(0.75, 0.35)) place(0.75, oct, 0.2, vel() - 6);
      if (can(1.5, 0.45)) place(1.5, highSeventh, 0.22, vel() - 2);
      if (can(2.25, 0.24)) place(2.25, minorThird, 0.2, vel() - 4);
      if (can(2.5, 0.5)) place(2.5, barInPair ? fifth : majorThird, 0.36, vel() + 3);
      if (barInPair === 0) {
        if (can(3.5, 0.45)) place(3.5, lowSeventh, 0.22, vel() - 6, "pickup");
      } else if (can(3.5, 0.5)) {
        place(3.5, lowSeventh, 0.19, vel() - 5);
        place(3.75, approach, 0.2, vel() - 8, "pickup");
        promised = { beat: start + 4, midi: nextRoot };
      }
      return;
    }

    // Archetype 0: James Brown / Bootsy "On The One" (Sex Machine / Cold Sweat) — fat 1, empty Beat 2.
    place(0, root, 0.72, vel() + 9);
    if (can(1.75, 0.45)) place(1.75, lowSeventh, 0.18, vel() - 6, ornaments > 0.4 ? "skip" : undefined);
    if (barInPair === 0) {
      if (can(2.5, 0.5)) place(2.5, rng.chance(0.55) ? root : oct, 0.34, vel() + 3);
      if (can(3.25, 0.35)) place(3.25, lowSeventh, 0.18, vel() - 7);
      if (can(3.75, 0.25)) {
        place(3.75, approach, 0.2, vel() - 9, "pickup");
        promised = { beat: start + 4, midi: nextRoot };
      }
    } else {
      if (can(2.5, 0.24)) place(2.5, minorThird === majorThird ? oct : minorThird, 0.21, vel() + 2);
      if (can(2.75, 0.4)) place(2.75, minorThird === majorThird ? highSeventh : majorThird, 0.2, vel() + 3);
      if (can(3.25, 0.75)) {
        place(3.25, highSeventh, 0.19, vel() + 1);
        place(3.5, fifth, 0.19, vel() - 2);
        place(3.75, lowSeventh, 0.2, vel() - 5, "pickup");
        promised = { beat: start + 4, midi: nextRoot };
      }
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
      const lyricalWalk = hasPickup && ornaments > 0.4 && rng.chance(0.45) && !hitWithin(start + 2.8, start + 4);
      add(start + 2, note, lyricalWalk ? 0.95 : hasPickup ? 1.35 : 1.85, vel() - 3);
      if (lyricalWalk && free(start + 3)) {
        const target = nearest(low(timeline.chordAt(start + 4)), Math.round((prev * 2 + CENTER) / 3), BASS_LO + 1, BASS_HI - 2);
        const step = target + (target >= note ? -2 : 2);
        add(start + 3, Math.max(BASS_LO, Math.min(BASS_HI, step)), 0.48, vel() - 10, "pickup");
      }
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

  // The phrasing is part of the pattern settings; without them the notes stay as written.
  const phrased = phraseBass(events, timeline, rng, bassPatterns?.phrasing ?? "off");
  if (slap) slapBass(phrased, timeline, rng, PHRASING_AMOUNT[bassPatterns?.phrasing ?? "normal"]);
  return phrased;
}

/**
 * The notes of a pattern over a series of chords, as the player plays them, for listening to a pattern on its own:
 * with the articulations the pattern writes and, for a slap bass, the technique of the slap pass.
 * The pattern is played once per bar of the chords it is given (a one-bar pattern over four chords is played four times,
 * a two-bar pattern over four chords twice); over a single chord a one-bar pattern is played twice.
 * @param pattern the pattern to play
 * @param chords one chord per bar; the last chord goes on if a bar has none
 * @param slap whether the bass is played slap style
 * @returns the events, beats counted from the start of the first bar (the pickup is moved to start at 0)
 */
export function previewBass(pattern: BassPattern, chords: Chord[], slap: boolean): NoteEvent[] {
  const stepBeats = 4 / pattern.stepsPerBar;
  const lead = (pattern.pickup ?? 0) * stepBeats;
  const barBeats = 4;
  const reps = chords.length > 1 ? Math.ceil(Math.min(chords.length, 4) / pattern.bars) : pattern.bars === 1 ? 2 : 1;
  const events: NoteEvent[] = [];
  for (let rep = 0; rep < reps; rep++) {
    const chordOf = (bar: number) => chords[Math.min(rep * pattern.bars + Math.max(0, bar), chords.length - 1)];
    let last = BASS_LO;
    for (const n of [...pattern.notes].sort((a, b) => a.step - b.step)) {
      // A pickup note belongs to the bar it leads into.
      const chord = chordOf(Math.floor(n.step / pattern.stepsPerBar));
      const root = chooseRoot(chord, pattern.notes, BASS_LO, PATTERN_HI);
      const dead = n.degree === "x";
      const midi = dead ? last : Math.max(BASS_LO, Math.min(PATTERN_HI, resolveDegreeMidi(n.degree, chord, n.octave ?? 0, BASS_LO, PATTERN_HI, root) + (n.shift ?? 0)));
      if (!dead) last = midi;
      events.push({
        instrument: "bass",
        beat: n.step * stepBeats + lead + rep * pattern.bars * barBeats,
        duration: Math.max(0.1, n.len * stepBeats * 0.92),
        midi,
        velocity: dead ? 48 : n.accent ? 104 : 88,
        jitterMs: 0,
        bar: rep * pattern.bars,
        ...(dead ? { tag: "skip", art: "dead" as const } : n.art ? { art: n.art } : {}),
      });
    }
  }
  if (slap) slapBass(events, undefined, createRng(7), 0.6);
  return events;
}
