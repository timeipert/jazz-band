// What the player plays, found in audio (docs/listening-band-plan.md, step 1).
// Pure functions and a small state machine; they take samples and return notes, so
// they are tested with synthetic audio and need no microphone.
//
// - Level: the energy of every 256 samples (about 6 ms).
// - Onset: the energy rises to 2.5 times the lowest of the last six hops, above a gate.
// - Pitch: the YIN method (de Cheveigné and Kawahara, 2002) on 2048 samples, every 1024
//   samples. It finds the fundamental of one melodic line; chords are not handled.
// - A note is a stretch with a steady pitch; a new pitch for two estimates in a row
//   starts a new note (legato). A hit without a steady pitch is an unpitched note
//   (a clap, a percussive sound): it has a time but no `midi`.

/** One note or hit of the player; times in seconds on the clock of the audio context. */
export interface PlayedNote {
  time: number;
  end: number;
  /** Pitch as a MIDI note number with decimals (60 = middle C); absent for an unpitched hit. */
  midi?: number;
  /** 1 to 127, from the peak level. */
  velocity: number;
  /** How sure the analysis is about the note, 0 to 1 (offline analysis only; absent means sure). */
  sure?: number;
  /** How far the start time may be off, in milliseconds (offline analysis only). */
  timeSd?: number;
}

/** One pitch estimate, for live displays. */
export interface Frame {
  time: number;
  /** Level of the window in dB below full scale (negative). */
  db: number;
  midi?: number;
  hz?: number;
  clarity: number;
}

export const HOP = 256;
const WINDOW = 2048;
/**
 * The level is measured over at least a hop and at most this many samples: a low note
 * (82 Hz has a period of 540 samples) would ripple in a single hop and look like many strikes.
 */
const LEVEL_WINDOW = 1024;
const PITCH_EVERY = 1024;
/** Below this level (dBFS, after the boost) nothing is played; in a noisy room the gate rises, see `NoteTracker.gateDb`. */
const GATE_DB = -50;
/** The gate follows the noise floor at this distance, up to `GATE_DB + MAX_RISE`. */
const FLOOR_MARGIN = 14;
const MAX_RISE = 16;
/** The noise floor is the quietest hop of the last eight buckets of 64 hops (about 3 s). */
const BUCKET_HOPS = 64;
const BUCKETS = 8;
/** Down to the low E of a bass guitar (41 Hz) is not reached; 50 Hz covers a baritone voice and low horns. */
const MIN_HZ = 50;
/** Below this pitch a window of 4096 samples is tried, since a low note needs more periods. */
const LOW_HZ = 130;
const LONG_WINDOW = 4096;
/** An unpitched hit must stand this far over the gate to count; faint clicks and rustling are not hits. */
const HIT_OVER_GATE_DB = 12;
const MAX_HIT_S = 0.3;
const MIN_NOTE_S = 0.05;
const MAX_HZ = 1200;

const toDb = (rms: number) => 20 * Math.log10(rms + 1e-9);
export const midiOf = (hz: number) => 69 + 12 * Math.log2(hz / 440);
export const hzOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
/** "A4" for 69; with `cents` the distance to the nearest note, for example "A4 +12". */
export function noteName(midi: number, cents = false): string {
  const near = Math.round(midi);
  const name = `${NAMES[((near % 12) + 12) % 12]}${Math.floor(near / 12) - 1}`;
  const off = Math.round((midi - near) * 100);
  return cents ? `${name} ${off >= 0 ? "+" : "−"}${Math.abs(off)}` : name;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function rms(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

/**
 * Fundamental frequency of one melodic line by the YIN method: the difference of the
 * signal with itself shifted by a lag, normalised by its running mean; the first deep
 * dip is the period. Returns null where there is no clear period (noise, silence).
 * `clarity` is 1 for a perfectly periodic signal.
 */
export function yin(x: Float32Array, sampleRate: number, threshold = 0.15, minHz = MIN_HZ): { hz: number; clarity: number } | null {
  const { d, tauMin, tauMax } = yinCurve(x, sampleRate, minHz);
  let tau = -1;
  for (let t = tauMin; t < tauMax; t++) {
    if (d[t] < threshold) {
      while (t + 1 < tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;
  return { hz: sampleRate / refine(d, tau), clarity: 1 - d[tau] };
}

/** The cumulative mean normalised difference of YIN: a dip at a lag means the signal repeats after it. */
function yinCurve(x: Float32Array, sampleRate: number, minHz: number) {
  const tauMax = Math.min(Math.floor(sampleRate / minHz), (x.length >> 1) - 1);
  const tauMin = Math.max(2, Math.floor(sampleRate / MAX_HZ));
  const span = x.length - tauMax;
  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let j = 0; j < span; j++) {
      const diff = x[j] - x[j + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    d[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }
  return { d, tauMin, tauMax };
}

/** A parabola through the dip gives a period between whole samples. */
function refine(d: Float32Array, tau: number): number {
  const [a, b, c] = [d[tau - 1], d[tau], d[tau + 1]];
  const bend = a - 2 * b + c;
  return bend > 1e-12 ? tau + (a - c) / (2 * bend) : tau;
}

/** Clearest first; of two about equally clear dips the higher pitch (the shorter period) first. */
export const byClarity = (a: { hz: number; clarity: number }, b: { hz: number; clarity: number }) => (Math.abs(a.clarity - b.clarity) < 0.02 ? b.hz - a.hz : b.clarity - a.clarity);

/**
 * All the pitches a window might have, best first: every dip of the YIN curve under
 * `threshold`, up to `limit` of them. A note with a strong third harmonic has a dip at the
 * harmonic and at the fundamental; choosing between them is left to the caller, which can
 * look at the neighbouring windows.
 */
export function yinCandidates(x: Float32Array, sampleRate: number, minHz = MIN_HZ, threshold = 0.4, limit = 6): { hz: number; clarity: number }[] {
  const { d, tauMin, tauMax } = yinCurve(x, sampleRate, minHz);
  const found: { tau: number; value: number }[] = [];
  for (let t = Math.max(tauMin, 2); t < tauMax; t++) {
    if (d[t] < threshold && d[t] <= d[t - 1] && d[t] < d[t + 1]) found.push({ tau: t, value: d[t] });
  }
  return found
    .map(({ tau, value }) => ({ hz: sampleRate / refine(d, tau), clarity: 1 - value }))
    .sort(byClarity)
    .slice(0, limit);
}

/**
 * Level control for the microphone: a boost in dB that brings the loud parts of the
 * playing to `TARGET_DB`, but never so far that the noise floor of the room passes
 * `NOISE_CEILING_DB`, never above `MAX_BOOST_DB` and never below `MIN_BOOST_DB` (a signal that is
 * too loud is lowered; one that already clipped in the microphone cannot be repaired). It follows slowly (up 4 dB/s, down
 * 12 dB/s), so the level inside one note does not wobble. Feed it the level of every hop
 * measured before the boost.
 */
export class AutoGain {
  static readonly TARGET_DB = -14;
  static readonly NOISE_CEILING_DB = -48;
  static readonly MAX_BOOST_DB = 36;
  static readonly MIN_BOOST_DB = -24;
  /** The boost in dB. */
  gainDb = 0;
  /** A fixed boost in dB chosen by the player; undefined for the automatic one. */
  manual?: number;
  /** The noise floor before the boost, in dB; undefined before the first second. */
  floorDb?: number;
  private peak = -120;
  private mins: number[] = [];
  private bucketMin = 0;
  private bucketHops = 0;

  push(rawDb: number, dt: number): number {
    // Noise floor: the quietest hop of the last seconds.
    this.bucketMin = this.bucketHops === 0 ? rawDb : Math.min(this.bucketMin, rawDb);
    if (++this.bucketHops === BUCKET_HOPS) {
      this.mins.push(this.bucketMin);
      if (this.mins.length > BUCKETS) this.mins.shift();
      this.bucketHops = 0;
    }
    if (this.mins.length) this.floorDb = Math.min(...this.mins, this.bucketHops ? this.bucketMin : Infinity);
    // Loud parts: a peak that falls slowly.
    this.peak = Math.max(rawDb, this.peak - 1.5 * dt);
    if (this.manual !== undefined) return (this.gainDb = this.manual);
    if (this.floorDb === undefined) return this.gainDb;
    const loud = Math.max(this.peak, this.floorDb + 20);
    const wanted = Math.max(AutoGain.MIN_BOOST_DB, Math.min(AutoGain.TARGET_DB - loud, AutoGain.NOISE_CEILING_DB - this.floorDb, AutoGain.MAX_BOOST_DB));
    const step = (wanted > this.gainDb ? 4 : 12) * dt;
    this.gainDb += Math.max(-step, Math.min(step, wanted - this.gainDb));
    return this.gainDb;
  }
}

interface Active {
  start: number;
  peak: number;
  values: number[];
  pitched: boolean;
  /** The gate (dB) when the note began. */
  gateDb: number;
  /** Estimates that disagree with the current pitch, as [midi, time of the window]. */
  other: [number, number][];
}

/**
 * Turns a stream of samples into played notes. Feed it blocks in order with the time of
 * the first sample of each block; times of notes are on that clock.
 */
export class NoteTracker {
  /** A finished note. */
  onNote?: (note: PlayedNote) => void;
  /** A pitch estimate of the sounding window. */
  onFrame?: (frame: Frame) => void;
  /** The level of every hop, in dB below full scale. */
  onLevel?: (db: number, time: number) => void;

  private readonly buffer = new Float32Array(8192);
  private total = 0;
  private done = 0;
  private origin = 0;
  private recent: number[] = [];
  private active?: Active;
  private lastOnset = -1;
  private quiet = 0;
  private quietSince = 0;
  private lastTime = 0;
  private mins: number[] = [];
  private bucketMin = 0;
  private bucketHops = 0;

  /** Linear boost applied to the samples that follow; levels and the gate refer to the boosted signal. */
  gain = 1;

  constructor(private readonly rate: number) {}

  /**
   * The level below which nothing is played, in dB: the fixed gate, raised to 10 dB over the
   * noise floor of the last seconds (fan, street, hiss), up to 12 dB over the fixed gate.
   */
  get gateDb(): number {
    const floor = Math.min(...this.mins, this.bucketHops ? this.bucketMin : Infinity);
    return Math.min(GATE_DB + MAX_RISE, Math.max(GATE_DB, floor + FLOOR_MARGIN));
  }

  push(block: Float32Array, time: number): void {
    if (this.total === 0) this.origin = time;
    for (let i = 0; i < block.length; i++) this.buffer[(this.total + i) % this.buffer.length] = block[i] * this.gain;
    this.total += block.length;
    while (this.done + HOP <= this.total) {
      this.hop(this.done);
      this.done += HOP;
    }
  }

  /** Ends a sounding note, for the end of a stream. */
  flush(): void {
    if (this.active) this.finish(this.lastTime);
  }

  /** The note that sounds now, if any. */
  get sounding(): { time: number; midi?: number } | undefined {
    const a = this.active;
    return a && { time: a.start, midi: a.pitched ? median(a.values) : undefined };
  }

  private at(sample: number) {
    return this.origin + sample / this.rate;
  }

  private slice(from: number, length: number): Float32Array {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.buffer[(from + i) % this.buffer.length];
    return out;
  }

  private hop(start: number) {
    const time = this.at(start);
    this.lastTime = time + HOP / this.rate;
    // While a pitched note sounds, the window spans about one and a half periods of it; otherwise the longest.
    const a = this.active;
    const hz = a?.pitched ? hzOf(median(a.values.slice(-5))) : undefined;
    const span = hz ? Math.max(HOP, Math.min(LEVEL_WINDOW, Math.round((1.5 * this.rate) / hz))) : LEVEL_WINDOW;
    const from = Math.max(0, start + HOP - span);
    const level = rms(this.slice(from, start + HOP - from));
    const db = toDb(level);
    this.bucketMin = this.bucketHops === 0 ? db : Math.min(this.bucketMin, db);
    if (++this.bucketHops === BUCKET_HOPS) {
      this.mins.push(this.bucketMin);
      if (this.mins.length > BUCKETS) this.mins.shift();
      this.bucketHops = 0;
    }
    this.onLevel?.(db, time);
    const gateDb = this.gateDb;
    const gate = 10 ** (gateDb / 20);
    const base = this.recent.length ? Math.min(...this.recent) : 0;
    const rises = level > gate && level > 2.5 * Math.max(base, gate / 2) && time - this.lastOnset > 0.06;

    if (!this.active) {
      if (rises) this.begin(time, level);
    } else {
      const a = this.active;
      a.peak = Math.max(a.peak, level);
      if (rises && level > 1.5 * base) {
        // A new strike while a note sounds.
        this.finish(time);
        this.begin(time, level);
      } else if (level < Math.max(gate, a.peak * 0.08)) {
        if (this.quiet++ === 0) this.quietSince = time;
        if (this.quiet >= 5) this.finish(this.quietSince);
      } else {
        this.quiet = 0;
      }
    }
    this.recent.push(level);
    if (this.recent.length > 6) this.recent.shift();

    // Pitch every fourth hop, once a whole window lies inside the note.
    if (this.active && (start + HOP) % PITCH_EVERY === 0 && start + HOP >= WINDOW) this.pitch(start + HOP - WINDOW);
  }

  private begin(time: number, level: number) {
    this.active = { start: time, peak: level, values: [], pitched: false, gateDb: this.gateDb, other: [] };
    this.lastOnset = time;
    this.quiet = 0;
  }

  private pitch(from: number) {
    const a = this.active!;
    const time = this.at(from);
    // The window must not reach back before the strike: its attack is noise.
    if (time < a.start - 1e-6) return;
    const window = this.slice(from, WINDOW);
    const db = toDb(rms(window));
    let found = db > this.gateDb ? yin(window, this.rate) : null;
    // A low note has few periods in a short window: a longer one, when it lies inside the note, is more reliable.
    if (db > this.gateDb && (!found || found.hz < LOW_HZ) && from >= LONG_WINDOW - WINDOW && this.at(from - (LONG_WINDOW - WINDOW)) >= a.start - 1e-6) {
      const longer = yin(this.slice(from - (LONG_WINDOW - WINDOW), LONG_WINDOW), this.rate);
      if (longer && (!found || longer.clarity >= found.clarity - 0.05)) found = longer;
    }
    const midi = found && found.clarity >= 0.75 ? midiOf(found.hz) : undefined;
    this.onFrame?.({ time, db, midi, hz: midi === undefined ? undefined : found!.hz, clarity: found?.clarity ?? 0 });
    if (midi === undefined) return;

    if (!a.pitched) {
      const last = a.values[a.values.length - 1];
      a.values.push(midi);
      if (last !== undefined && Math.abs(last - midi) < 0.6) a.pitched = true;
      else a.values = [midi];
      return;
    }
    const current = median(a.values.slice(-5));
    if (Math.abs(midi - current) <= 0.75) {
      a.values.push(midi);
      a.other = [];
      return;
    }
    // A different pitch twice in a row, within a semitone of each other, is a new note.
    const [prevMidi] = a.other[a.other.length - 1] ?? [];
    a.other = prevMidi !== undefined && Math.abs(prevMidi - midi) < 0.6 ? [...a.other, [midi, time]] : [[midi, time]];
    if (a.other.length >= 2) {
      const [[m1, t1], [m2]] = a.other;
      const peak = a.peak;
      this.finish(t1 + 0.01);
      this.active = { start: t1 + 0.01, peak, values: [m1, m2], pitched: true, gateDb: a.gateDb, other: [] };
      this.lastOnset = t1;
    }
  }

  private finish(end: number) {
    const a = this.active;
    this.active = undefined;
    if (!a || end - a.start < (a.pitched ? MIN_NOTE_S : 0.02)) return;
    // Rustling and clicks: a sound without a pitch counts only if it is short and clearly over the gate.
    if (!a.pitched && (end - a.start > MAX_HIT_S || toDb(a.peak) < a.gateDb + HIT_OVER_GATE_DB)) return;
    const velocity = Math.max(1, Math.min(127, Math.round(20 + (toDb(a.peak) + 40) * 3.57)));
    this.onNote?.({ time: a.start, end, midi: a.pitched ? median(a.values) : undefined, velocity });
  }
}

/** The notes in a whole buffer; the same code as the live tracker. */
export function analyse(samples: Float32Array, sampleRate: number, start = 0): PlayedNote[] {
  const notes: PlayedNote[] = [];
  const tracker = new NoteTracker(sampleRate);
  tracker.onNote = (n) => notes.push(n);
  for (let i = 0; i < samples.length; i += 512) tracker.push(samples.subarray(i, i + 512), start + i / sampleRate);
  // Silence at the end closes the last note.
  tracker.push(new Float32Array(HOP * 8), start + samples.length / sampleRate);
  tracker.flush();
  return notes;
}

/**
 * How far a player plays from known click times, when playing along with what is heard:
 * the median of the signed distance from each click to the nearest onset within `window`
 * seconds. Positive means late. Includes the delay of the headphones, which is the point:
 * Bluetooth adds 150 to 300 ms that the browser rarely reports. Undefined if fewer than
 * half of the clicks were answered.
 */
export function beatOffset(clicks: number[], onsets: number[], window = 0.35): number | undefined {
  const offsets = clicks.flatMap((click) => {
    const near = onsets.filter((o) => Math.abs(o - click) <= window).sort((a, b) => Math.abs(a - click) - Math.abs(b - click))[0];
    return near === undefined ? [] : [near - click];
  });
  return offsets.length >= Math.ceil(clicks.length / 2) ? median(offsets) : undefined;
}

/**
 * The delay between known click times and the onsets heard for them: the median over
 * all clicks that were heard within `window` seconds. Undefined if none was heard.
 */
export function clickDelay(clicks: number[], onsets: number[], window = 0.5): number | undefined {
  const delays = clicks.flatMap((click) => {
    const heard = onsets.find((o) => o >= click - 0.01 && o <= click + window);
    return heard === undefined ? [] : [heard - click];
  });
  return delays.length >= Math.ceil(clicks.length / 2) ? median(delays) : undefined;
}
