// A second, more careful analysis of a finished recording (docs/listening-band-plan.md).
//
// The live tracker (heard.ts) must answer while the player plays: it sees only the past and
// waits for a note to be confirmed. A recording that is already complete has no such limit, so
// this analysis may look ahead and behind. It is meant for fast runs, where a note lasts
// 60 to 120 ms, and for noisy recordings of a real instrument, where one window of sound gives
// the wrong pitch now and then (an octave or a fifth off, from the harmonics).
//
// Steps:
//  1. Frames every `HOP_S` seconds. For each frame: the level (dB) and an attack strength, the
//     rise of the energy of the signal's first difference (a high-pass, so the attack of a pluck
//     or a tongued note shows and the slow swing of a low note does not).
//  2. The gate follows the quietest stretch of the whole recording, not of the last seconds.
//  3. Pitch candidates: every dip of the YIN curve of a window centred on the frame (on a signal
//     reduced to half the sample rate, which is four times cheaper). A window is longer for low
//     notes.
//  4. A path through the candidates (Viterbi): a candidate costs its unclarity, a move costs
//     more the larger the jump, so a single frame that jumps an octave or a fifth and back is
//     not taken, while a leap that lasts is. This is the idea of pYIN (Mauch and Dixon, 2014).
//  5. A short stretch a twelfth above its neighbour is moved down if the signal has energy at
//     the lower pitch (a weak fundamental).
//  6. A note starts where a voiced stretch starts, where the pitch moves and stays, or where an
//     attack falls inside a sounding note. Its pitch is the median over its steady part.
//  7. Each note gets a `sure` value from the clarity of its frames, its length, its level over
//     the gate, the steadiness of its pitch and how often the path left the best candidate; a
//     note that is not sure is drawn blurred and is not counted as a mistake of the player.
//  8. Attacks without any pitch become unpitched hits.
//
// Pure functions: samples in, notes out. Times are seconds from the first sample, plus `start`.

import { byClarity, rms, yinCandidates, type PlayedNote } from "./heard";

/** Distance between two frames. */
export const HOP_S = 0.004;
/** Pitch windows (seconds): high notes, middle, low notes (a bass guitar goes down to 41 Hz). */
const SHORT_WINDOW_S = 0.0213;
const WINDOW_S = 0.0427;
const LONG_WINDOW_S = 0.093;
/** Candidates below this clarity (1 = a perfectly periodic sound) are not considered. */
const MIN_CLARITY = 0.6;
/** A note must be at least this long (seconds). */
const MIN_NOTE_S = 0.03;
/** The gate stands this far (dB) above the quietest stretch of the recording. */
const GATE_MARGIN_DB = 12;
const GATE_MIN_DB = -62;
const GATE_MAX_DB = -34;
/** A move of the pitch of at least this many semitones that holds for `CHANGE_FRAMES` frames starts a new note. */
const CHANGE_SEMITONES = 0.5;
const CHANGE_FRAMES = 3;
/** An attack of at least this many dB inside a sounding note starts a new note of the same pitch. */
const REPEAT_ATTACK_DB = 7;
/** The least time between two attacks (seconds). */
const ATTACK_GAP_S = 0.035;
/** An unpitched hit must be this many dB over the gate and shorter than `MAX_HIT_S`. */
const HIT_OVER_GATE_DB = 12;
const MAX_HIT_S = 0.3;
/** Cost of calling a loud frame unvoiced, in the units of `6 * (1 - clarity)`. */
const UNVOICED_COST = 1.2;
const OWN = 6;
/** Pitch is estimated every `STEP`th frame; the frames between take the value of their neighbours. */
const STEP: number = 2;
const HALVE: boolean = true;

/** One frame of the recording, for pictures and for tuning. */
export interface OfflineFrame {
  time: number;
  /** Level in dB below full scale. */
  db: number;
  /** Pitch as a MIDI note number with decimals, absent where no pitch was found. */
  midi?: number;
  clarity: number;
  /** Rise of the high-passed energy in dB over the frames before (0 or more). */
  attack: number;
}

export interface OfflineResult {
  notes: PlayedNote[];
  frames: OfflineFrame[];
  /** The gate that was used, in dB below full scale. */
  gateDb: number;
}

export interface OfflineOptions {
  /** Time of the first sample on the caller's clock, in seconds. */
  start?: number;
  /** Called with a number from 0 to 1 while the work runs. */
  progress?: (done: number) => void;
}

interface Candidate {
  midi: number;
  clarity: number;
  /** True for the candidate with the highest clarity of its frame. */
  best: boolean;
}

const toDb = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));
const midiOfHz = (hz: number) => 69 + 12 * Math.log2(hz / 440);
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** Lets the page breathe: the work runs in slices of a few milliseconds. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Half the sample rate: a low-pass below a quarter of the original rate, then every second sample. */
function halve(samples: Float32Array): Float32Array {
  // Windowed sinc, 31 taps.
  const taps = 31;
  const half = (taps - 1) / 2;
  const kernel = new Float32Array(taps);
  let sum = 0;
  for (let k = 0; k < taps; k++) {
    const n = k - half;
    const sinc = n === 0 ? 0.45 : Math.sin(0.45 * Math.PI * n) / (Math.PI * n);
    kernel[k] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * k) / (taps - 1)));
    sum += kernel[k];
  }
  for (let k = 0; k < taps; k++) kernel[k] /= sum;
  const out = new Float32Array(samples.length >> 1);
  for (let i = 0; i < out.length; i++) {
    let acc = 0;
    const centre = i * 2;
    for (let k = 0; k < taps; k++) {
      const at = centre + k - half;
      if (at >= 0 && at < samples.length) acc += samples[at] * kernel[k];
    }
    out[i] = acc;
  }
  return out;
}

const MOVE = 1;
/** Cost of moving from one candidate (or none) to the next. */
function moveCost(a: Candidate | undefined, b: Candidate | undefined): number {
  if (!a && !b) return 0;
  if (!a || !b) return 0.5;
  const jump = Math.abs(a.midi - b.midi);
  if (jump <= 0.7) return 0;
  if (jump <= 2.5) return MOVE * 0.1 * jump;
  // An octave, a twelfth or two octaves is the jump a harmonic makes: it costs extra.
  const harmonic = [12, 19.02, 24.04].some((st) => Math.abs(jump - st) < 0.7) ? 2 : 0;
  return MOVE * (0.6 + 0.2 * Math.min(jump, 24)) + harmonic;
}

/** Analyses a whole recording. Resolves with the notes and the frames they came from. */
export async function analyseOfflineDetailed(samples: Float32Array, rate: number, options: OfflineOptions = {}): Promise<OfflineResult> {
  const hop = Math.max(32, Math.round(HOP_S * rate));
  const count = Math.floor(samples.length / hop);
  const at = (i: number) => i * hop;

  // First difference: a high-pass that follows attacks.
  const diff = new Float32Array(samples.length);
  for (let i = 1; i < samples.length; i++) diff[i] = samples[i] - samples[i - 1];

  const centred = (centre: number, length: number, source: Float32Array = samples) => {
    const from = Math.max(0, Math.min(source.length - length, centre - (length >> 1)));
    return source.subarray(from, from + length);
  };
  const pow2 = (seconds: number, r: number) => 1 << Math.max(6, Math.round(Math.log2(seconds * r)));
  const levelLength = pow2(0.0213, rate);

  // Pass 1: level and attack energy of every frame (cheap).
  const db = new Float32Array(count);
  const hf = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const c = at(i);
    db[i] = toDb(rms(centred(c, levelLength)));
    hf[i] = toDb(rms(centred(c, 512, diff)));
  }

  // The gate from the quietest stretch of the whole recording: the 8th percentile of the levels.
  const sorted = Array.from(db).sort((a, b) => a - b);
  const floor = sorted.length ? sorted[Math.floor(sorted.length * 0.08)] : GATE_MIN_DB;
  const gateDb = Math.min(GATE_MAX_DB, Math.max(GATE_MIN_DB, floor + GATE_MARGIN_DB));

  // Attack: how far the high-passed energy now stands over its typical value in the 25 ms before
  // (the median, so the ripple of a steady low note does not count as an attack).
  const attack = new Float32Array(count);
  const back = Math.max(3, Math.round(0.025 / HOP_S));
  for (let i = back + 2; i < count; i++) {
    const before: number[] = [];
    for (let k = 2; k <= back + 1; k++) before.push(hf[i - k]);
    attack[i] = Math.max(0, hf[i] - median(before));
  }

  // Pass 2: pitch candidates of every second frame over the gate, on the halved signal.
  const small = HALVE ? halve(samples) : samples;
  const smallRate = HALVE ? rate / 2 : rate;
  const shortLength = pow2(SHORT_WINDOW_S, smallRate);
  const midLength = pow2(WINDOW_S, smallRate);
  const longLength = pow2(LONG_WINDOW_S, smallRate);
  const candidates: (Candidate[] | undefined)[] = new Array(count);
  let previousHz = 0;
  let sliceStart = performance.now();
  for (let i = 0; i < count; i += STEP) {
    if (db[i] < gateDb) {
      previousHz = 0;
      continue;
    }
    const c = HALVE ? at(i) >> 1 : at(i);
    // The short window follows fast notes; longer ones are added where the pitch is low or unclear.
    let list = yinCandidates(centred(c, shortLength, small), smallRate, 30);
    const addFrom = (length: number) => {
      for (const cand of yinCandidates(centred(c, length, small), smallRate, 30)) if (!list.some((o) => Math.abs(Math.log2(o.hz / cand.hz)) < 0.03)) list.push(cand);
      list = list.sort(byClarity).slice(0, 7);
    };
    if (!list.length || list[0].clarity < 0.75 || list[0].hz < 170 || previousHz > 0 && previousHz < 170) addFrom(midLength);
    if (!list.length || list[0].hz < 95 || previousHz > 0 && previousHz < 95) addFrom(longLength);
    // The best candidate is the highest pitch whose dip is clear (YIN's own rule: the first dip),
    // else the clearest. Lower pitches (the octave below) cost a little more than that one.
    const usable = list.filter((cand) => cand.clarity >= MIN_CLARITY);
    const clear = usable.filter((cand) => cand.clarity >= 0.85).sort((a, b) => b.hz - a.hz)[0] ?? usable.sort((a, b) => b.clarity - a.clarity)[0];
    const kept = usable.map((cand) => ({ midi: midiOfHz(cand.hz), clarity: cand.clarity, best: cand === clear }));
    kept.sort((a, b) => Number(b.best) - Number(a.best));
    candidates[i] = kept;
    previousHz = kept.length ? 440 * 2 ** ((kept[0].midi - 69) / 12) : 0;
    if (performance.now() - sliceStart > 12) {
      options.progress?.(i / count);
      await breathe();
      sliceStart = performance.now();
    }
  }
  options.progress?.(1);

  // Pass 3: the best path through the candidates (Viterbi).
  const path: (Candidate | undefined)[] = new Array(count);
  {
    const frames: number[] = [];
    for (let i = 0; i < count; i += STEP) frames.push(i);
    // cost[s]: best cost of a path ending in state s; the last state of a frame is "unvoiced".
    let cost: number[] = [0];
    let states: (Candidate | undefined)[] = [undefined];
    const pointers: Int16Array[] = [];
    for (const i of frames) {
      const list = candidates[i] ?? [];
      const loud = db[i] >= gateDb;
      const next: (Candidate | undefined)[] = [...list, undefined];
      const nextCost: number[] = [];
      const pointer = new Int16Array(next.length);
      next.forEach((b, s) => {
        const own = b ? OWN * (1 - b.clarity) + (b.best ? 0 : 0.25) : loud ? UNVOICED_COST : 0;
        let best = Infinity;
        let from = 0;
        states.forEach((a, t) => {
          const c = cost[t] + moveCost(a, b);
          if (c < best) ((best = c), (from = t));
        });
        nextCost.push(best + own);
        pointer[s] = from;
      });
      pointers.push(pointer);
      const low = Math.min(...nextCost);
      cost = nextCost.map((c) => c - low);
      states = next;
    }
    let s = cost.indexOf(Math.min(...cost));
    for (let k = frames.length - 1; k >= 0; k--) {
      path[frames[k]] = (candidates[frames[k]] ?? [])[s]; // undefined for the unvoiced state
      s = pointers[k][s];
    }
  }

  // The frames between: voiced if a neighbour is and the level is over the gate.
  const midi = new Float32Array(count).fill(NaN);
  const clarity = new Float32Array(count);
  const contested = new Uint8Array(count);
  for (let i = 0; i < count; i += STEP) {
    const c = path[i];
    if (!c) continue;
    midi[i] = c.midi;
    clarity[i] = c.clarity;
    contested[i] = c.best ? 0 : 1;
  }
  for (let i = 1; i < count && STEP === 2; i += 2) {
    if (db[i] < gateDb) continue;
    const a = midi[i - 1];
    const b = i + 1 < count ? midi[i + 1] : NaN;
    if (!Number.isNaN(a) && !Number.isNaN(b) && Math.abs(a - b) < 0.8) {
      midi[i] = (a + b) / 2;
      clarity[i] = (clarity[i - 1] + clarity[i + 1]) / 2;
      contested[i] = contested[i - 1] | contested[i + 1];
    } else if (!Number.isNaN(a) || !Number.isNaN(b)) {
      const from = !Number.isNaN(a) ? i - 1 : i + 1;
      midi[i] = midi[from];
      clarity[i] = clarity[from];
      contested[i] = contested[from];
    }
  }

  // Median filter over five frames, on voiced stretches only.
  const smooth = new Float32Array(count).fill(NaN);
  for (let i = 0; i < count; i++) {
    if (Number.isNaN(midi[i])) continue;
    const near: number[] = [];
    for (let k = -2; k <= 2; k++) {
      const v = midi[i + k];
      if (i + k >= 0 && i + k < count && !Number.isNaN(v) && Math.abs(v - midi[i]) < 12.5) near.push(v);
    }
    smooth[i] = median(near);
  }

  // Harmonic repair. An instrument with a weak fundamental (a clarinet, a saxophone, a laptop
  // microphone that rolls off the bass) makes the pitch method jump to the third harmonic, a
  // twelfth up, for a few frames. A short stretch that sits an octave, a twelfth or two octaves
  // above its neighbour is moved down again if the signal has energy at that lower pitch.
  const repaired = new Uint8Array(count);
  const bandMagnitude = (centre: number, hz: number) => {
    const n = 4096;
    const from = Math.max(0, Math.min(samples.length - n, centre - (n >> 1)));
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const x = samples[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
      const a = (2 * Math.PI * hz * i) / rate;
      re += x * Math.cos(a);
      im -= x * Math.sin(a);
    }
    return Math.hypot(re, im);
  };
  {
    interface Run {
      from: number;
      to: number;
      pitch: number;
    }
    const runs: Run[] = [];
    for (let i = 0; i < count; i++) {
      if (Number.isNaN(smooth[i])) continue;
      const open = runs[runs.length - 1];
      if (open && open.to === i - 1 && Math.abs(smooth[i] - smooth[i - 1]) < 0.8) open.to = i;
      else runs.push({ from: i, to: i, pitch: 0 });
    }
    for (const r of runs) r.pitch = median(Array.from(smooth.subarray(r.from, r.to + 1)));
    const maxGap = Math.round(0.03 / HOP_S);
    const steps = [12, 19.02, 24.04];
    for (let k = 0; k < runs.length; k++) {
      const r = runs[k];
      const length = r.to - r.from + 1;
      for (const other of [runs[k - 1], runs[k + 1]]) {
        if (!other || (other === runs[k - 1] ? r.from - other.to : other.from - r.to) > maxGap) continue;
        const jump = r.pitch - other.pitch;
        const which = steps.findIndex((st) => Math.abs(jump - st) < 0.8);
        if (which < 0 || length > (which === 0 ? Math.round(0.06 / HOP_S) : Math.round(0.16 / HOP_S))) continue;
        const down = steps[which];
        const middle = at((r.from + r.to) >> 1);
        const ratio = bandMagnitude(middle, 440 * 2 ** ((r.pitch - down - 69) / 12)) / Math.max(1e-12, bandMagnitude(middle, 440 * 2 ** ((r.pitch - 69) / 12)));
        if (ratio < 10 ** (-30 / 20)) continue;
        for (let i = r.from; i <= r.to; i++) {
          smooth[i] -= down;
          repaired[i] = 1;
        }
        r.pitch -= down;
        break;
      }
    }
  }

  // Segmentation.
  const notes: PlayedNote[] = [];
  const frames: OfflineFrame[] = Array.from({ length: count }, (_, i) => ({
    time: (options.start ?? 0) + at(i) / rate,
    db: db[i],
    midi: Number.isNaN(smooth[i]) ? undefined : smooth[i],
    clarity: clarity[i],
    attack: attack[i],
  }));
  const frameTime = (i: number) => (options.start ?? 0) + at(i) / rate;
  const covered = new Uint8Array(count);

  const closeNote = (from: number, to: number) => {
    // `from` and `to` are the first and the last frame of the note.
    if (to < from) return;
    const values: number[] = [];
    let peak = -Infinity;
    let clearSum = 0;
    let contestedFrames = 0;
    let repairedFrames = 0;
    for (let i = from; i <= to; i++) {
      peak = Math.max(peak, db[i]);
      if (Number.isNaN(smooth[i])) continue;
      values.push(smooth[i]);
      clearSum += clarity[i];
      contestedFrames += contested[i];
      repairedFrames += repaired[i];
    }
    if (!values.length) return;
    // The pitch of the steady part: the first quarter is the attack and the change over from the note before.
    const skip = Math.min(values.length - 1, Math.floor(values.length / 4));
    const core = values.slice(skip);
    const pitch = median(core.length ? core : values);
    // The start: a window centred on the first voiced frame already holds the attack, so the strike was a little before it.
    let start = frameTime(from) - 0.012;
    let sharp = false;
    // An attack within 40 ms before the first voiced frame is the real strike.
    for (let i = Math.max(0, from - Math.round(0.04 / HOP_S)); i <= from; i++) {
      if (attack[i] >= 6 && db[i] > gateDb - 6) {
        // The attack window is centred on the frame and reaches 6 ms ahead of it: the strike came a little later.
        start = frameTime(i) + 0.004;
        sharp = true;
        break;
      }
    }
    const end = frameTime(to) + HOP_S / 2;
    if (end - start < MIN_NOTE_S) return;
    const velocity = Math.max(1, Math.min(127, Math.round(20 + (peak + 40) * 3.57)));
    // How sure: clear frames, a length of some tens of milliseconds, a level well over the gate,
    // a steady pitch, and a path that stayed with the best candidate.
    const meanClarity = clearSum / values.length;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const spread = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
    const sure = clamp(
      (0.3 + 0.7 * clamp((meanClarity - 0.6) / 0.35)) *
        clamp((end - start) / 0.06, 0.35, 1) *
        clamp((peak - gateDb) / 12, 0.35, 1) *
        (1 - 0.6 * clamp(spread / 0.6)) *
        (1 - 0.7 * (contestedFrames / values.length)) *
        (1 - 0.6 * (repairedFrames / values.length)),
    );
    notes.push({ time: start, end, midi: pitch, velocity, sure: Math.round(sure * 100) / 100, timeSd: sharp ? 8 : 22 });
    for (let i = from; i <= to; i++) covered[i] = 1;
  };

  // Strikes: the first frame of an attack of at least `REPEAT_ATTACK_DB`, over the gate.
  const strike = new Uint8Array(count);
  for (let i = 1; i < count; i++) if (attack[i] >= REPEAT_ATTACK_DB && attack[i - 1] < REPEAT_ATTACK_DB && db[i] > gateDb - 6) strike[i] = 1;

  let first = -1; // first frame of the sounding note
  let last = -1; // last voiced frame
  let moved = 0; // frames in a row that differ from the note's pitch
  let movedAt = -1;
  let lastStrike = -1e9;
  for (let i = 0; i < count; i++) {
    const voiced = !Number.isNaN(smooth[i]);
    // The same pitch struck again (or a new one, before its pitch is clear): an attack inside a sounding note.
    if (first >= 0 && strike[i] && i > first + 2 && frameTime(i) - lastStrike > ATTACK_GAP_S) {
      closeNote(first, Math.min(last, i - 1));
      first = last = i;
      moved = 0;
      lastStrike = frameTime(i);
      continue;
    }
    if (!voiced) {
      // A hole of a few frames is a bumpy pitch estimate, a longer one the end of the note.
      if (first >= 0 && i - last > 3) {
        closeNote(first, last);
        first = last = -1;
        moved = 0;
      }
      continue;
    }
    if (first < 0) {
      first = last = i;
      moved = 0;
      lastStrike = frameTime(i);
      continue;
    }
    // Pitch of the note so far: the median of its recent frames.
    const recent: number[] = [];
    for (let k = i - 1; k >= first && recent.length < 6; k--) if (!Number.isNaN(smooth[k])) recent.push(smooth[k]);
    const here = recent.length ? median(recent) : smooth[i];
    if (Math.abs(smooth[i] - here) >= CHANGE_SEMITONES) {
      if (moved === 0) movedAt = i;
      moved++;
    } else {
      moved = 0;
    }
    if (moved >= CHANGE_FRAMES) {
      // The new note began at the first frame that moved.
      closeNote(first, movedAt - 1);
      first = movedAt;
      last = i;
      moved = 0;
      lastStrike = frameTime(movedAt);
    } else {
      last = i;
    }
  }
  if (first >= 0) closeNote(first, last);

  // Attacks that no note explains are hits (a clap, a slap, a knock on the body).
  for (let i = back; i < count - 1; i++) {
    if (attack[i] < 12 || attack[i] < attack[i - 1] || attack[i] < attack[i + 1]) continue;
    if (db[i] < gateDb + HIT_OVER_GATE_DB) continue;
    let near = false;
    for (let k = Math.max(0, i - 10); k <= Math.min(count - 1, i + 15); k++) if (covered[k]) near = true;
    if (near) continue;
    let end = i;
    while (end < count - 1 && db[end] > gateDb && end - i < Math.round(MAX_HIT_S / HOP_S)) end++;
    if (end - i >= Math.round(MAX_HIT_S / HOP_S)) continue;
    const peak = Math.max(...Array.from(db.subarray(i, end + 1)));
    notes.push({ time: frameTime(i), end: frameTime(end), velocity: Math.max(1, Math.min(127, Math.round(20 + (peak + 40) * 3.57))), sure: 0.4, timeSd: 10 });
    i += Math.round(ATTACK_GAP_S / HOP_S);
  }

  notes.sort((a, b) => a.time - b.time);
  // A short note that sits an octave, a twelfth or two octaves from its neighbour in time is often
  // the same sound heard on a harmonic: it is trusted less.
  const pitched = notes.filter((n) => n.midi !== undefined);
  pitched.forEach((n, k) => {
    const near = [pitched[k - 1], pitched[k + 1]].filter((o) => o && Math.abs(o.time - n.time) < 0.25);
    const odd = near.some((o) => [12, 19.02, 24.04].some((st) => Math.abs(Math.abs(n.midi! - o!.midi!) - st) < 0.7));
    if (odd && n.end - n.time < 0.15) n.sure = Math.round(((n.sure ?? 1) * 0.5) * 100) / 100;
  });
  return { notes, frames, gateDb };
}

/** The notes of a whole recording. */
export async function analyseOffline(samples: Float32Array, rate: number, options: OfflineOptions = {}): Promise<PlayedNote[]> {
  return (await analyseOfflineDetailed(samples, rate, options)).notes;
}
