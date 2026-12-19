// Phrasing of the bass: what a player does with a written line besides playing the notes.
// A pass over the finished bass notes of the styled (non-walking) grooves. It sets how long each
// note rings, which are dead or ghost notes, where the line is pushed or leaned on, and adds the
// small things around notes: a slide into a note after a rest, a drop-off at the end of a phrase.
// The notes of the pattern stay as they are; later choruses get the slides and falls, the first stays faithful.

import type { Rng } from "./rng";
import type { Timeline } from "./timeline";
import type { Articulation, NoteEvent } from "./types";

export type Phrasing = "off" | "light" | "normal" | "rich";
export const PHRASINGS: Phrasing[] = ["off", "light", "normal", "rich"];
export const PHRASING_AMOUNT: Record<Phrasing, number> = { off: 0, light: 0.4, normal: 0.75, rich: 1 };

const STYLED = new Set(["funk", "bossa", "samba", "afro", "halftime", "ballad", "blues"]);
const PERCUSSIVE = new Set(["funk", "samba", "afro"]);

/** What the sampler is asked for each articulation: a cutoff for the dullness, a release for the damping, a cap on the length in beats. */
export function bassArticulation(art: Articulation | undefined): { lpfCutoffHz?: number; ampRelease?: number; maxBeats?: number } {
  switch (art) {
    case "dead":
      return { lpfCutoffHz: 520, ampRelease: 0.02, maxBeats: 0.12 };
    case "ghost":
      return { lpfCutoffHz: 820, ampRelease: 0.04, maxBeats: 0.2 };
    case "stac":
      return { ampRelease: 0.04 };
    case "ten":
      return { ampRelease: 0.16 };
    case "pop":
      return { lpfCutoffHz: 5200, ampRelease: 0.06 };
    case "slap":
      return { lpfCutoffHz: 3600, ampRelease: 0.05, maxBeats: 0.4 };
    default:
      return {};
  }
}

export function phraseBass(events: NoteEvent[], timeline: Timeline, rng: Rng, mode: Phrasing): NoteEvent[] {
  const amount = PHRASING_AMOUNT[mode];
  if (amount === 0) return events;
  const bass = events
    .filter((e) => e.instrument === "bass" && e.beat >= 0 && e.midi !== undefined && e.tag !== "ending")
    .sort((a, b) => a.beat - b.beat);
  const extra: NoteEvent[] = [];
  const free = (from: number, to: number) => !timeline.hits.some((h) => h.beat > from - 1e-9 && h.beat < to + 1e-9);

  bass.forEach((e, i) => {
    const bar = timeline.barAt(e.beat);
    const style = bar.plan.bass;
    if (!STYLED.has(style)) return;
    const prev = bass[i - 1];
    const next = bass[i + 1];
    const gap = next ? next.beat - e.beat : 4;
    const rest = next ? next.beat - (e.beat + e.duration) : 4;
    const frac = e.beat - Math.floor(e.beat);
    const later = bar.chorus > 0 || mode === "rich";

    // Which notes are ghost or dead, and which are set by the pattern, which wins.
    if (e.tag === "skip" && !e.art) e.art = "dead";
    const explicit = e.art !== undefined;

    // The weight of the beat: downbeats lean, the sixteenths in between are light.
    if (e.art !== "dead" && e.art !== "ghost") {
      const weight = Math.abs(frac) < 1e-6 ? 3 : Math.abs(frac - 0.5) < 1e-6 ? -1 : -4;
      e.velocity = Math.max(1, Math.min(127, Math.round(e.velocity + weight * amount)));
    }

    if (!explicit) {
      if (PERCUSSIVE.has(style) && e.duration <= 0.3) {
        e.art = "stac";
        e.duration = Math.max(0.06, e.duration * 0.78);
      } else if (!PERCUSSIVE.has(style) && gap <= e.duration + 0.5 && gap <= 1.5) {
        // Legato: the note lasts until the next one starts.
        e.art = "ten";
        e.duration = gap + 0.02;
      } else if (PERCUSSIVE.has(style) && e.duration > 0.3 && gap - e.duration < 0.06) {
        e.duration = Math.max(0.1, Math.min(e.duration, gap * 0.88));
      }
      // An octave leap up in the funk is popped.
      if (style === "funk" && prev && e.midi! - prev.midi! >= 10 && e.midi! - prev.midi! <= 14 && e.duration <= 0.6) {
        e.art = "pop";
        e.velocity = Math.min(127, e.velocity + Math.round(6 * amount));
      }
    }
    if (e.art === "stac" && explicit) e.duration = Math.max(0.06, e.duration * 0.6);
    // A long note lifts a little before a rest.
    if (e.art !== "ten" && rest >= 0.5 && e.duration > 0.4) e.duration = Math.max(0.3, e.duration - Math.min(0.1, rest * 0.2));
    if (e.art === "dead" || e.art === "ghost") e.jitterMs += 3 * amount;
    else if (Math.abs(frac) < 1e-6 && e.velocity >= 95) e.jitterMs -= 1.5 * amount;

    // A slide into a note: from a semitone below, in the sixteenth before it, if there was room.
    const wantsSlide = e.art === "slide" || (!explicit && later && e.tag === undefined && rng.chance(amount * 0.2));
    const roomBefore = !prev || e.beat - (prev.beat + prev.duration) >= 0.3;
    const leap = !prev || Math.abs(e.midi! - prev.midi!) >= 3;
    const graceAt = e.beat - 0.125;
    if (wantsSlide && roomBefore && leap && (!prev || prev.beat + prev.duration <= graceAt) && free(graceAt, e.beat)) {
      extra.push({
        instrument: "bass",
        beat: graceAt,
        duration: 0.125,
        midi: e.midi! - 1,
        velocity: Math.max(1, e.velocity - 16),
        jitterMs: e.jitterMs,
        bar: e.bar,
        tag: "slide",
        art: "stac",
      });
      e.art = "slide";
    }

    // A drop-off at the end of a phrase: the last note gives way a tone, short and soft.
    if (!explicit && later && rest >= 0.75 && e.duration >= 0.5 && free(e.beat, e.beat + e.duration) && rng.chance(amount * 0.18)) {
      const at = e.beat + e.duration - 0.2;
      e.duration -= 0.2;
      extra.push({
        instrument: "bass",
        beat: at,
        duration: 0.2,
        midi: e.midi! - 2,
        velocity: Math.max(1, Math.round(e.velocity * 0.6)),
        jitterMs: e.jitterMs,
        bar: e.bar,
        tag: "fall",
        art: "ghost",
      });
    }
  });
  events.push(...extra);
  return events;
}

/**
 * The technique of the slap bass: the thumb strikes the low strings (a slap), the finger pulls the high
 * ones until they snap back against the frets (a pop), and the left hand mutes strings that the right
 * hand strikes (dead notes). This pass names the technique of each note and sets what goes with it:
 *
 * - a low note, and every note on a beat, is slapped; short and hard, it does not ring on;
 * - a high note (above G2), or a leap of a fifth or more upward, is popped: louder, shorter, snapping;
 * - what the pattern writes as slap, pop, dead or ghost stays;
 * - after a pop the finger falls back on the string: a dead stroke follows it where there is room;
 * - before a slap on a beat the hand may knock the string once, a dead note in the sixteenth before it.
 * The sound that goes with each technique is made in the player.
 * @param timeline the piece the notes belong to; without it (a preview of one pattern) every note is slapped or popped and nothing else sounds
 * @param amount how much is added beside the notes of the line, 0 to 1
 */
export function slapBass(events: NoteEvent[], timeline: Timeline | undefined, rng: Rng, amount: number): void {
  const bass = events
    .filter((e) => e.instrument === "bass" && e.beat >= 0 && e.midi !== undefined && e.tag !== "ending" && e.tag !== "slide" && e.tag !== "fall")
    .sort((a, b) => a.beat - b.beat);
  const extra: NoteEvent[] = [];
  const free = (from: number, to: number) =>
    !(timeline?.hits ?? []).some((h) => h.beat > from - 1e-9 && h.beat < to + 1e-9) &&
    !bass.some((o) => o.beat > from - 0.2 && o.beat < to + 0.01) &&
    !extra.some((o) => o.beat > from - 0.2 && o.beat < to + 0.01);
  const dead = (beat: number, source: NoteEvent, velocity: number): NoteEvent => ({
    instrument: "bass",
    beat,
    duration: 0.1,
    midi: source.midi,
    velocity,
    jitterMs: source.jitterMs,
    bar: source.bar,
    tag: "skip",
    art: "dead",
  });

  bass.forEach((e, i) => {
    if (timeline && !STYLED.has(timeline.barAt(e.beat).plan.bass)) return;
    // The left-hand mutes the pattern wrote stay as they are.
    if (e.tag === "skip" || e.art === "dead" || e.art === "ghost" || e.art === "slide") return;
    const prev = bass[i - 1];
    const next = bass[i + 1];
    const frac = e.beat - Math.floor(e.beat);
    const onBeat = Math.abs(frac) < 1e-6;
    if (e.art !== "slap" && e.art !== "pop") {
      const high = e.midi! >= 43 || (prev !== undefined && e.midi! - prev.midi! >= 7 && e.beat - prev.beat <= 1);
      e.art = high ? "pop" : "slap";
    }
    if (e.art === "slap") {
      e.duration = Math.min(e.duration, onBeat ? 0.4 : 0.3);
      e.velocity = Math.min(127, e.velocity + (onBeat ? 6 : 2));
    } else {
      e.duration = Math.min(e.duration, 0.3);
      e.velocity = Math.min(127, e.velocity + 8);
    }
    if (amount <= 0) return;
    const room = next ? next.beat - e.beat : 4;
    // The finger falls back on the string after a pop.
    if (e.art === "pop" && room >= 0.5 && free(e.beat + 0.2, e.beat + 0.3) && rng.chance(amount * 0.35)) {
      extra.push(dead(e.beat + 0.25, e, Math.max(1, Math.round(e.velocity * 0.45))));
    }
    // The hand knocks the string before a slap on the beat.
    if (e.art === "slap" && onBeat && free(e.beat - 0.3, e.beat - 0.2) && rng.chance(amount * 0.25)) {
      extra.push(dead(e.beat - 0.25, e, Math.max(1, Math.round(e.velocity * 0.4))));
    }
  });
  events.push(...extra);
}
