// HMM / Viterbi walking bass line generator.
//
// Combines the metric-position + pitch-class HMM formulation of:
//   Shiga & Kitahara (CMMR 2019 / LNCS 2021), "Generating Walking Bass Lines with HMM"
// with empirical interval and approach-tone statistics from:
//   Riley & Dixon (ISMIR 2023), "FiloBass" (arXiv:2311.02023)
// and upright-bass physical idioms (open strings E1/A1/D2/G2, upper G-string
// excursions, octave/fifth lifts, and avoid-note handling).

import { chordScale, chordTones, pitchClassesOf } from "./chords";
import type { Rng } from "./rng";
import type { Chord } from "./types";

export interface WalkBeatSpec {
  beat: number;
  barIndex: number;
  beatInBar: number;
  barSplit: number;
  chord: Chord;
  nextChord: Chord;
  isNewChord: boolean;
  /** True on bars with 3+ chords where every chord change needs its root. */
  isBusy: boolean;
  /** True on the last beat before a chord change (beatsLeft === 1). */
  isApproach: boolean;
  /** Bass leaps/range freedom (0 = stepwise, 1 = wide leaps & open-string drops). */
  motion?: number;
  /** Target register center bias for this phrase/bar (shifts upward in build phrases). */
  registerBias?: number;
  /** Note played on the same beat of the previous bar (penalized on repeated chords to avoid looping). */
  avoidMidi?: number;
  /** Optional hard-locked MIDI note (e.g. landing after a triplet drop). */
  lockedMidi?: number;
}

export interface HmmWalkOptions {
  lo: number;
  hi: number;
  center: number;
  prevMidi: number;
  /** Amount of stochastic Gumbel perturbation (0 = pure MAP, ~0.35 = controlled variety). */
  temperature?: number;
}

type Dir = -1 | 0 | 1;

interface State {
  midi: number;
  dir: Dir;
}

/** Open strings of the upright bass in standard tuning: E1, A1, D2, G2. */
export const OPEN_STRINGS = new Set([28, 33, 38, 43]);

/**
 * FiloBass approach-note weights (semitones relative to target root):
 * +1 (27%), -1 (21%), -2 (12%), -5 (10%), +7 (4%), +2 (4%).
 */
const APPROACH_BONUS: Record<number, number> = {
  1: Math.log(2.7),
  [-1]: Math.log(2.1),
  [-2]: Math.log(1.2),
  [-5]: Math.log(1.0),
  7: Math.log(0.45),
  2: Math.log(0.45),
};

const lowPc = (chord: Chord) => chord.bass ?? chord.root;

/** 12-bit pitch-class mask for zero-allocation membership checks inside the Viterbi loop. */
function pcMask(chord: Chord, intervals: number[]): number {
  let mask = 0;
  for (const pc of pitchClassesOf(chord, intervals)) mask |= 1 << pc;
  return mask;
}

/** Avoid-note pitch classes (natural 4th over major/dominant chords) that sound weak on strong beats. */
function avoidMaskFor(chord: Chord): number {
  if (chord.quality === "maj7" || chord.quality === "maj6" || chord.quality === "dom7" || chord.quality === "aug7") {
    // Unless explicitly written (e.g. #11 swaps 5->6), the natural 4th (interval 5) rubs against the major 3rd.
    if (!chord.color?.add.includes(5)) {
      return 1 << ((chord.root + 5) % 12);
    }
  }
  return 0;
}

const hasPc = (mask: number, midi: number) => (mask & (1 << (midi % 12))) !== 0;

interface BeatMasks {
  rootPc: number;
  thirdPc: number;
  fifthPc: number;
  seventhPc: number;
  tonesMask: number;
  scaleMask: number;
  avoidMask: number;
}

function buildMasks(chord: Chord): BeatMasks {
  const [, third, fifth, seventh] = chordTones(chord);
  return {
    rootPc: lowPc(chord),
    thirdPc: (chord.root + third) % 12,
    fifthPc: (chord.root + fifth) % 12,
    seventhPc: (chord.root + seventh) % 12,
    tonesMask: pcMask(chord, chordTones(chord)),
    scaleMask: pcMask(chord, chordScale(chord)),
    avoidMask: avoidMaskFor(chord),
  };
}

/** Log-probability of an interval step `d = next - curr`, informed by FiloBass + upright bass idioms. */
function intervalLogProb(
  d: number,
  isNewChord: boolean,
  bothChordTones = false,
  openStringDrop = false,
  idiomaticLift = false,
  motion = 0.5,
): number {
  if (d === 0) return isNewChord ? -6.0 : -5.0; // avoid static repeated notes
  const leapScale = 0.35 + motion * 1.3; // 0 => tight stepwise, 1 => bold leaps
  if (openStringDrop) return -0.25 + 0.75 * motion; // dropping from high G-string onto an open string
  if (idiomaticLift) return -0.45 + 0.75 * motion; // octave / fifth lift into the upper position

  const abs = Math.abs(d);
  // Stepwise motion (~47.5% in FiloBass) is the backbone of walking lines.
  const stepBoost = (1 - motion) * 0.45;
  if (abs === 1) return 0.6 + stepBoost;
  if (abs === 2) return 0.75 + stepBoost;
  // Chord-tone arpeggios (3rds, 4ths, 5ths within the harmony) punctuate stepwise lines cleanly.
  if (bothChordTones && (abs === 3 || abs === 4 || abs === 5 || abs === 7)) {
    return (d > 0 ? 0.0 : -0.15) + (motion - 0.5) * 0.45;
  }
  // Asymmetric leaps: ascending 3rds and 4ths (+5 semitones peak in FiloBass) are more common than descending leaps.
  const leapBias = (leapScale - 1) * 0.65;
  if (d === 3 || d === 4) return -0.35 + leapBias * 0.4;
  if (d === 5) return -0.15 + leapBias * 0.5; // FiloBass ascending perfect-4th peak
  if (d === -3 || d === -4) return -0.75 + leapBias * 0.35;
  if (d === -5) return -0.65 + leapBias * 0.4;
  if (abs === 6) return -2.2;
  if (d === 7) return -0.75 + leapBias * 0.6;
  if (d === -7) return -1.1 + leapBias * 0.5;
  if (d === 12) return (isNewChord ? -0.9 : -1.5) + leapBias * 0.9; // octave jump up to reset register
  if (d === -12) return (isNewChord ? -1.4 : -2.2) + leapBias * 0.7;
  if (abs <= 9) return -2.5 - (abs - 7) * 0.4;
  return -5.0 - (abs - 10) * 0.5;
}

/** Emission log-probability for playing `midi` on a given beat specification. */
function emissionLogProb(midi: number, spec: WalkBeatSpec, m: BeatMasks, center: number): number {
  if (spec.lockedMidi !== undefined) {
    return midi === spec.lockedMidi ? 20 : -1e6;
  }

  const pc = midi % 12;
  const { chord, isNewChord, beatInBar, barSplit } = spec;
  const inTones = hasPc(m.tonesMask, midi);
  const inScale = hasPc(m.scaleMask, midi);
  const isAvoid = hasPc(m.avoidMask, midi);
  const isStrong = beatInBar === 0 || beatInBar === barSplit;
  const targetCenter = center + (spec.registerBias ?? 0) + ((spec.motion ?? 0.5) - 0.5) * 3;

  let score = 0;

  // Avoid repeating the exact same pitch played at this metric spot in the previous bar.
  if (spec.avoidMidi !== undefined && midi === spec.avoidMidi) {
    score -= 2.2;
  }

  // Softer, slightly asymmetric comfort curve: lets the bassist climb into the
  // upper G-string (45..50) naturally when `motion` allows.
  const gravity = 0.24 - (spec.motion ?? 0.5) * 0.14;
  const dist = (midi - targetCenter) / 10;
  score -= gravity * dist * dist;
  // Open strings ring warmly on chord roots/fifths.
  if (OPEN_STRINGS.has(midi) && (pc === m.rootPc || pc === m.fifthPc)) score += 0.22;

  if (isNewChord) {
    if (spec.isBusy || chord.bass !== undefined) {
      return pc === m.rootPc ? 10 - gravity * dist * dist : -1e4;
    }
    // FiloBass: ~68% roots on a new chord, otherwise 3rd/5th; avoid non-chord tones on downbeats.
    if (pc === m.rootPc) score += 2.8;
    else if (pc === m.thirdPc || pc === m.fifthPc) score += 1.45;
    else if (inTones) score += 0.7;
    else if (inScale) score -= 3.8;
    else score -= 6.5;
  } else if (beatInBar === 0) {
    // Held chord continuing into a new bar (e.g. bar 2 of a blues): vary away from repeating the exact low root.
    if (pc === m.thirdPc || pc === m.fifthPc) score += 1.7;
    else if (pc === m.rootPc) score += 1.15;
    else if (pc === m.seventhPc) score += 1.25;
    else if (isAvoid) score -= 3.2;
    else if (inScale) score -= 2.0;
    else score -= 5.0;
  } else if (isStrong) {
    // Strong inner beats (e.g., beat 3): strongly anchor 3rd, 5th, 7th, or octave root.
    if (pc === m.thirdPc || pc === m.fifthPc) score += 1.95;
    else if (pc === m.seventhPc) score += 1.55;
    else if (pc === m.rootPc) score += 1.25;
    else if (isAvoid) score -= 3.2;
    else if (inScale) score -= 1.8;
    else score -= 5.0;
  } else if (spec.isApproach) {
    // Approach beat: chord/scale tones are natural; chromatic notes are penalized here
    // and only unlocked via APPROACH_BONUS when they actually resolve by step into the next root.
    if (pc === m.seventhPc || pc === m.fifthPc || pc === m.thirdPc) score += 1.05;
    else if (inTones) score += 0.8;
    else if (inScale) score += 0.2;
    else score -= 2.2;
  } else {
    // Weak inner beat (e.g., beat 2): chord tones and scale passing tones walk smoothly; avoid harsh 4ths unless passing.
    if (pc === m.thirdPc || pc === m.fifthPc || pc === m.seventhPc) score += 1.15;
    else if (pc === m.rootPc) score += 0.45;
    else if (isAvoid) score -= 0.7;
    else if (inScale) score += 0.55;
    else score -= 3.5;
  }

  return score;
}

/** Transition log-probability from `prev` state at `t-1` to `curr` state at `t`. */
function transitionLogProb(
  prev: State,
  currMidi: number,
  prevSpec: WalkBeatSpec | undefined,
  currSpec: WalkBeatSpec,
  prevMasks: BeatMasks | undefined,
  currMasks: BeatMasks,
): number {
  const d = currMidi - prev.midi;
  const sameChord = prevSpec?.chord.symbol === currSpec.chord.symbol;
  const currInTones = hasPc(currMasks.tonesMask, currMidi);
  const bothChordTones = sameChord && hasPc(currMasks.tonesMask, prev.midi) && currInTones;

  // Idiomatic upright-bass leap 1: dropping from the upper G-string (>= 44) onto a resonant open string (E1/A1/D2/G2).
  const openStringDrop =
    prev.midi >= 44 &&
    OPEN_STRINGS.has(currMidi) &&
    d <= -7 &&
    (currMidi % 12 === currMasks.rootPc || currMidi % 12 === currMasks.fifthPc || currMidi % 12 === currMasks.thirdPc);

  // Idiomatic upright-bass leap 2: lifting from low position (<= 38) by 5th, 6th, or octave into upper position on a chord tone.
  const idiomaticLift =
    prev.midi <= 38 &&
    currMidi >= 43 &&
    [7, 9, 10, 11, 12].includes(d) &&
    (currSpec.isNewChord || currSpec.beatInBar === currSpec.barSplit) &&
    currInTones;

  let score = intervalLogProb(d, currSpec.isNewChord, bothChordTones, openStringDrop, idiomaticLift, currSpec.motion ?? 0.5);

  // Avoid repeating the exact same pitch class (e.g. F2 -> F3 or F2 -> G2 -> F2) within the same chord
  // unless it's an explicit octave lift/drop.
  if (sameChord && prev.midi % 12 === currMidi % 12 && Math.abs(d) !== 12) {
    score -= 1.1;
  }

  // Contour continuity: reward continuing a melodic line in the same direction,
  // and gently penalize immediate zig-zagging unless reversing from a leap.
  const newDir: Dir = d > 0 ? 1 : d < 0 ? -1 : 0;
  if (prev.dir !== 0 && newDir !== 0) {
    if (newDir === prev.dir) {
      if (Math.abs(d) <= 4) score += 0.38;
    } else if (Math.abs(d) <= 2 && prevSpec) {
      score -= 0.3;
    }
  }

  // Avoid-note resolution: if the previous beat played an avoid note (like the natural 4th),
  // reward resolving it immediately by step (into 3rd or 5th).
  if (prevMasks && hasPc(prevMasks.avoidMask, prev.midi) && Math.abs(d) > 2) {
    score -= 1.8;
  }

  // If the previous beat was an approach beat into a new chord, strongly reward
  // a genuine FiloBass approach into the target root (unlocking chromatic ±1 approaches).
  if (prevSpec?.isApproach && currSpec.isNewChord) {
    const targetRootPc = currMasks.rootPc;
    if (currMidi % 12 === targetRootPc) {
      const diff = prev.midi - currMidi;
      const bonus = APPROACH_BONUS[diff];
      score += bonus !== undefined ? bonus + 2.1 : openStringDrop ? 1.5 : -1.5;
    }
  }

  return score;
}

/** Draws a Gumbel(0, 1) sample from a uniform Rng for stochastic Viterbi (Perturb-and-MAP). */
function gumbel(rng: Rng): number {
  const u = Math.max(1e-7, Math.min(1 - 1e-7, rng.next()));
  return -Math.log(-Math.log(u));
}

/**
 * Solves a contiguous sequence of walking beats globally using 2nd-order Viterbi
 * with Gumbel noise so the bass line builds smooth contours, uses idiomatic open-string
 * drops and octave lifts, and stays 100% deterministic for a given `rng` seed.
 */
export function solveWalkingPhrase(
  specs: WalkBeatSpec[],
  rng: Rng,
  opts: HmmWalkOptions,
): number[] {
  if (specs.length === 0) return [];
  const { lo, hi, center, prevMidi, temperature = 0.35 } = opts;

  const states: State[] = [];
  for (let midi = lo; midi <= hi; midi++) {
    for (const dir of [-1, 0, 1] as const) {
      states.push({ midi, dir });
    }
  }
  const numStates = states.length;
  const stateIndex = (midi: number, dir: Dir) => (midi - lo) * 3 + (dir + 1);

  const masks = specs.map((s) => buildMasks(s.chord));

  const back: Int16Array[] = Array.from({ length: specs.length }, () => new Int16Array(numStates).fill(-1));
  let dp = new Float64Array(numStates).fill(-Infinity);

  // Step 0: transition from `prevMidi` before the segment.
  const spec0 = specs[0];
  for (let midi = lo; midi <= hi; midi++) {
    const d = midi - prevMidi;
    const openDrop = prevMidi >= 44 && OPEN_STRINGS.has(midi) && d <= -7;
    if (Math.abs(d) > 12 && !openDrop && spec0.lockedMidi === undefined) continue;
    const dir: Dir = d > 0 ? 1 : d < 0 ? -1 : 0;
    const idx = stateIndex(midi, dir);
    const emit = emissionLogProb(midi, spec0, masks[0], center);
    const trans = intervalLogProb(d, spec0.isNewChord, false, openDrop, false, spec0.motion ?? 0.5);
    dp[idx] = emit + trans + temperature * gumbel(rng);
  }

  // Forward Viterbi pass with zero-allocation short-term memory (t-2, t-3, t-4)
  // via backpointers so ping-ponging (A-B-A) and bar-to-bar pattern repeats are suppressed.
  for (let t = 1; t < specs.length; t++) {
    const nextDp = new Float64Array(numStates).fill(-Infinity);
    const prevSpec = specs[t - 1];
    const currSpec = specs[t];
    const prevMasks = masks[t - 1];
    const currMasks = masks[t];
    const sameBarSlotAsT4 = t >= 4 && currSpec.beatInBar === specs[t - 4].beatInBar;
    const sameChordAsT4 = sameBarSlotAsT4 && currSpec.chord.symbol === specs[t - 4].chord.symbol;

    for (let currMidi = lo; currMidi <= hi; currMidi++) {
      const emit = emissionLogProb(currMidi, currSpec, currMasks, center);
      if (emit < -1e5) continue;
      const noise = temperature * gumbel(rng);
      const isOpen = OPEN_STRINGS.has(currMidi);

      for (let pIdx = 0; pIdx < numStates; pIdx++) {
        const prevScore = dp[pIdx];
        if (prevScore === -Infinity) continue;
        const pState = states[pIdx];
        const d = currMidi - pState.midi;
        // Allow larger downward jumps (>12 semitones) specifically when dropping from upper G-string onto an open string.
        const allowOpenDrop = isOpen && pState.midi >= 44 && d <= -7;
        if (Math.abs(d) > 12 && !allowOpenDrop && currSpec.lockedMidi === undefined) continue;

        let antiRepeat = 0;
        if (currSpec.lockedMidi === undefined) {
          const ppIdx = t >= 2 ? back[t - 1][pIdx] : -1;
          const m2 = ppIdx >= 0 ? states[ppIdx].midi : -1;
          if (m2 === currMidi && !currSpec.isNewChord) antiRepeat -= 2.8; // block A -> B -> A ping-pong
          const pppIdx = t >= 3 && ppIdx >= 0 ? back[t - 2][ppIdx] : -1;
          const m3 = pppIdx >= 0 ? states[pppIdx].midi : -1;
          if (m3 === currMidi && prevSpec.chord.symbol === currSpec.chord.symbol) antiRepeat -= 1.5; // block A -> B -> C -> A
          if (m3 === pState.midi && m2 === currMidi) antiRepeat -= 3.2; // block 2-note motif repeat
          if (sameBarSlotAsT4 && t >= 4 && pppIdx >= 0) {
            const p4Idx = back[t - 3][pppIdx];
            if (p4Idx >= 0 && states[p4Idx].midi === currMidi) {
              antiRepeat -= sameChordAsT4 ? 3.0 : 1.6; // vary repeated bars on same beat
            }
          }
        }

        const dir: Dir = d > 0 ? 1 : d < 0 ? -1 : 0;
        const cIdx = stateIndex(currMidi, dir);
        const cand = prevScore + emit + transitionLogProb(pState, currMidi, prevSpec, currSpec, prevMasks, currMasks) + antiRepeat + noise;
        if (cand > nextDp[cIdx]) {
          nextDp[cIdx] = cand;
          back[t][cIdx] = pIdx;
        }
      }
    }
    dp = nextDp;
  }

  // Backtrack from best final state.
  let bestIdx = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < numStates; i++) {
    if (dp[i] > bestScore) {
      bestScore = dp[i];
      bestIdx = i;
    }
  }

  const result = new Array<number>(specs.length);
  let cur = bestIdx;
  for (let t = specs.length - 1; t >= 0; t--) {
    result[t] = states[cur].midi;
    cur = back[t][cur];
    if (t > 0 && cur < 0) {
      cur = stateIndex(Math.max(lo, Math.min(hi, prevMidi)), 0);
    }
  }

  return result;
}
