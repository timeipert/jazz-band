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

/**
 * `pianoBeats` are the song beats on which the pianist strikes a chord. With a
 * high "kicks" value the drummer answers or doubles some of them.
 */
export function generateDrums(timeline: Timeline, rng: Rng, countInBars: number, pianoBeats: number[], phrases: Phrase[]): NoteEvent[] {
  const events: NoteEvent[] = [];
  const first = timeline.bars[0];
  const add = (beat: number, piece: DrumPiece, velocity: number, duration = 0.5, tag?: string) => {
    events.push({
      instrument: "drums",
      beat,
      duration,
      piece,
      velocity: Math.max(1, Math.min(127, Math.round(velocity))),
      jitterMs: rng.range(-3, 3),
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

    const halftime = bar.plan.drums === "halftime";
    const bossa = bar.plan.drums === "bossa";
    const hits = hitInBar(start, beats);
    const keep = (beat: number) => !held(beat) && !hits.some((h) => Math.abs(h.beat - beat) < 1e-9);

    // Ride cymbal: "ding, ding-a, ding, ding-a" in swing; the same figure stretched over the bar in half-time.
    const ride: [number, number][] = !common
      ? otherRide(meter, halftime)
      : halftime
      ? [
          [0, 82],
          [2, 92],
          [3.5, 62],
        ]
      : [
          [0, 78],
          [1, 92],
          [1.5, 60],
          [2, 78],
          [3, 92],
          [3.5, 60],
        ];
    for (const [pos, vel] of bossa ? [] : ride) {
      // Now and then the drummer leaves out a skip note or adds one, as real players do.
      if (!halftime && pos % 1 !== 0 && rng.chance(0.08)) continue;
      if (keep(start + pos)) add(start + pos, "ride", vel + rng.range(-6, 6) + (bar.expression.intensity - 0.5) * 20, 1);
    }
    if (!halftime && !bossa && rng.chance(0.08) && keep(start + 0.5)) add(start + 0.5, "ride", 55, 0.5);

    // Before a change of feel the coming pattern creeps in.
    const lead = common ? bar.leadIn : undefined;
    if (lead) {
      const extra: [number, DrumPiece, number][] =
        lead.drums === "swing"
          ? [[1, "ride", 70], [1.5, "ride", 52], [3, "ride", 74]]
          : lead.drums === "halftime"
            ? [[2, "crossStick", 62]]
            : [[0.5, "hihat", 40], [1.5, "hihat", 40], [2.5, "hihat", 40], [3.5, "hihat", 40], [1.5, "crossStick", 55]];
      for (const [pos, piece, vel] of extra) if (rng.chance(lead.amount) && keep(start + pos)) add(start + pos, piece, vel + rng.range(-5, 5));
    }

    // Hi-hat with the foot: 2 and 4 in swing, 3 in half-time (the backbeat moves to beat 3).
    const backbeats = common ? (bossa ? [1, 3] : halftime ? [2] : [1, 3]) : otherBackbeats(meter, halftime);
    for (const pos of backbeats) if (keep(start + pos)) add(start + pos, "hihatFoot", 72 + rng.range(-5, 5));

    // Bass drum "feathered": very soft on every beat, felt more than heard.
    const feathered = meter.compound ? groupStarts(meter) : Array.from({ length: beats }, (_, i) => i);
    for (const b of feathered) if (!bossa && keep(start + b)) add(start + b, "kick", 26 + rng.range(-4, 4), 0.5);

    const { kicks, intensity, density } = bar.expression;
    const loud = (intensity - 0.5) * 24;
    const nearHit = (beat: number) => hits.some((h) => Math.abs(h.beat - beat) < 1.01);
    const phrase = phrases.find((ph) => bar.index >= ph.startBar && bar.index < ph.startBar + ph.bars.length)!;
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
      if (!pianoBeats.includes(beat) || !rng.chance(RESPONSE.kickDouble(kicks))) continue;
      add(beat, "kick", 74 + loud + rng.range(-6, 6), 0.5, "kick");
      if (!halftime && !bossa && rng.chance(0.55)) add(beat, "snare", 60 + loud + rng.range(-6, 6), 0.3, "kick");
    }
    // Answers in the pianist's gaps, more when the phrase builds up.
    for (const beat of inBar(phrase.answer)) {
      if (!rng.chance(RESPONSE.kickAnswer(kicks) * (phrase.role === "build" ? 0.85 : 0.5) * (halftime || bossa ? 0.4 : 1))) continue;
      add(beat, "kick", 70 + loud + rng.range(-6, 6), 0.5, "bomb");
      if (!halftime && !bossa && beat % 1 === 0.5 && rng.chance(0.4)) add(beat, "snare", 55 + loud, 0.3, "bomb");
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
    if (lastOfPhrase && phrase.fill === "drums" && hits.length === 0) {
      const strong = phrase.role === "build";
      // Positions counted back from the bar line; even eighths have no triplets.
      const back = bossa ? [1, 0.75, 0.5] : meter.compound ? [1, 0.5] : strong ? [4 / 3, 1, 2 / 3, 1 / 3] : halftime ? [1, 0.5] : [2 / 3, 1 / 3];
      const notes = back.map((b) => beats - b);
      notes.forEach((offset, i) => add(start + offset, "snare", 52 + loud + i * 12, 0.3, "fill"));
      const next = start + beats;
      if (strong && !timeline.barAt(next).isEnding) {
        add(next, "crash", 62 + loud, 2, "fill");
        add(next, "kick", 90 + loud, 0.5, "fill");
      }
    }
  }

  // Remove the ride on beats where a crash already sounds.
  const crashes = new Set(events.filter((e) => e.piece === "crash").map((e) => e.beat));
  return events.filter((e) => !(e.piece === "ride" && crashes.has(e.beat)));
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
