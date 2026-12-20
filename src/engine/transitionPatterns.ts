// Voice-led pattern generator across chord transitions ("Akkordübergänge").
// Instead of restarting scales or patterns from the root on every barline,
// each pattern connects smoothly across chord boundaries by step (1–2 semitones)
// into guide tones (3rd & 7th), chord tones, or idiomatic upper-structure triads.

import { chordTones, parseChord } from "./chords";
import type { SoloNote, SoloPhrase } from "./transcriptions";
import type { Chord } from "./types";

const NOTE_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"] as const;
const pcName = (pc: number) => NOTE_NAMES[((pc % 12) + 12) % 12];

export type TransitionPatternKind =
  | "guide-tones"
  | "scale-pivot"
  | "thirds"
  | "fourths"
  | "triad-pairs"
  | "digital-1235"
  | "enclosures"
  | "motif-chain";

export const TRANSITION_PATTERNS: readonly { id: TransitionPatternKind; label: string; desc: string }[] = [
  { id: "guide-tones", label: "Guide-Tones (3↔7)", desc: "Smooth half/whole-step 3rd & 7th voice-leading across every change" },
  { id: "enclosures", label: "Enclosures → Target", desc: "Chromatic ±1 approach at the barline landing on incoming 3rd/7th" },
  { id: "thirds", label: "Voice-Led 3rds", desc: "Diatonic 3rds chain pivoting smoothly by step into each new chord" },
  { id: "fourths", label: "Quartal 4ths", desc: "Modern fusion 4th stacks voice-leading across chord boundaries" },
  { id: "triad-pairs", label: "Triad Pairs", desc: "Upper-structure triad pairs connecting by step across changes" },
  { id: "digital-1235", label: "1–2–3–5 Pivot", desc: "Alternating ascending/descending 4-note cells meeting at the barline" },
  { id: "scale-pivot", label: "Continuous Scale", desc: "Unbroken scale flow pivoting into the nearest tone of the next chord" },
  { id: "motif-chain", label: "Motif + Space", desc: "Sparse rhythmic motif adapted via voice-leading with real rests" },
];

export interface ChordSlot {
  bar: number;
  startBeat: number;
  beats: number;
  symbol: string;
  chord: Chord;
  /** 7-note ascending intervals (0..11) from chord.root. */
  scaleIntervals: number[];
  /** Absolute pitch classes (0..11) of the 7-note scale, ordered from chord.root. */
  scalePcs: number[];
  /** Absolute pitch classes [root, 3rd, 5th, 7th]. */
  chordPcs: [number, number, number, number];
  /** Two 3-note triads (as pitch-class triples) forming an idiomatic triad pair. */
  triadPair: [[number, number, number], [number, number, number]];
}

/** Splits a bar chord string like "Dm7 G7alt" or "Dm7 / G7alt" while preserving slash chords like "C/E". */
export function splitBarChords(barChords: string | readonly string[]): string[] {
  if (Array.isArray(barChords)) {
    return barChords.flatMap((c) => splitBarChords(c));
  }
  const str = (barChords as string).trim();
  if (!str || str === "–" || str === "NC") return [];
  // Split on " / " (spaces around slash) or whitespace, keeping "C/E" intact.
  return str
    .split(/\s+\/\s+|\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== "–" && s !== "NC");
}

/** Determines the idiomatic 7-note scale intervals and triad-pair degrees for any jazz/fusion chord. */
export function chordHarmonyProfile(chord: Chord): {
  intervals: number[];
  triadDegrees: [number, number];
} {
  const sym = chord.symbol;
  if (chord.quality === "dom7" || chord.quality === "aug7") {
    if (/alt|7b9#5|7#9b5|7b9b13|7#9#5/.test(sym) || chord.quality === "aug7") {
      // Altered (Super Locrian): b2, #2, 3, b5, b6, b7
      return { intervals: [0, 1, 3, 4, 6, 8, 10], triadDegrees: [1, 2] };
    }
    if (/#11|b5/.test(sym)) {
      // Lydian Dominant: 2, 3, #4, 5, 6, b7 (I + II major triads)
      return { intervals: [0, 2, 4, 6, 7, 9, 10], triadDegrees: [0, 1] };
    }
    if (/b13/.test(sym) && !/b9|#9/.test(sym)) {
      // Mixolydian b6
      return { intervals: [0, 2, 4, 5, 7, 8, 10], triadDegrees: [0, 3] };
    }
    if (/b9/.test(sym)) {
      // Half-whole / Mixolydian b9 b13 flavor (7-note subset: Phrygian dominant / HM5)
      return { intervals: [0, 1, 4, 5, 7, 8, 10], triadDegrees: [0, 1] };
    }
    // Mixolydian
    return { intervals: [0, 2, 4, 5, 7, 9, 10], triadDegrees: [0, 6] };
  }
  if (chord.quality === "sus7") {
    if (/b9/.test(sym)) {
      // Dorian b2
      return { intervals: [0, 1, 3, 5, 7, 9, 10], triadDegrees: [2, 3] };
    }
    return { intervals: [0, 2, 4, 5, 7, 9, 10], triadDegrees: [3, 6] };
  }
  if (chord.quality === "min7b5") {
    // Locrian natural 2 (Melodic Minor mode VI)
    return { intervals: [0, 2, 3, 5, 6, 8, 10], triadDegrees: [2, 3] };
  }
  if (chord.quality === "minMaj7" || chord.quality === "min6") {
    // Melodic Minor
    return { intervals: [0, 2, 3, 5, 7, 9, 11], triadDegrees: [3, 4] };
  }
  if (chord.quality === "min7") {
    // Dorian (F + G style IV + V or bIII + IV triad pairs)
    return { intervals: [0, 2, 3, 5, 7, 9, 10], triadDegrees: [2, 3] };
  }
  if (chord.quality === "maj7" || chord.quality === "maj6") {
    if (/#5/.test(sym)) {
      // Lydian Augmented
      return { intervals: [0, 2, 4, 6, 8, 9, 11], triadDegrees: [0, 1] };
    }
    if (/#11/.test(sym)) {
      // Lydian (I + II major triads)
      return { intervals: [0, 2, 4, 6, 7, 9, 11], triadDegrees: [0, 1] };
    }
    // Ionian / Major
    return { intervals: [0, 2, 4, 5, 7, 9, 11], triadDegrees: [0, 1] };
  }
  // dim7
  return { intervals: [0, 2, 3, 5, 6, 8, 9], triadDegrees: [0, 1] };
}

/** Parses a multi-bar chord form into timed harmonic slots (1 or 2 chords per 4/4 bar). */
export function buildChordSlots(form: readonly (readonly string[] | string)[], startBar = 1): ChordSlot[] {
  const slots: ChordSlot[] = [];
  let fallbackSymbol = "Cm7";
  for (const rawBar of form) {
    const syms = splitBarChords(rawBar);
    if (syms.length > 0) {
      fallbackSymbol = syms[0];
      break;
    }
  }

  form.forEach((rawBar, barIdx) => {
    const bar = startBar + barIdx;
    const rawSyms = splitBarChords(rawBar);
    const syms = rawSyms.length > 0 ? rawSyms.slice(0, 2) : [fallbackSymbol];
    const beatsEach = syms.length === 2 ? 2 : 4;

    syms.forEach((sym, sIdx) => {
      let chord: Chord;
      try {
        chord = parseChord(sym);
      } catch {
        chord = parseChord("Cm7");
      }
      fallbackSymbol = chord.symbol;
      const { intervals, triadDegrees } = chordHarmonyProfile(chord);
      const scalePcs = intervals.map((i) => (chord.root + i) % 12);
      const tones = chordTones(chord);
      const chordPcs: [number, number, number, number] = [
        chord.root,
        (chord.root + (tones[1] ?? 4)) % 12,
        (chord.root + (tones[2] ?? 7)) % 12,
        (chord.root + (tones[3] ?? 10)) % 12,
      ];
      const triadOf = (deg: number): [number, number, number] => [
        scalePcs[deg % 7],
        scalePcs[(deg + 2) % 7],
        scalePcs[(deg + 4) % 7],
      ];
      slots.push({
        bar,
        startBeat: sIdx * beatsEach,
        beats: beatsEach,
        symbol: chord.symbol,
        chord,
        scaleIntervals: intervals,
        scalePcs,
        chordPcs,
        triadPair: [triadOf(triadDegrees[0]), triadOf(triadDegrees[1])],
      });
    });
  });

  return slots;
}

const LO_MIDI = 45; // A2
const HI_MIDI = 71; // B4

/** Builds an ascending list of playable MIDI pitches in [lo, hi] belonging to `pcs`. */
function ladderOf(pcs: readonly number[], lo = LO_MIDI, hi = HI_MIDI): number[] {
  const set = new Set(pcs.map((p) => ((p % 12) + 12) % 12));
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) {
    if (set.has(m % 12)) out.push(m);
  }
  return out;
}

/** Finds the index in `ladder` closest in pitch to `target`, optionally preferring non-identical pitch for motion. */
function closestIdx(ladder: readonly number[], target: number, avoidSame = false): number {
  let best = 0;
  let bestScore = Infinity;
  for (let i = 0; i < ladder.length; i++) {
    const dist = Math.abs(ladder[i] - target);
    const samePenalty = avoidSame && dist === 0 ? 2.5 : 0;
    const centerPenalty = Math.abs(ladder[i] - 57) * 0.04;
    const score = dist + samePenalty + centerPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/** Picks the nearest MIDI pitch in [lo, hi] from `candidatePcs` to `prevMidi`, preferring 1–2 semitone voice-leading. */
function nearestVoiceLed(prevMidi: number, candidatePcs: readonly number[], preferStep = true): number {
  const ladder = ladderOf(candidatePcs);
  if (ladder.length === 0) return prevMidi;
  let best = ladder[0];
  let bestCost = Infinity;
  for (const m of ladder) {
    const dist = Math.abs(m - prevMidi);
    // Reward 1-2 semitone voice-leading steps across chord transitions!
    const stepBonus = preferStep && (dist === 1 || dist === 2) ? -1.8 : preferStep && dist === 0 ? 0.6 : 0;
    const edgeCost = m < 48 || m > 68 ? 1.5 : 0;
    const cost = dist + stepBonus + edgeCost;
    if (cost < bestCost) {
      bestCost = cost;
      best = m;
    }
  }
  return best;
}

export interface TransitionExerciseOptions {
  id?: string;
  title?: string;
  form: readonly (readonly string[] | string)[];
  pattern: TransitionPatternKind;
  startBar?: number;
  octaveShift?: number;
}

/**
 * Generates a voice-led `SoloPhrase` weaving `pattern` across all chord transitions in `form`.
 * Tracks and summarizes exact boundary voice-leading connections in `focus`.
 */
export function buildTransitionExercise(opts: TransitionExerciseOptions): SoloPhrase {
  const startBar = opts.startBar ?? 1;
  const shift = opts.octaveShift ?? 0;
  const slots = buildChordSlots(opts.form, startBar);
  const notes: SoloNote[] = [];
  const connections: string[] = [];

  // Start near comfortable mid-bass/guitar register (around E3–A3 = 52–57)
  const firstGuidePcs = [slots[0].chordPcs[1], slots[0].chordPcs[3]];
  let cursorMidi = nearestVoiceLed(55, firstGuidePcs, false);
  let dir: 1 | -1 = 1;

  slots.forEach((slot, slotIdx) => {
    const scaleLadder = ladderOf(slot.scalePcs);
    const guidePcs = [slot.chordPcs[1], slot.chordPcs[3]];
    const colorPcs = [slot.scalePcs[1], slot.scalePcs[3], slot.scalePcs[5]]; // 9th, 11/#11, 13/b13
    const nextSlot = slots[(slotIdx + 1) % slots.length];
    const nextGuides = [nextSlot.chordPcs[1], nextSlot.chordPcs[3]];
    const slotNotes: SoloNote[] = [];

    const emit = (relBeat: number, dur: number, midi: number) => {
      if (relBeat >= slot.beats) return;
      const clampedDur = Math.min(dur, slot.beats - relBeat);
      slotNotes.push({
        bar: slot.bar,
        beat: Number((slot.startBeat + relBeat).toFixed(3)),
        dur: Number(clampedDur.toFixed(3)),
        midi: midi + shift,
        chord: slot.symbol,
      });
    };

    // Determine smooth entry pitch on beat 0 of this chord slot!
    const entryGuide = nearestVoiceLed(cursorMidi, guidePcs, slotIdx > 0);
    const entryScale = nearestVoiceLed(cursorMidi, slot.scalePcs, slotIdx > 0);

    if (slotIdx > 0) {
      connections.push(`${pcName(cursorMidi)}→${pcName(opts.pattern === "scale-pivot" ? entryScale : entryGuide)}`);
    }

    if (opts.pattern === "guide-tones") {
      // Smooth 3rd <-> 7th voice-leading with melodic pickup into the next chord's guide tone!
      const g1 = entryGuide;
      const otherGuidePc = (g1 % 12) === guidePcs[0] ? guidePcs[1] : guidePcs[0];
      const g2 = nearestVoiceLed(g1, [otherGuidePc], false);
      const color = nearestVoiceLed(g1, colorPcs, true);
      const nextTarget = nearestVoiceLed(g2, nextGuides, true);
      const approach = nextTarget + (g2 >= nextTarget ? 1 : -1);

      if (slot.beats === 2) {
        emit(0, 1.0, g1);
        emit(1.0, 0.5, g2);
        emit(1.5, 0.5, approach);
        cursorMidi = approach;
      } else {
        emit(0, 1.5, g1);
        emit(1.5, 0.5, color);
        emit(2.0, 1.0, g2);
        emit(3.5, 0.5, approach);
        cursorMidi = approach;
      }
    } else if (opts.pattern === "enclosures") {
      // Lands on incoming guide tone on beat 0, steps through chord/color tones, then sets up a
      // classic 2-note chromatic enclosure (+1, -1) on beats 3 & 3.5 into the NEXT chord's guide tone!
      const land = slotIdx === 0 ? entryGuide : cursorMidi;
      let idx = closestIdx(scaleLadder, land);
      const stepDir: 1 | -1 = land > 61 ? -1 : 1;
      const mid1 = scaleLadder[Math.max(0, Math.min(scaleLadder.length - 1, idx + stepDir))];
      const mid2 = scaleLadder[Math.max(0, Math.min(scaleLadder.length - 1, idx + stepDir * 2))];

      const nextTarget = nearestVoiceLed(mid2, nextGuides, true);
      const above = nextTarget + 1;
      const below = nextTarget - 1;

      if (slot.beats === 2) {
        emit(0, 1.0, land);
        emit(1.0, 0.5, above);
        emit(1.5, 0.5, below);
      } else {
        emit(0, 1.0, land);
        emit(1.0, 0.5, mid1);
        emit(1.5, 0.5, mid2);
        emit(2.0, 1.0, nearestVoiceLed(mid2, slot.chordPcs, false));
        emit(3.0, 0.5, above);
        emit(3.5, 0.5, below);
      }
      // Cursor becomes `nextTarget` so the next slot starts squarely on the enclosed target!
      if (slotIdx + 1 < slots.length) {
        connections.push(`${pcName(above)}/${pcName(below)}→${pcName(nextTarget)}`);
      }
      cursorMidi = nextTarget;
    } else if (opts.pattern === "thirds") {
      // Voice-led broken 3rds: starts at the nearest scale tone to previous chord's last note!
      let idx = closestIdx(scaleLadder, entryScale, slotIdx > 0);
      if (scaleLadder[idx] >= 64) dir = -1;
      else if (scaleLadder[idx] <= 50) dir = 1;

      const count = slot.beats * 2;
      let last = entryScale;
      for (let k = 0; k < count; k++) {
        // Broken 3rd pattern: 0, +2, +1, +3, +2, +4... (or inverted when descending)
        const pairStep = Math.floor(k / 2);
        const isSecond = k % 2 === 1;
        const offset = dir * (pairStep + (isSecond ? 2 : 0));
        let pickIdx = idx + offset;
        if (pickIdx >= scaleLadder.length) {
          dir = -1;
          pickIdx = scaleLadder.length - 2;
          idx = pickIdx;
        } else if (pickIdx < 0) {
          dir = 1;
          pickIdx = 1;
          idx = pickIdx;
        }
        last = scaleLadder[Math.max(0, Math.min(scaleLadder.length - 1, pickIdx))];
        emit(k * 0.5, 0.5, last);
      }
      cursorMidi = last;
    } else if (opts.pattern === "fourths") {
      // Modern Hadrien-Feraud / McCoy-Tyner quartal cells (3 scale degrees apart = diatonic 4th)
      // voice-led smoothly so beat 0 ALWAYS enters right on `entryScale`!
      let idx = closestIdx(scaleLadder, entryScale, slotIdx > 0);
      const goUp = idx < scaleLadder.length - 6 && (slotIdx % 2 === 0 || idx < 6);
      const shape = goUp ? [0, 3, 6, 4, 1, 4, 2, 3] : [0, -3, -5, -2, 1, -2, -4, -3];
      const count = slot.beats * 2;
      let last = scaleLadder[idx];
      for (let k = 0; k < count; k++) {
        const pickIdx = Math.max(0, Math.min(scaleLadder.length - 1, idx + shape[k % shape.length]));
        last = scaleLadder[pickIdx];
        emit(k * 0.5, 0.5, last);
      }
      cursorMidi = last;
    } else if (opts.pattern === "triad-pairs") {
      // Connects Triad A and Triad B of the current chord so beat 0 always enters on the triad tone closest to cursorMidi!
      const [triA, triB] = slot.triadPair;
      const ladA = ladderOf(triA);
      const ladB = ladderOf(triB);
      const entryIdxA = closestIdx(ladA, cursorMidi, slotIdx > 0);
      const asc = entryIdxA <= ladA.length - 3 && (slotIdx % 2 === 0 || entryIdxA < 2);
      let cellA: number[];
      if (asc) {
        const a0 = Math.max(0, Math.min(ladA.length - 3, entryIdxA));
        cellA = [ladA[a0], ladA[a0 + 1], ladA[a0 + 2], ladA[a0 + 1]];
      } else {
        const aTop = Math.max(2, Math.min(ladA.length - 1, entryIdxA));
        cellA = [ladA[aTop], ladA[aTop - 1], ladA[aTop - 2], ladA[aTop - 1]];
      }
      const entryIdxB = closestIdx(ladB, cellA[cellA.length - 1], true);
      let cellB: number[];
      if (asc) {
        const b0 = Math.max(0, Math.min(ladB.length - 3, entryIdxB));
        cellB = [ladB[b0], ladB[b0 + 1], ladB[b0 + 2], ladB[b0]];
      } else {
        const bTop = Math.max(2, Math.min(ladB.length - 1, entryIdxB));
        cellB = [ladB[bTop], ladB[bTop - 1], ladB[bTop - 2], ladB[bTop - 1]];
      }

      const seq = slot.beats === 2 ? [cellA[0], cellA[1], cellB[0], cellB[1]] : [...cellA, ...cellB];
      seq.forEach((m, k) => emit(k * 0.5, 0.5, m));
      cursorMidi = seq[seq.length - 1];
    } else if (opts.pattern === "digital-1235") {
      // Alternating ascending 1-2-3-5 & descending 5-3-2-1 cells anchored directly to the voice-led entry tone!
      const startIdx = closestIdx(scaleLadder, entryScale, slotIdx > 0);
      const startAsc = startIdx <= scaleLadder.length - 5 && (slotIdx % 2 === 0 || startIdx < 4);
      let firstHalf: number[];
      let secondHalf: number[];
      if (startAsc) {
        const b = Math.max(0, Math.min(scaleLadder.length - 5, startIdx));
        firstHalf = [scaleLadder[b], scaleLadder[b + 1], scaleLadder[b + 2], scaleLadder[b + 4]];
        const hi = Math.min(scaleLadder.length - 1, b + 5);
        secondHalf = [scaleLadder[hi], scaleLadder[hi - 2], scaleLadder[hi - 3], scaleLadder[Math.max(0, hi - 4)]];
      } else {
        const hi = Math.max(4, Math.min(scaleLadder.length - 1, startIdx));
        firstHalf = [scaleLadder[hi], scaleLadder[hi - 2], scaleLadder[hi - 3], scaleLadder[hi - 4]];
        const b = Math.max(0, hi - 3);
        secondHalf = [scaleLadder[b], scaleLadder[b + 1], scaleLadder[b + 2], scaleLadder[Math.min(scaleLadder.length - 1, b + 4)]];
      }
      const seq = slot.beats === 2 ? firstHalf : [...firstHalf, ...secondHalf];
      seq.forEach((m, k) => emit(k * 0.5, 0.5, m));
      cursorMidi = seq[seq.length - 1];
    } else if (opts.pattern === "scale-pivot") {
      // True continuous voice-led scale: enters on nearest scale tone to previous note and flows smoothly!
      let idx = closestIdx(scaleLadder, entryScale, slotIdx > 0);
      const count = slot.beats * 2;
      let last = scaleLadder[idx];
      for (let k = 0; k < count; k++) {
        if (k > 0) {
          if (idx + dir >= scaleLadder.length - 1) dir = -1;
          else if (idx + dir <= 1) dir = 1;
          idx += dir;
        }
        last = scaleLadder[idx];
        emit(k * 0.5, 0.5, last);
      }
      cursorMidi = last;
    } else {
      // "motif-chain": Sparse, groovy 4-note motif with real breathing space, voice-led across every chord!
      const g = entryGuide;
      let idx = closestIdx(scaleLadder, g);
      idx = Math.max(1, Math.min(scaleLadder.length - 4, idx));
      const up = scaleLadder[idx + 2];
      const step = scaleLadder[idx + 1];
      const res = nearestVoiceLed(step, guidePcs, false);

      if (slot.beats === 2) {
        emit(0, 0.5, g);
        emit(0.5, 0.5, up);
        emit(1.0, 1.0, res);
      } else if (slotIdx % 2 === 0) {
        // Call rhythm: beat 0.5 pickup, syncopated hold, 1.5 beats rest!
        emit(0.5, 0.5, g);
        emit(1.0, 0.5, up);
        emit(1.5, 1.0, step);
        // beat 2.5..3.5 rest, then beat 3.5 anticipation into next chord!
        const antic = nearestVoiceLed(step, nextGuides, true);
        emit(3.5, 0.5, antic + (step >= antic ? 1 : -1));
        cursorMidi = antic + (step >= antic ? 1 : -1);
      } else {
        // Answer rhythm: lands on beat 0, breathes on beat 3!
        emit(0, 1.0, g);
        emit(1.5, 0.5, up);
        emit(2.0, 1.0, res);
        cursorMidi = res;
      }
      if (slot.beats === 2) cursorMidi = res;
    }

    notes.push(...slotNotes);
  });

  // Format bar chord labels cleanly
  const barCount = opts.form.length;
  const chords = opts.form.map((raw) => {
    const syms = splitBarChords(raw);
    return syms.length ? syms.join(" / ") : "–";
  });

  const patMeta = TRANSITION_PATTERNS.find((p) => p.id === opts.pattern) ?? TRANSITION_PATTERNS[0];
  const uniqueConnections = connections.slice(0, 4).join(" · ");
  const focus = uniqueConnections ? `${patMeta.desc} · Pivots: ${uniqueConnections}` : patMeta.desc;

  return {
    id: opts.id ?? `trpat:${opts.pattern}:${chords.join("-")}:${shift}`,
    title: opts.title ?? `${chords.join(" → ")} — ${patMeta.label}`,
    barStart: startBar,
    barEnd: startBar + barCount - 1,
    chords,
    focus,
    notes,
  };
}
