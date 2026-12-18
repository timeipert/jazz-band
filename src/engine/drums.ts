// The drummer: ride pattern, hi-hat on 2 and 4, feathered bass drum,
// snare comping, fills at the end of a chorus, and set-ups for the hits.

import { RESPONSE } from "./response";
import { hitLength } from "./timeline";
import type { Timeline } from "./timeline";
import type { Rng } from "./rng";
import type { Phrase } from "./plan";
import { groupStarts } from "./meter";
import type { Meter } from "./meter";
import type { DrumPiece, NoteEvent } from "./types";

/** Bass drum and snare loudness of a hit, by its strength. */
const HIT_DRUMS = { 1: [62, 52], 2: [88, 74], 3: [106, 90] } as const;

/** Ride pattern archetypes for 4/4 swing, varied via a small Markov chain. */
type RideState = "standard" | "sparse" | "driving" | "broken";

const RIDE_PATTERNS: Record<RideState, [number, number][]> = {
  standard: [
    [0, 76],
    [1, 92],
    [1.5, 58],
    [2, 76],
    [3, 92],
    [3.5, 58],
  ],
  sparse: [
    [0, 78],
    [1, 90],
    [2, 76],
    [3, 90],
    [3.5, 56],
  ],
  driving: [
    [0, 76],
    [0.5, 54],
    [1, 92],
    [1.5, 58],
    [2, 76],
    [3, 92],
    [3.5, 58],
  ],
  broken: [
    [0, 78],
    [1, 92],
    [1.5, 58],
    [2.5, 62],
    [3, 88],
    [3.5, 58],
  ],
};

/** Picks the next 4/4 swing ride archetype conditioned on ride drive, intensity, and phrase role. */
function nextRideState(prev: RideState, ride: number, intensity: number, role: Phrase["role"], rng: Rng): RideState {
  const drive = ride * 0.7 + intensity * 0.3 + (role === "build" ? 0.12 : 0);
  const weights: Record<RideState, number> = {
    standard: prev === "standard" ? 5.0 : 6.2,
    sparse: ride < 0.35 ? 3.2 : intensity < 0.38 ? 1.4 : 0.3,
    driving: drive > 0.55 ? (prev === "driving" ? 2.0 : 2.8) : 0.3,
    broken: ride > 0.55 && prev !== "broken" ? 1.8 : 0.2,
  };
  return rng.weighted(["standard", "sparse", "driving", "broken"] as const, (s) => weights[s]);
}

/**
 * `pianoBeats` are the song beats on which the pianist strikes a chord. With a
 * high "kicks" value the drummer answers or doubles some of them.
 */
export function generateDrums(timeline: Timeline, rng: Rng, countInBars: number, pianoBeats: number[], phrases: Phrase[]): NoteEvent[] {
  const events: NoteEvent[] = [];
  let rideState: RideState = "standard";
  const first = timeline.bars[0];
  const add = (beat: number, piece: DrumPiece, velocity: number, duration = 0.5, tag?: string) => {
    const pocket = beat >= 0 ? timeline.barAt(beat).expression.pocket : 0.5;
    events.push({
      instrument: "drums",
      beat,
      duration,
      piece,
      velocity: Math.max(1, Math.min(127, Math.round(velocity))),
      jitterMs: rng.range(-1.8, 1.8) * (0.3 + pocket * 1.4),
      bar: beat < 0 ? Math.floor(beat / first.beats) : timeline.barAt(beat).index,
      tag,
    });
  };

  // Count-in: closed hi-hat on every beat.
  for (let b = -countInBars * first.beats; b < 0; b++) add(b, "hihat", b % 2 === 0 ? 70 : 85, 0.5, "count-in");

  /** Time-keeping stops while a hit rings. */
  const held = (beat: number) =>
    timeline.hits.some((h) => beat > h.beat + 1e-9 && beat < h.beat + hitLength(h) - 1e-9);
  const hitInBar = (start: number, beats: number) =>
    timeline.hits.filter((h) => h.beat >= start - 1e-9 && h.beat < start + beats - 1e-9);

  for (const bar of timeline.bars) {
    const { start, beats, meter } = bar;
    const common = meter.sig === "4/4";
    if (bar.isEnding) {
      if (!timeline.hits.some((h) => h.final)) {
        add(start, "crash", 72, beats, "ending");
        add(start, "kick", 95, 1, "ending");
      }
      continue;
    }

    const feel = bar.plan.drums;
    const halftime = feel === "halftime";
    const bossa = feel === "bossa";
    const samba = feel === "samba";
    const ballad = feel === "ballad";
    const afro = feel === "afro";
    const funk = feel === "funk";
    const straightStyle = bossa || samba || afro || funk;
    const hits = hitInBar(start, beats);
    const keep = (beat: number) => !held(beat) && !hits.some((h) => Math.abs(h.beat - beat) < 1e-9);

    const phrase = phrases.find((ph) => bar.index >= ph.startBar && bar.index < ph.startBar + ph.bars.length)!;
    const { intensity, ride: rideDrive } = bar.expression;
    if (common && !halftime && !straightStyle && !ballad) {
      rideState = nextRideState(rideState, rideDrive, intensity, phrase.role, rng);
    }

    // Ride cymbal: Markov-varied in swing; stretched in half-time; gentle warm pulse in ballad.
    const ride: [number, number][] = !common
      ? otherRide(meter, halftime)
      : ballad
      ? [
          [0, 48],
          [1, 54],
          [2, 48],
          [3, 54],
        ]
      : halftime
      ? [
          [0, 82],
          [2, 92],
          [3.5, 62],
        ]
      : RIDE_PATTERNS[rideState];
    const bellBeat = common && !halftime && !straightStyle && !ballad && rideDrive > 0.65 && intensity > 0.6 && phrase.role === "build" && rng.chance(0.22)
      ? rng.pick([1, 3])
      : -1;
    for (const [pos, vel] of straightStyle ? [] : ride) {
      // Occasional subtle skip-note omission as real players do.
      if (!halftime && !ballad && pos % 1 !== 0 && rng.chance(0.06)) continue;
      if (keep(start + pos)) {
        const piece = pos === bellBeat ? "rideBell" : "ride";
        add(start + pos, piece, vel + rng.range(-5, 5) + (intensity - 0.5) * (ballad ? 10 : 20), 1);
      }
    }

    // Hi-hat with the foot: 2 and 4 in swing/bossa/samba/afro/ballad, 3 in half-time, skipped in funk (closed hi-hat carries the groove).
    const backbeats = common ? (funk ? [] : halftime ? [2] : [1, 3]) : otherBackbeats(meter, halftime);
    for (const pos of backbeats) if (keep(start + pos)) add(start + pos, "hihatFoot", (ballad ? 54 : 72) + rng.range(-5, 5));

    // Bass drum "feathered": very soft on every beat in swing/halftime/ballad.
    const feathered = meter.compound ? groupStarts(meter) : Array.from({ length: beats }, (_, i) => i);
    for (const b of feathered) {
      if (!straightStyle && !(ballad && b % 2 === 1) && keep(start + b)) {
        add(start + b, "kick", (ballad ? 22 : 26) + rng.range(-4, 4), 0.5);
      }
    }

    const { kicks, density } = bar.expression;
    const loud = (intensity - 0.5) * 24;
    const nearHit = (beat: number) => hits.some((h) => Math.abs(h.beat - beat) < 1.01);
    const phraseStart = phrase.bars[0].start;
    const inBar = (positions: number[]) =>
      positions.map((p) => phraseStart + p / 2).filter((b) => b >= start && b < start + beats && keep(b) && !nearHit(b));
    const barInGroup = (bar.index - phrase.startBar) % 2;

    if (bossa) {
      // Closed hi-hat in even eighths, the rim playing a two-bar clave-like figure,
      // the bass drum doubling the rhythm of the bass.
      const level = (intensity - 0.5) * 22;
      for (let e = 0; e < beats * 2; e++) if (keep(start + e / 2)) add(start + e / 2, "hihat", (e % 2 ? 44 : 56) + level + rng.range(-4, 4), 0.3);
      const rim = !common ? [meter.split * 2] : barInGroup === 0 ? [0, 3, 6] : [2, 5];
      for (const e of rim) if (keep(start + e / 2)) add(start + e / 2, "crossStick", 70 + level + rng.range(-5, 5), 0.3);
      const feet = common ? [[0, 62], [1.5, 40], [2, 62], [3.5, 40]] : [[0, 62], [meter.split, 62]];
      for (const [pos, vel] of feet) if (keep(start + pos)) add(start + pos, "kick", vel + level, 0.4);
    } else if (samba) {
      // Fast driving samba: brisk hi-hat shaker (8ths + 16th lift), partido-alto rim, and open surdo on beat 3.
      const level = (intensity - 0.5) * 20;
      for (let e = 0; e < beats * 2; e++) {
        if (keep(start + e / 2)) add(start + e / 2, "hihat", (e % 2 ? 52 : 64) + level + rng.range(-4, 4), 0.25);
        if (rideDrive > 0.35 && keep(start + e / 2 + 0.25)) {
          add(start + e / 2 + 0.25, "hihat", 34 + rideDrive * 16 + level * 0.5, 0.18);
        }
      }
      const rim = !common ? [0, meter.split] : barInGroup === 0 ? [0, 1.5, 3] : [0.75, 2, 3.25];
      for (const pos of rim) if (keep(start + pos)) add(start + pos, "crossStick", 72 + level + rng.range(-4, 4), 0.25);
      const surdo = common ? [[0, 56], [0.75, 36], [2, 84], [2.75, 42]] : [[0, 66], [meter.split, 76]];
      for (const [pos, vel] of surdo) if (keep(start + pos)) add(start + pos, "kick", vel + level, 0.35);
      if (rideDrive > 0.45 && common) {
        for (const g of [0.75, 2.75]) if (keep(start + g) && rng.chance(0.5)) add(start + g, "snareGhost", 30 + rideDrive * 14, 0.2);
      }
    } else if (afro) {
      // Afro-Cuban 3-2 Son-Clave, Mambo bell on rideBell, and Tumbao kick.
      const level = (intensity - 0.5) * 20;
      const clave = !common ? [0, meter.split] : barInGroup === 0 ? [0, 1.5, 3] : [1, 2];
      for (const pos of clave) if (keep(start + pos)) add(start + pos, "crossStick", 76 + level + rng.range(-4, 4), 0.3);
      const bell = common ? [0, 1, 1.5, 2.5, 3, 3.5] : Array.from({ length: beats }, (_, i) => i);
      for (const pos of bell) {
        if (keep(start + pos)) add(start + pos, "rideBell", (pos % 1 === 0 ? 64 : 52) + rideDrive * 14 + level * 0.6, 0.4);
      }
      const tumbao = common ? [[0, 48], [1.5, 68], [3, 74]] : [[0, 64], [meter.split, 68]];
      for (const [pos, vel] of tumbao) if (keep(start + pos)) add(start + pos, "kick", vel + level, 0.4);
    } else if (funk) {
      // Jazz-Funk: crisp 8th hi-hat, solid snare backbeat on 2 & 4, ghost notes, and syncopated kick.
      const level = (intensity - 0.5) * 20;
      for (let e = 0; e < beats * 2; e++) {
        if (keep(start + e / 2)) add(start + e / 2, "hihat", (e % 2 ? 50 : 72) + level + rng.range(-4, 4), 0.25);
      }
      if (rideDrive > 0.5 && common && keep(start + 3.75)) add(start + 3.75, "hihat", 54 + level, 0.2);
      const snares = common ? [1, 3] : [meter.split];
      for (const pos of snares) if (keep(start + pos)) add(start + pos, "snare", 88 + level + rng.range(-4, 4), 0.3);
      for (const g of [0.75, 1.75, 2.75]) {
        if (common && keep(start + g) && rng.chance(0.25 + rideDrive * 0.45)) add(start + g, "snareGhost", 32 + density * 14, 0.2);
      }
      const kicksFunk = common ? [[0, 90], [1.5, 76], [2.5, 82], ...(rideDrive > 0.45 ? [[3.75, 68]] : [])] : [[0, 88], [meter.split - 0.5, 72]];
      for (const [pos, vel] of kicksFunk) if (keep(start + pos)) add(start + pos, "kick", vel + level, 0.35);
    } else if (ballad) {
      // Soft brush-like snare swishes across the bar.
      const swishes = common ? [0, 1, 1.5, 2, 3, 3.5] : Array.from({ length: beats }, (_, i) => i);
      for (const pos of swishes) {
        if (keep(start + pos)) add(start + pos, "snareGhost", (pos % 2 === 1 ? 34 : 26) + intensity * 10 + rng.range(-3, 3), 0.35);
      }
    } else if (halftime) {
      // Cross-stick on 3 carries the half-time feel.
      if (keep(start + meter.split)) add(start + meter.split, "crossStick", 70 + rng.range(-6, 6));
    } else {
      // Snare conversation: the same soft notes recur every two bars of the phrase.
      for (const spot of phrase.ghosts) {
        const pos = spot - barInGroup * beats;
        if (!meter.compound && pos >= 0 && pos < beats && rng.chance(RESPONSE.ghost(density)) && keep(start + pos)) {
          add(start + pos, "snareGhost", 34 + intensity * 22 + rng.range(-4, 4), 0.3);
        }
      }
    }

    // Kicks with the pianist, on the positions the plan marked.
    for (const beat of inBar(phrase.doubles)) {
      if (!pianoBeats.includes(beat) || !rng.chance(RESPONSE.kickDouble(kicks) * (ballad ? 0.35 : 1))) continue;
      add(beat, "kick", (ballad ? 52 : 74) + loud + rng.range(-6, 6), 0.5, "kick");
      if (!halftime && !straightStyle && !ballad && rng.chance(0.55)) add(beat, "snare", 60 + loud + rng.range(-6, 6), 0.3, "kick");
    }
    // Answers in the pianist's gaps, more when the phrase builds up.
    for (const beat of inBar(phrase.answer)) {
      if (!rng.chance(RESPONSE.kickAnswer(kicks) * (phrase.role === "build" ? 0.85 : 0.5) * (halftime || straightStyle || ballad ? 0.35 : 1))) continue;
      add(beat, "kick", (ballad ? 48 : 70) + loud + rng.range(-6, 6), 0.5, "bomb");
      if (!halftime && !straightStyle && !ballad && beat % 1 === 0.5 && rng.chance(0.4)) add(beat, "snare", 55 + loud, 0.3, "bomb");
    }

    // Hits in three strengths: a light accent on snare and bass drum, a hit with
    // a set-up one eighth before, or a big hit that adds the cymbal. In a run of
    // hits there is no room for a set-up.
    for (const hit of hits) {
      const [kick, snare] = HIT_DRUMS[hit.strength];
      if (hit.strength > 1 && !timeline.hits.some((h) => h.beat < hit.beat && h.beat >= hit.beat - 0.5)) {
        add(hit.beat - 0.5, "snare", snare - 22 + rng.range(-4, 4), 0.3, "setup");
      }
      add(hit.beat, "kick", kick, 1, "hit");
      // The closing chord gets a soft cymbal even from a medium hit.
      if (hit.strength === 3 || (hit.final && hit.strength === 2)) add(hit.beat, "crash", hit.strength === 3 ? 74 : 56, hitLength(hit), "hit");
      add(hit.beat, "snare", snare, 0.3, "hit");
    }

    // The fill at the end of a phrase, when the plan gives it to the drummer.
    const lastOfPhrase = bar.index === phrase.startBar + phrase.bars.length - 1;
    const brk = hits.find((h) => h.isBreak);
    if (brk) {
      // The break: the band has stopped, the drummer fills alone for two beats and the new feel is
      // started with a crash and the bass drum on the downbeat.
      const gap = brk.beat + brk.length;
      const back = phrase.straightFill || straightStyle ? [1.5, 1, 0.5] : [1.5, 1, 2 / 3, 1 / 3];
      back.forEach((b, i) => add(gap - b, "snare", 56 + loud + i * 9, 0.3, "fill"));
      add(gap, "crash", 78 + loud, 3, "fill");
      add(gap, "kick", 96 + loud, 0.5, "fill");
    } else if (lastOfPhrase && phrase.fill === "drums" && hits.length === 0) {
      const strong = phrase.role === "build";
      // Positions counted back from the bar line; even eighths have no triplets.
      const back = straightStyle
        ? [1, 0.75, 0.5]
        : ballad || meter.compound || halftime
          ? [1, 0.5]
          : phrase.straightFill
            ? (strong ? [1.5, 1, 0.5] : [1, 0.5])
            : strong
              ? [4 / 3, 1, 2 / 3, 1 / 3]
              : [2 / 3, 1 / 3];
      const notes = back.map((b) => beats - b);
      notes.forEach((offset, i) => add(start + offset, ballad ? "snareGhost" : "snare", (ballad ? 42 : 52) + loud + i * 10, 0.3, "fill"));
      const next = start + beats;
      if (strong && !ballad && !timeline.barAt(next).isEnding) {
        add(next, "crash", 62 + loud, 2, "fill");
        add(next, "kick", 90 + loud, 0.5, "fill");
      }
    }
  }

  // Remove the ride on beats where a crash already sounds.
  const crashes = new Set(events.filter((e) => e.piece === "crash").map((e) => e.beat));
  return events.filter((e) => !((e.piece === "ride" || e.piece === "rideBell") && crashes.has(e.beat)));
}

/** Ride pattern of other metres: every beat, with the skip note after each second beat of a group. */
function otherRide(meter: Meter, halftime: boolean): [number, number][] {
  const starts = groupStarts(meter);
  if (halftime) return starts.map((at, i) => [at, i ? 92 : 82]);
  if (meter.compound) return Array.from({ length: meter.beats * 2 }, (_, e) => [e / 2, starts.includes(e / 2) ? 88 : 58]);
  return meter.groups.flatMap((length, i) =>
    Array.from({ length }, (_, j): [number, number][] =>
      j % 2 ? [[starts[i] + j, 90], [starts[i] + j + 0.5, 60]] : [[starts[i] + j, 78]],
    ).flat(),
  );
}

/** Where the hi-hat closes: the second beat of each group, or the second pulse. */
function otherBackbeats(meter: Meter, halftime: boolean): number[] {
  const starts = groupStarts(meter);
  if (meter.compound) return starts.filter((_, i) => i % 2 === 1);
  if (halftime) return [meter.split];
  return meter.groups.flatMap((length, i) => Array.from({ length }, (_, j) => starts[i] + j).filter((_, j) => j % 2 === 1));
}
