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
import { fretAssignment } from "./guitar";
import { RESPONSE } from "./response";
import { isBusy } from "./types";
import type { Chord, CompInstrument, Feel, NoteEvent } from "./types";
import type { Phrase } from "./plan";
import { defaultRhythm } from "./figures";
import type { RhythmSettings, Stab } from "./figures";
import { releaseChords } from "./release";

/** [beat offset in 2-bar cell (0..7.75), base duration in beats, velocity delta]. */
type FunkHit = readonly [number, number, number];

/** Authentic 2-bar 16th-note funk comping cells (James Brown, Jimmy Nolen, Vulfpeck, Cory Wong). */
const FUNK_CELLS: readonly { name: string; density: number; hits: readonly FunkHit[] }[] = [
  // Leaves Beat 1 open for Bootsy/Kick; crisp chicken-scratch on 2, 2a, 3&, 4e.
  {
    name: "Jimmy Nolen chicken-scratch",
    density: 0.5,
    hits: [
      [1.0, 0.16, 4], [1.75, 0.16, -6], [2.5, 0.36, 5], [3.25, 0.16, -3],
      [5.0, 0.16, 4], [5.5, 0.16, -5], [5.75, 0.16, 2], [7.0, 0.42, 6],
    ],
  },
  // Woody Goss bouncy Wurlitzer pocket.
  {
    name: "Vulf 1612 Wurli pocket",
    density: 0.5,
    hits: [
      [0.0, 0.22, 5], [0.75, 0.16, -6], [1.5, 0.38, 6], [3.25, 0.18, -2],
      [4.75, 0.16, -4], [5.5, 0.38, 6], [6.75, 0.16, -4], [7.25, 0.24, 4],
    ],
  },
  // Tight 16th double-chucks leading into strong offbeats and backbeats.
  {
    name: "Cory Wong 16th double-chuck",
    density: 0.8,
    hits: [
      [0.75, 0.16, -7], [1.0, 0.2, 5], [2.25, 0.16, -6], [2.5, 0.32, 4], [3.75, 0.16, -4],
      [4.5, 0.18, 2], [5.75, 0.16, -6], [6.0, 0.3, 5], [7.25, 0.16, -5], [7.5, 0.3, 5],
    ],
  },
  // Minimalist razor-sharp horn stabs with huge pocket space.
  {
    name: "James Brown horn stabs",
    density: 0.2,
    hits: [[1.0, 0.2, 6], [3.5, 0.55, 8], [5.75, 0.18, 4], [6.5, 0.48, 7]],
  },
  // Clavinet lock interlocking with drum ghosts and Joe Dart root/octaves.
  {
    name: "Vulf Back Pocket clav lock",
    density: 0.62,
    hits: [
      [0.0, 0.18, 4], [1.5, 0.18, 3], [2.75, 0.36, 6], [3.5, 0.16, -3],
      [4.75, 0.18, 2], [5.5, 0.34, 5], [6.5, 0.16, -4], [7.0, 0.16, 2], [7.25, 0.3, 6],
    ],
  },
  // Low-density deep pocket breathing around the snare backbeat.
  {
    name: "The Payback sparse backbeat",
    density: 0.15,
    hits: [[1.5, 0.22, 4], [3.25, 0.18, 2], [5.0, 0.2, 5], [6.75, 0.36, 6]],
  },
  // Syncopated anticipation push across the barline.
  {
    name: "Cold Sweat bridge push",
    density: 0.72,
    hits: [
      [0.75, 0.18, 2], [1.5, 0.34, 6], [2.75, 0.18, -3], [3.5, 0.45, 7],
      [5.0, 0.2, 5], [6.25, 0.16, -4], [6.75, 0.38, 6],
    ],
  },
];

const hasCustomFunkFigures = (rhythm: RhythmSettings) =>
  rhythm.own.some((f) => f.style === "funk") ||
  Object.entries(rhythm.weights).some(([k, w]) => k.startsWith("funk:") && w !== 1);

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
  const guitar = instrument === "guitar" || instrument === "funk-guitar" || instrument === "guitar-four" || instrument === "acoustic-guitar";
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

  /** The chord a stroke belongs to: an 8th (.5) or 16th (.75) anticipation already sounds the next one. */
  const chordFor = (beat: number) => {
    const frac = beat - Math.floor(beat);
    if (Math.abs(frac - 0.5) < 1e-6) return timeline.chordAt(beat + 0.5);
    if (Math.abs(frac - 0.75) < 1e-6) return timeline.chordAt(beat + 0.25);
    return timeline.chordAt(beat);
  };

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
  const playGroup = (strokes: Stroke[], target: (beat: number, index: number) => number, leaps: Set<number>, feel: Feel = "swing") => {
    const isFunk = feel === "funk";
    const isAfro = feel === "afro";
    const isSamba = feel === "samba";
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
        feel,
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
    // Approach chord ("sidestepping"): idiomatic in jazz swing/halftime/ballad,
    // avoided in funk and Latin grooves where clean harmonic anchors matter.
    const isLatinOrFunk = isFunk || feel === "bossa" || isSamba || isAfro;
    const approaches = isLatinOrFunk
      ? []
      : strokes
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
    // the same chord moves the shape a scale step up (or alternating in funk/afro); the next stroke returns.
    const passings = strokes
      .map((_, i) => i)
      .filter((i) => {
        if (i < 1 || i + 1 >= strokes.length || !free(i) || !same(i - 1, i) || !same(i, i + 1)) return false;
        const posInBar = strokes[i].beat - timeline.barAt(strokes[i].beat).start;
        return isFunk || isAfro ? posInBar > 0.25 : posInBar % 2 !== 0;
      });
    let passingCount = 0;
    const maxPassings = isFunk || isAfro ? 2 : 1;
    for (const i of passings) {
      if (played[i].tag) continue;
      const prob = RESPONSE.passing(requests[i].color) * weights.passing * (isFunk ? 1.4 : isAfro ? 1.3 : 1);
      if (!rng.chance(prob)) continue;
      const up = !(isFunk || isAfro) || passingCount % 2 === 0;
      const moved = voiced[i].map((n) => (up ? scaleStep(n, requests[i].chord) : scaleStepDown(n, requests[i].chord)));
      if (moved[0] < 46 || moved[moved.length - 1] > 84) continue;
      if (guitar && !fretAssignment(moved)) continue;
      played[i] = { notes: moved, tag: "approach", moved: "passing" };
      if (++passingCount >= maxPassings) break;
    }

    // On funk guitar, optionally half-step-slide the first chord of tight 16th pairs on the same harmony.
    if (isFunk && guitar) {
      for (let i = 1; i < strokes.length; i++) {
        if (
          Math.abs(strokes[i].beat - strokes[i - 1].beat - 0.25) < 1e-6 &&
          free(i - 1) &&
          !played[i - 1].tag &&
          same(i - 1, i) &&
          rng.chance(0.35 + timeline.barAt(strokes[i].beat).expression.ornaments * 0.35)
        ) {
          const slide = played[i].notes.map((n) => n - 1);
          if (slide[0] >= 46 && (!guitar || fretAssignment(slide))) {
            played[i - 1] = { notes: slide, tag: "approach", moved: "approach" };
          }
        }
      }
    }

    played.forEach(({ notes, moved }, i) =>
      log.push({ ...choices[i], notes, moved, beat: strokes[i].beat, chord: requests[i].chord.symbol }),
    );
    let graceCount = 0;
    played.forEach(({ notes, tag }, i) => {
      const s = strokes[i];
      if ((isFunk || isSamba) && guitar && graceCount < 2 && free(i) && !tag && !s.tag) {
        const bar = timeline.barAt(s.beat);
        const prevEnd = i > 0 ? strokes[i - 1].beat + Math.min(0.45, strokes[i - 1].duration) : -Infinity;
        const ornament = bar.expression.ornaments;
        const pickupBeat = s.beat - 0.25;
        const chance = isFunk ? 0.14 + ornament * 0.35 : ornament > 0.45 ? 0.22 : 0;
        if (
          chance > 0 &&
          s.beat - bar.start >= 0.75 &&
          pickupBeat > prevEnd + 0.12 &&
          !nearHit(pickupBeat) &&
          timeline.chordAt(pickupBeat).symbol === requests[i].chord.symbol &&
          rng.chance(chance)
        ) {
          const slide = notes.map((n) => n - 1);
          if (slide[0] >= 46 && (!guitar || fretAssignment(slide))) {
            emit(pickupBeat, 0.16, Math.max(28, s.velocity - 18), slide, "approach", feel, guitar);
            graceCount++;
          }
        }
      }
      emit(
        s.beat,
        s.duration,
        s.velocity - (tag ? 6 : 0),
        notes,
        tag ?? s.tag,
        feel,
        guitar && s.beat % 1 !== 0 && s.duration <= 0.65,
      );
    });

    // Funk guitar 16th-note "chicken-scratch" motor: fills open 16th gaps with dead-string muted chucks.
    if (guitar && isFunk && strokes.length > 0) {
      const spanStart = timeline.barAt(strokes[0].beat).start;
      const spanEnd = timeline.barAt(strokes[strokes.length - 1].beat).start + timeline.barAt(strokes[strokes.length - 1].beat).beats;
      let b = spanStart;
      while (b < spanEnd - 1e-6) {
        const bar = timeline.barAt(b);
        if (!bar.isEnding && bar.beats === 4) {
          const { density, ornaments, intensity } = bar.expression;
          const prob = 0.25 + density * 0.35 + ornaments * 0.25;
          const nearestStrokeIdx = (beat: number) => {
            let best = 0;
            let bestDist = Infinity;
            for (let k = 0; k < strokes.length; k++) {
              const d = Math.abs(strokes[k].beat - beat);
              if (d < bestDist) {
                bestDist = d;
                best = k;
              }
            }
            return best;
          };
          for (let s = 1; s < bar.beats * 4; s++) {
            const beat = bar.start + s / 4;
            if (nearHit(beat)) continue;
            const busy = strokes.some((st) => beat >= st.beat - 0.16 && beat <= st.beat + Math.max(0.2, st.duration) + 0.08);
            if (busy || !rng.chance(prob)) continue;
            const idx = nearestStrokeIdx(beat);
            const chuckNotes = played[idx].notes.slice(-3);
            const down = s % 2 === 0;
            const vel = (down ? 36 : 26) + intensity * 14 + rng.range(-3, 3);
            emit(beat, 0.14, vel, chuckNotes, "chuck", feel, !down);
          }
        }
        b += bar.beats;
      }
    }

    previous = voiced[voiced.length - 1];
  };

  /** Inner voices softer than the top voice; guitars feather bass strings and articulate the top string. */
  const balance = (i: number, size: number) =>
    guitar ? (i === size - 1 ? 4 : i === 0 ? -4 : -1) : i === size - 1 ? 8 : i === 0 ? -1 : -5;

  const emit = (beat: number, beats: number, velocity: number, notes: number[], tag: string | undefined, feel: Feel, upstroke = false) => {
    const pocket = beat >= 0 ? timeline.barAt(beat).expression.pocket : 0.5;
    const roll =
      feel === "funk"
        ? guitar ? rng.range(3, 6.5) : rng.range(0, 1.2)
        : feel === "ballad"
          ? guitar ? rng.range(16, 26) : rng.range(8, 17)
          : feel === "bossa" || feel === "samba"
            ? guitar ? rng.range(5, 10) : rng.range(1, 3)
            : feel === "afro"
              ? rng.range(0, 1.5)
              : guitar ? rng.range(10, 17) : rng.range(0, notes.length > 4 ? 4 : 2.5);
    const humanScale = feel === "funk" ? 0.45 : feel === "afro" ? 0.55 : 1;
    const humanize = rng.range(-2.6, 2.6) * (0.3 + pocket * 1.4) * humanScale;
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
    const useFunkCells = phrase.feel === "funk" && first.beats === 4 && !hasCustomFunkFigures(rhythm);

    if (four) {
      // "Freddie Green": crisp muted quarter-note chunks on every beat, leaning gently on 2 and 4.
      for (let b = 0; b < total; b++) {
        const beat = start + b;
        if (timeline.hits.some((h) => beat >= h.beat - 0.5 && beat < h.beat + hitLength(h))) continue;
        const { intensity, sustain } = timeline.expressionAt(beat);
        strokes.push({ beat, duration: 0.22 + sustain * 0.14, velocity: 38 + intensity * 26 + ((b % first.beats) % 2 ? 8 : 0) });
      }
    } else if (useFunkCells) {
      // 16th-note James Brown / Vulfpeck / Cory Wong cells per 2-bar pair.
      let lastCell = -1;
      for (let h = 0; h * 2 < bars.length; h++) {
        const pair = bars.slice(h * 2, h * 2 + 2);
        const pairDensity = pair.reduce((s, b) => s + b.expression.density, 0) / pair.length;
        const keepSame = lastCell >= 0 && h % 2 === 1 && Math.abs(FUNK_CELLS[lastCell].density - pairDensity) < 0.28 && rng.chance(0.55);
        const cellIdx = keepSame
          ? lastCell
          : (() => {
              const weights = FUNK_CELLS.map((c, idx) =>
                idx === lastCell ? 0.15 : Math.exp(-((c.density - pairDensity) ** 2) / 0.14),
              );
              return rng.weighted(
                FUNK_CELLS.map((_, idx) => idx),
                (idx) => weights[idx],
              );
            })();
        lastCell = cellIdx;
        const cell = FUNK_CELLS[cellIdx];
        const pairStart = start + h * 8;
        const cellEnd = start + Math.min(total, (h + 1) * 8);
        const fillLimit = phrase.fill !== "none" ? start + total - 2 : Infinity;
        const pairStrokes: Stroke[] = [];

        for (const [offset, baseDur, acc] of cell.hits) {
          const beat = pairStart + offset;
          if (beat >= cellEnd || beat >= fillLimit) continue;
          if (offset === 0 && h === 0 && tiedIn) continue;
          if (nearHit(beat)) continue;
          const { intensity, sustain } = timeline.expressionAt(beat);
          const bar = timeline.barAt(beat);
          const underMelody = melodyAt(beat, 0.4).length > 0;
          const inRest = melody.length > 0 && melodyAt(bar.start, bar.beats).length === 0;
          const dynamics = (underMelody ? -6 : inRest ? 4 : 0) + 4;
          const velocity = 46 + intensity * 46 + acc + dynamics;
          const duration = Math.max(0.16, baseDur * (0.72 + sustain * 0.55) * rhythm.length);
          pairStrokes.push({ beat, duration, velocity });
        }

        // Ensure multi-chord bars always articulate each new chord slot.
        for (const bar of pair) {
          if (bar.slots.length < 2) continue;
          for (const slot of bar.slots) {
            const slotBeat = bar.start + slot.beat;
            if (slotBeat >= fillLimit || nearHit(slotBeat)) continue;
            const covered = pairStrokes.some((s) => s.beat >= slotBeat - 0.3 && s.beat <= slotBeat + 0.55);
            if (covered) continue;
            const { intensity, sustain } = timeline.expressionAt(slotBeat);
            pairStrokes.push({
              beat: slotBeat,
              duration: Math.max(0.16, 0.28 * (0.75 + sustain * 0.5) * rhythm.length),
              velocity: 50 + intensity * 42 + 4,
            });
          }
        }
        strokes.push(...pairStrokes);
      }
      strokes.sort((a, b) => a.beat - b.beat);
      // Trim overlaps inside tight 16th-note runs.
      for (let i = 1; i < strokes.length; i++) {
        const gap = strokes[i].beat - strokes[i - 1].beat;
        if (gap < 0.16) {
          strokes.splice(i, 1);
          i--;
        } else if (strokes[i - 1].duration > gap - 0.04) {
          strokes[i - 1].duration = Math.max(0.16, gap - 0.04);
        }
      }
      nextTiedIn = strokes.some((s) => s.beat >= start + total - 0.51 && s.beat < start + total);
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
        const velocity = 34 + intensity * 56 + (offbeat ? (len >= 2 ? 9 : -3) : 0) + (pos / (total * 2)) * 5 + dynamics;
        // Articulation follows the figure and style: sustain slider cleanly separates crisp stabs from lush pads.
        const straight = phrase.bossa || phrase.feel === "samba" || phrase.feel === "afro";
        const length =
          len === 1
            ? phrase.feel === "funk"
              ? 0.16 + sustain * 0.42
              : (straight ? 0.28 : 0.18) + sustain * 0.62
            : (len / 2) * (phrase.feel === "funk" ? 0.36 + sustain * 0.66 : 0.35 + sustain * 0.7);
        strokes.push({ beat, duration: Math.max(0.16, length * rhythm.length), velocity });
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
    const isFunk = phrase.feel === "funk";
    const styleLift = isFunk ? 4 : phrase.feel === "afro" ? 2 : 0;
    const target = (beat: number, i: number) => {
      const x = strokes.length > 1 ? i / (strokes.length - 1) : 0;
      const arch = phrase.role === "build" ? x * 4 - 1 : Math.sin(x * Math.PI) * 3 - 1;
      const answerLift = isFunk && timeline.barAt(beat).index % 2 === 1 ? 2 : 0;
      return (guitar ? 54 + timeline.expressionAt(beat).register * 14 : 57 + timeline.expressionAt(beat).register * 17) + offset * (1 - x) + arch + styleLift + answerLift;
    };
    // Where the wanted register is far from the hands, the first chord jumps there.
    const leaps = new Set<number>();
    if (!four && previous && strokes.length > 0 && Math.abs(target(strokes[0].beat, 0) - previous[previous.length - 1]) > 4) leaps.add(0);
    playGroup(strokes, target, leaps, phrase.feel);
  }

  const ending = timeline.bars[timeline.bars.length - 1];
  if (!timeline.hits.some((h) => h.final)) {
    const beat = ending.start;
    playGroup([{ beat, duration: ending.beats, velocity: 84, tag: "ending" }], () => (guitar ? 64 : 72), new Set(), ending.plan.bass);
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

/** The previous note of the chord's scale below `note`. */
function scaleStepDown(note: number, chord: Chord): number {
  const scale = chordScale(chord);
  for (let down = 1; down <= 3; down++) if (scale.includes((note - down - chord.root + 120) % 12)) return note - down;
  return note;
}
