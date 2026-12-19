// Ampeg B-15 / Studio DI electric bass conditioning chain:
// Shapes GM bass soundfonts with warm low-mid punch, soft tube saturation,
// a 1×15 cabinet lowpass (taming digital fizz), per-note velocity-to-LPF pluck
// brightness, and a subtle left-hand finger-mute thump transient.

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Computes the initial pluck lowpass cutoff (Hz) from MIDI velocity and ghost flag. */
export function bassPluckCutoffHz(velocity: number, ghost: boolean, jitter = 1): number {
  if (ghost) return clamp((680 + (clamp(velocity, 1, 66) / 66) * 260) * jitter, 520, 1050);
  const norm = clamp((velocity - 55) / 60, 0, 1);
  return clamp((1150 + norm * 2050) * jitter, 900, 3400);
}

/** Warm asymmetric tube-diode saturation curve for Ampeg B-15 style bass heft. */
function makeTubeCurve(amount = 0.24, length = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(length * 4));
  const drive = 1 + amount * 3.2;
  for (let i = 0; i < length; i++) {
    const x = (i * 2) / (length - 1) - 1;
    // Slight even-harmonic asymmetry gives round analog tube weight.
    const biased = x + 0.04 * amount * (1 - x * x);
    curve[i] = Math.tanh(biased * drive) / Math.tanh(drive);
  }
  return curve;
}

export class ElectricBassRig {
  readonly input: GainNode;
  private readonly context: AudioContext;
  private readonly dynamicLpf: BiquadFilterNode;
  private readonly cabLpf: BiquadFilterNode;

  constructor(context: AudioContext, destination: AudioNode) {
    this.context = context;
    this.input = context.createGain();

    const hp = context.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 42;
    hp.Q.value = 0.75;

    const lowPunch = context.createBiquadFilter();
    lowPunch.type = "peaking";
    lowPunch.frequency.value = 105;
    lowPunch.Q.value = 1.0;
    lowPunch.gain.value = 3.2;

    const boxCut = context.createBiquadFilter();
    boxCut.type = "peaking";
    boxCut.frequency.value = 280;
    boxCut.Q.value = 1.2;
    boxCut.gain.value = -2.4;

    const growl = context.createBiquadFilter();
    growl.type = "peaking";
    growl.frequency.value = 780;
    growl.Q.value = 1.1;
    growl.gain.value = 2.0;

    const tube = context.createWaveShaper();
    tube.curve = makeTubeCurve(0.24);
    tube.oversample = "2x";

    this.dynamicLpf = context.createBiquadFilter();
    this.dynamicLpf.type = "lowpass";
    this.dynamicLpf.frequency.value = 2200;
    this.dynamicLpf.Q.value = 0.85;

    // 1×15 cabinet roll-off strips harsh 90s GM soundfont high-end fizz.
    this.cabLpf = context.createBiquadFilter();
    this.cabLpf.type = "lowpass";
    this.cabLpf.frequency.value = 3100;
    this.cabLpf.Q.value = 0.75;

    const makeup = context.createGain();
    makeup.gain.value = 1.08;

    this.input
      .connect(hp)
      .connect(lowPunch)
      .connect(boxCut)
      .connect(growl)
      .connect(tube)
      .connect(this.dynamicLpf)
      .connect(this.cabLpf)
      .connect(makeup)
      .connect(destination);
  }

  /**
   * Shapes an incoming bass note with dynamic velocity-to-brightness filtering,
   * subtle anti-machine-gun spectral variation, and a tight finger-mute thump transient.
   */
  shapeNote(time: number, velocity: number, duration: number, ghost: boolean): void {
    const start = Math.max(this.context.currentTime, time);
    const norm = clamp((velocity - 55) / 60, 0, 1);
    const jitter = 0.92 + ((Math.round(time * 997) % 17) / 100);
    const attackHz = bassPluckCutoffHz(velocity, ghost, jitter);
    const settleHz = ghost ? 580 : 920 + norm * 650;
    const decayTau = clamp(duration * 0.35, 0.025, 0.08);

    this.dynamicLpf.frequency.setTargetAtTime(attackHz, start, 0.004);
    this.dynamicLpf.frequency.setTargetAtTime(settleHz, start + 0.018, decayTau);

    // Physical finger-flesh / left-hand mute thump transient.
    const osc = this.context.createOscillator();
    const env = this.context.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(155, start);
    osc.frequency.exponentialRampToValueAtTime(72, start + 0.022);

    const peak = ghost ? 0.055 : 0.022 * (0.5 + norm * 0.5);
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peak, start + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, start + 0.026);

    osc.connect(env).connect(this.cabLpf);
    osc.start(start);
    osc.stop(start + 0.032);
  }
}
