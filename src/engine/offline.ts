// A second, more careful analysis of a finished recording (docs/listening-band-plan.md).
//
// The live tracker (heard.ts) must answer while the player plays: it sees only the past and
// waits for a note to be confirmed. A recording that is already complete has no such limit, so
// this analysis may look ahead and behind. It is meant for fast runs, where a note lasts
// 60 to 120 ms and the live tracker, which needs about 90 ms to confirm a note, loses some.
//
// Steps:
//  1. Frames every `HOP_S` seconds. For each frame a window centred on it gives the level (dB),
//     the pitch (YIN, heard.ts) and an attack strength: the rise of the energy of the signal's
//     first difference (a high-pass, so the attack of a pluck or a tongued note shows, and the
//     slow swing of a low note does not).
//  2. The gate follows the quietest stretch of the whole recording, not of the last seconds.
//  3. The pitch track is smoothed with a median filter (removes single octave jumps).
//  4. A note starts where a voiced stretch starts, where the pitch moves by more than 0.65
//     semitones and stays there, or where an attack falls inside a sounding note (the same pitch
//     struck again). It ends where the voice stops. Its pitch is the median over its steady part.
//  5. Attacks without any pitch become unpitched hits.
//
// Pure functions: samples in, notes out. Times are seconds from the first sample, plus `start`.

import { rms, yin, type PlayedNote } from "./heard";

/** Distance between two frames. */
export const HOP_S = 0.004;
/** The pitch window: about 21 ms at 48 kHz; a faster note needs a shorter one, a lower note a longer one. */
const WINDOW_S = 0.0213;
const LONG_WINDOW_S = 0.0427;
const SHORT_WINDOW_S = 0.0107;
/** Pitch estimates below this clarity (1 = a perfectly periodic sound) count as no pitch. */
const MIN_CLARITY = 0.7;
/** A note must be at least this long (seconds). */
const MIN_NOTE_S = 0.03;
/** The gate stands this far (dB) above the quietest stretch of the recording. */
const GATE_MARGIN_DB = 12;
const GATE_MIN_DB = -62;
const GATE_MAX_DB = -34;
/** A move of the pitch of at least this many semitones that holds for `CHANGE_FRAMES` frames starts a new note. */
const CHANGE_SEMITONES = 0.65;
const CHANGE_FRAMES = 3;
/** An attack of at least this many dB inside a sounding note starts a new note of the same pitch. */
const REPEAT_ATTACK_DB = 7;
/** The least time between two attacks (seconds). */
const ATTACK_GAP_S = 0.035;
/** An unpitched hit must be this many dB over the gate and shorter than `MAX_HIT_S`. */
const HIT_OVER_GATE_DB = 12;
const MAX_HIT_S = 0.3;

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

const toDb = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));
const midiOfHz = (hz: number) => 69 + 12 * Math.log2(hz / 440);

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** Lets the page breathe: the work runs in slices of a few milliseconds. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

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
  const pow2 = (s: number) => 1 << Math.round(Math.log2(s * rate));
  const windowLength = pow2(WINDOW_S);
  const longLength = pow2(LONG_WINDOW_S);
  const shortLength = pow2(SHORT_WINDOW_S);

  // Pass 1: level and attack energy of every frame (cheap).
  const db = new Float32Array(count);
  const hf = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const c = at(i);
    db[i] = toDb(rms(centred(c, windowLength)));
    hf[i] = toDb(rms(centred(c, 128, diff)));
  }

  // The gate from the quietest stretch of the whole recording: the 8th percentile of the levels.
  const sorted = Array.from(db).sort((a, b) => a - b);
  const floor = sorted.length ? sorted[Math.floor(sorted.length * 0.08)] : GATE_MIN_DB;
  const gateDb = Math.min(GATE_MAX_DB, Math.max(GATE_MIN_DB, floor + GATE_MARGIN_DB));

  // Attack: how far the high-passed energy now stands over the quietest of the 20 ms before.
  const attack = new Float32Array(count);
  const back = Math.max(2, Math.round(0.02 / HOP_S));
  for (let i = back; i < count; i++) {
    let low = Infinity;
    for (let k = 1; k <= back; k++) low = Math.min(low, hf[i - k]);
    attack[i] = Math.max(0, hf[i] - low);
  }

  // Pass 2: pitch of the frames over the gate.
  const midi = new Float32Array(count).fill(NaN);
  const clarity = new Float32Array(count);
  let previousHz = 0;
  let sliceStart = performance.now();
  for (let i = 0; i < count; i++) {
    if (db[i] < gateDb) {
      previousHz = 0;
      continue;
    }
    const c = at(i);
    // A high note needs only a short window, a low one a long window.
    let found = yin(centred(c, previousHz > 330 ? shortLength : windowLength), rate);
    if (!found || found.clarity < MIN_CLARITY || found.hz < 140) {
      const longer = yin(centred(c, longLength), rate);
      if (longer && (!found || longer.clarity > found.clarity)) found = longer;
    }
    if (found && found.clarity >= MIN_CLARITY) {
      midi[i] = midiOfHz(found.hz);
      clarity[i] = found.clarity;
      previousHz = found.hz;
    } else {
      previousHz = 0;
    }
    if (performance.now() - sliceStart > 12) {
      options.progress?.(i / count);
      await breathe();
      sliceStart = performance.now();
    }
  }
  options.progress?.(1);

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
    for (let i = from; i <= to; i++) {
      peak = Math.max(peak, db[i]);
      if (!Number.isNaN(smooth[i])) values.push(smooth[i]);
    }
    if (!values.length) return;
    // The pitch of the steady part: the first quarter is the attack and the change over from the note before.
    const skip = Math.min(values.length - 1, Math.floor(values.length / 4));
    const core = values.slice(skip);
    const pitch = median(core.length ? core : values);
    // The start: a window centred on the first voiced frame already holds the attack, so the strike was a little before it.
    let start = frameTime(from) - (windowLength / rate) / 3;
    // An attack within 40 ms before the first voiced frame is the real strike.
    for (let i = Math.max(0, from - Math.round(0.04 / HOP_S)); i <= from; i++) {
      if (attack[i] >= 6 && db[i] > gateDb - 6) {
        start = frameTime(i);
        break;
      }
    }
    const end = frameTime(to) + HOP_S / 2;
    if (end - start < MIN_NOTE_S) return;
    const velocity = Math.max(1, Math.min(127, Math.round(20 + (peak + 40) * 3.57)));
    notes.push({ time: start, end, midi: pitch, velocity });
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
    notes.push({ time: frameTime(i), end: frameTime(end), velocity: Math.max(1, Math.min(127, Math.round(20 + (peak + 40) * 3.57))) });
    i += Math.round(ATTACK_GAP_S / HOP_S);
  }

  notes.sort((a, b) => a.time - b.time);
  return { notes, frames, gateDb };
}

/** The notes of a whole recording. */
export async function analyseOffline(samples: Float32Array, rate: number, options: OfflineOptions = {}): Promise<PlayedNote[]> {
  return (await analyseOfflineDetailed(samples, rate, options)).notes;
}
