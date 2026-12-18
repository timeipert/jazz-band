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
const PITCH_EVERY = 1024;
/** Below this level (dBFS) nothing is played. */
const GATE_DB = -50;
const MIN_HZ = 70;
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
export function yin(x: Float32Array, sampleRate: number, threshold = 0.15): { hz: number; clarity: number } | null {
  const tauMax = Math.min(Math.floor(sampleRate / MIN_HZ), (x.length >> 1) - 1);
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
  // Cumulative mean normalised difference.
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    d[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }
  let tau = -1;
  for (let t = tauMin; t < tauMax; t++) {
    if (d[t] < threshold) {
      while (t + 1 < tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;
  // A parabola through the dip gives a period between whole samples.
  const [a, b, c] = [d[tau - 1], d[tau], d[tau + 1]];
  const bend = a - 2 * b + c;
  const refined = bend > 1e-12 ? tau + (a - c) / (2 * bend) : tau;
  return { hz: sampleRate / refined, clarity: 1 - b };
}

interface Active {
  start: number;
  peak: number;
  values: number[];
  pitched: boolean;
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

  constructor(private readonly rate: number) {}

  push(block: Float32Array, time: number): void {
    if (this.total === 0) this.origin = time;
    for (let i = 0; i < block.length; i++) this.buffer[(this.total + i) % this.buffer.length] = block[i];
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
    const level = rms(this.slice(start, HOP));
    this.onLevel?.(toDb(level), time);
    const gate = 10 ** (GATE_DB / 20);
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
    this.active = { start: time, peak: level, values: [], pitched: false, other: [] };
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
    const found = db > GATE_DB ? yin(window, this.rate) : null;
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
      this.active = { start: t1 + 0.01, peak, values: [m1, m2], pitched: true, other: [] };
      this.lastOnset = t1;
    }
  }

  private finish(end: number) {
    const a = this.active;
    this.active = undefined;
    if (!a || end - a.start < 0.02) return;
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
