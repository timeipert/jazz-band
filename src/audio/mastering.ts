// Master bus processing ("Mastering"): sub cleanup, Mid/Side stereo width,
// mix-bus glue compression, subtle tape warmth, tone tilt, and final limiter.

export interface MasteringSettings {
  preset: MasteringPreset;
  glue: number;       // 0..100 % bus compression amount
  tape: number;       // 0..100 % analog tape harmonic warmth
  warmth: number;     // -6..+6 dB low-shelf @ 110 Hz
  air: number;        // -6..+6 dB high-shelf @ 9.5 kHz
  width: number;      // 0..150 % M/S stereo width (100 = normal)
  room: number;       // 0..100 % stereo room mic early reflections
  drumPunch: number;  // 0..100 % drum bus punch & transient snap
}

export const MASTERING_PRESETS = {
  "funk-pump": {
    label: "Funk Pump (Dry & Tight)",
    values: { glue: 85, tape: 55, warmth: 1.8, air: 2.0, width: 92, room: 18, drumPunch: 92 },
  },
  "jazz-club": {
    label: "Jazz Club (Warm)",
    values: { glue: 52, tape: 44, warmth: 1.5, air: 1, width: 106, room: 42, drumPunch: 42 },
  },
  "studio-tape": {
    label: "Studio Tape",
    values: { glue: 66, tape: 70, warmth: 2.5, air: -0.5, width: 96, room: 28, drumPunch: 60 },
  },
  "modern-punch": {
    label: "Modern Punch",
    values: { glue: 76, tape: 35, warmth: 1.2, air: 2.2, width: 112, room: 24, drumPunch: 88 },
  },
  transparent: {
    label: "Transparent",
    values: { glue: 0, tape: 0, warmth: 0, air: 0, width: 100, room: 12, drumPunch: 0 },
  },
} as const;
export type MasteringPreset = keyof typeof MASTERING_PRESETS;

export function defaultMastering(): MasteringSettings {
  return {
    preset: "jazz-club",
    ...MASTERING_PRESETS["jazz-club"].values,
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function normalizeMastering(raw: unknown): MasteringSettings {
  const base = defaultMastering();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<MasteringSettings>;
  return {
    preset: r.preset && r.preset in MASTERING_PRESETS ? r.preset : base.preset,
    glue: typeof r.glue === "number" ? clamp(r.glue, 0, 100) : base.glue,
    tape: typeof r.tape === "number" ? clamp(r.tape, 0, 100) : base.tape,
    warmth: typeof r.warmth === "number" ? clamp(r.warmth, -6, 6) : base.warmth,
    air: typeof r.air === "number" ? clamp(r.air, -6, 6) : base.air,
    width: typeof r.width === "number" ? clamp(r.width, 0, 150) : base.width,
    room: typeof r.room === "number" ? clamp(r.room, 0, 100) : base.room,
    drumPunch: typeof r.drumPunch === "number" ? clamp(r.drumPunch, 0, 100) : base.drumPunch,
  };
}

function makeTapeCurve(amountPct: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const drive = 1 + (amountPct / 100) * 1.9;
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    // Gentle symmetric tape hysteresis + tiny 2nd-harmonic bias (0.025).
    curve[i] = amountPct <= 0 ? x : (Math.tanh((x + 0.025) * drive) - Math.tanh(0.025 * drive)) / norm;
  }
  return curve;
}

export class MasteringChain {
  readonly input: GainNode;
  readonly output: DynamicsCompressorNode;

  private readonly sideGain: GainNode;
  private readonly glueComp: DynamicsCompressorNode;
  private readonly glueMakeup: GainNode;
  private readonly tapePre: GainNode;
  private readonly tapeShaper: WaveShaperNode;
  private readonly tapePost: GainNode;
  private readonly warmthEq: BiquadFilterNode;
  private readonly airEq: BiquadFilterNode;

  constructor(private readonly ctx: AudioContext, destination: AudioNode, initial: MasteringSettings) {
    this.input = ctx.createGain();

    // 1. Sub-rumble filter (clears <30 Hz before compression so bass/kick headroom stays clean).
    const subCut = ctx.createBiquadFilter();
    subCut.type = "highpass";
    subCut.frequency.value = 30;
    subCut.Q.value = 0.7;

    // 2. Unity-gain M/S stereo width matrix (L/R -> M=(L+R)/2, S=(L-R)/2 -> L=M+w*S, R=M-w*S).
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    const mid = ctx.createGain();
    const lToMid = ctx.createGain();
    const rToMid = ctx.createGain();
    lToMid.gain.value = 0.5;
    rToMid.gain.value = 0.5;

    const sideSum = ctx.createGain();
    const lToSide = ctx.createGain();
    const rToSideInv = ctx.createGain();
    lToSide.gain.value = 0.5;
    rToSideInv.gain.value = -0.5;
    this.sideGain = ctx.createGain();
    const sideInv = ctx.createGain();
    sideInv.gain.value = -1;

    splitter.connect(lToMid, 0).connect(mid);
    splitter.connect(rToMid, 1).connect(mid);
    mid.connect(merger, 0, 0);
    mid.connect(merger, 0, 1);

    splitter.connect(lToSide, 0).connect(sideSum);
    splitter.connect(rToSideInv, 1).connect(sideSum);
    sideSum.connect(this.sideGain);
    this.sideGain.connect(merger, 0, 0);
    this.sideGain.connect(sideInv).connect(merger, 0, 1);

    // 3. Bus Glue Compressor (gentle slow attack lets drum transients breathe while gluing mix).
    this.glueComp = ctx.createDynamicsCompressor();
    this.glueComp.attack.value = 0.022;
    this.glueComp.release.value = 0.18;
    this.glueComp.knee.value = 8;
    this.glueMakeup = ctx.createGain();

    // 4. Analog Tape Harmonics.
    this.tapePre = ctx.createGain();
    this.tapeShaper = ctx.createWaveShaper();
    this.tapeShaper.oversample = "2x";
    this.tapePost = ctx.createGain();

    // 5. Mastering Tilt EQ (Warmth & Air).
    this.warmthEq = ctx.createBiquadFilter();
    this.warmthEq.type = "lowshelf";
    this.warmthEq.frequency.value = 110;

    this.airEq = ctx.createBiquadFilter();
    this.airEq.type = "highshelf";
    this.airEq.frequency.value = 9500;

    // 6. Final Transparent Peak Safety Limiter.
    this.output = ctx.createDynamicsCompressor();
    this.output.threshold.value = -1.2;
    this.output.ratio.value = 20;
    this.output.knee.value = 2;
    this.output.attack.value = 0.001;
    this.output.release.value = 0.08;

    this.input
      .connect(subCut)
      .connect(splitter);
    merger
      .connect(this.glueComp)
      .connect(this.glueMakeup)
      .connect(this.tapePre)
      .connect(this.tapeShaper)
      .connect(this.tapePost)
      .connect(this.warmthEq)
      .connect(this.airEq)
      .connect(this.output)
      .connect(destination);

    this.apply(initial);
  }

  apply(settings: MasteringSettings): void {
    const now = this.ctx.currentTime;
    const ramp = (p: AudioParam, val: number) => p.setTargetAtTime(val, now, 0.015);

    ramp(this.sideGain.gain, settings.width / 100);

    const g = settings.glue / 100;
    ramp(this.glueComp.threshold, g <= 0.01 ? 0 : -10 - g * 18); // 0 to -28 dB
    ramp(this.glueComp.ratio, g <= 0.01 ? 1 : 1.6 + g * 3.4);   // 1:1 to 5.0:1
    ramp(this.glueComp.release, 0.22 - g * 0.12);               // tighter pumping release at high glue
    ramp(this.glueMakeup.gain, 1 + g * 0.34);

    const t = settings.tape / 100;
    this.tapeShaper.curve = makeTapeCurve(settings.tape);
    const tapeGain = 1 + t * 0.35;
    ramp(this.tapePre.gain, tapeGain);
    ramp(this.tapePost.gain, 1 / Math.sqrt(tapeGain));

    ramp(this.warmthEq.gain, settings.warmth);
    ramp(this.airEq.gain, settings.air);
  }
}
