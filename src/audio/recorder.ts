// A short memory of the sound played during a take, to listen back to a passage. It lives
// in the memory of the page only: nothing is written to a file or sent anywhere, and it is
// dropped when the next take starts or the page closes. Samples are stored as 16-bit integers
// (about 100 kB per second); a take longer than `MAX_SECONDS` is recorded only up to that.
//
// Besides the samples it keeps, for each block, the song beat that sounded then, so a bar
// of the chart can be found in the recording even when the tempo changed or a loop ran.

export const MAX_SECONDS = 480;

/** The recording as plain arrays, for storing in the browser database. */
export interface StoredAudio {
  rate: number;
  samples: Int16Array;
  /** Pairs of numbers: the first sample of a block and the song beat at its start. */
  anchors: Float64Array;
}

interface Anchor {
  /** Index of the first sample of the block in the recording. */
  sample: number;
  /** Song beat (count-in negative) at the start of the block. */
  beat: number;
}

export class Recorder {
  private chunks: Int16Array[] = [];
  private anchors: Anchor[] = [];
  private total = 0;

  constructor(readonly rate: number) {}

  get seconds(): number {
    return this.total / this.rate;
  }

  /** Number of samples. */
  get length(): number {
    return this.total;
  }

  get empty(): boolean {
    return this.total === 0;
  }

  /**
   * Raises the whole recording so that its loudest sample reaches `target` (0 to 1), by at most
   * `maxGain`: a take recorded with the microphone turned down ends up as loud as one recorded
   * with it turned up. A recording that is already louder is left alone. Returns the gain used.
   */
  normalize(target = 0.7, maxGain = 16): number {
    let peak = 0;
    for (const chunk of this.chunks) for (const x of chunk) peak = Math.max(peak, Math.abs(x));
    if (peak === 0) return 1;
    const gain = Math.max(1, Math.min(maxGain, (target * 32767) / peak));
    if (gain === 1) return 1;
    for (const chunk of this.chunks) for (let i = 0; i < chunk.length; i++) chunk[i] = Math.round(chunk[i] * gain);
    return gain;
  }

  /** The recording as arrays that can be stored. */
  toStored(): StoredAudio {
    const samples = new Int16Array(this.total);
    this.chunks.forEach((chunk, i) => samples.set(chunk, this.anchors[i].sample));
    const anchors = new Float64Array(this.anchors.length * 2);
    this.anchors.forEach((a, i) => anchors.set([a.sample, a.beat], i * 2));
    return { rate: this.rate, samples, anchors };
  }

  static fromStored(data: StoredAudio): Recorder {
    const r = new Recorder(data.rate);
    const n = data.anchors.length / 2;
    for (let i = 0; i < n; i++) {
      const sample = data.anchors[i * 2];
      const end = i + 1 < n ? data.anchors[(i + 1) * 2] : data.samples.length;
      r.anchors.push({ sample, beat: data.anchors[i * 2 + 1] });
      r.chunks.push(data.samples.subarray(sample, end));
    }
    r.total = data.samples.length;
    return r;
  }

  /** Dropped samples free their memory. */
  clear(): void {
    this.chunks = [];
    this.anchors = [];
    this.total = 0;
  }

  /** Adds one block with the song beat at its start; `gain` is the boost that was applied to the signal. */
  push(block: Float32Array, beat: number, gain = 1): void {
    if (this.total + block.length > MAX_SECONDS * this.rate) return;
    const out = new Int16Array(block.length);
    for (let i = 0; i < block.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, block[i] * gain)) * 32767);
    this.anchors.push({ sample: this.total, beat });
    this.chunks.push(out);
    this.total += block.length;
  }

  /**
   * The sample at which a song beat sounds, searching from the anchor `after`. Returns the
   * sample and the index to continue from, or undefined if the beat is not in the recording.
   */
  sampleOf(beat: number, after = 0): { sample: number; index: number } | undefined {
    for (let i = Math.max(0, after); i < this.anchors.length; i++) {
      const a = this.anchors[i];
      const next = this.anchors[i + 1];
      const endBeat = next && next.sample === a.sample + this.chunks[i].length ? next.beat : undefined;
      if (beat < a.beat) continue;
      if (endBeat !== undefined && beat < endBeat) {
        const share = (beat - a.beat) / (endBeat - a.beat);
        return { sample: Math.round(a.sample + share * this.chunks[i].length), index: i };
      }
      // The last block of a stretch: extrapolate within it, at the pace of the block before.
      if (endBeat === undefined && i > 0) {
        const before = this.anchors[i - 1];
        const pace = (a.beat - before.beat) / Math.max(1, a.sample - before.sample);
        const sample = a.sample + (beat - a.beat) / pace;
        if (pace > 0 && sample < a.sample + this.chunks[i].length) return { sample: Math.round(sample), index: i };
      }
    }
    return undefined;
  }

  /** The song beat that sounds at a sample of the recording. */
  beatOf(sample: number): number | undefined {
    let lo = 0;
    let hi = this.anchors.length - 1;
    if (hi < 0 || sample < 0 || sample >= this.total) return undefined;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.anchors[mid].sample <= sample) lo = mid;
      else hi = mid - 1;
    }
    const a = this.anchors[lo];
    const next = this.anchors[lo + 1];
    if (!next || next.sample !== a.sample + this.chunks[lo].length) return a.beat;
    return a.beat + ((sample - a.sample) / this.chunks[lo].length) * (next.beat - a.beat);
  }

  /** The samples from `from` up to `to` as floating point numbers. */
  slice(from: number, to: number): Float32Array<ArrayBuffer> {
    const start = Math.max(0, from);
    const end = Math.min(this.total, to);
    const out = new Float32Array(new ArrayBuffer(Math.max(0, end - start) * 4));
    let at = 0;
    for (let i = 0; i < this.chunks.length && at < out.length; i++) {
      const first = this.anchors[i].sample;
      const chunk = this.chunks[i];
      if (first + chunk.length <= start || first >= end) continue;
      for (let k = Math.max(0, start - first); k < chunk.length && first + k < end; k++) out[at++] = chunk[k] / 32767;
    }
    return out;
  }
}
