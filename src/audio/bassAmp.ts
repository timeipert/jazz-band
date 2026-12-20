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

/** The knobs of the electric bass rig. Whole numbers, so that they can be shown as they are. */
export interface BassRigSettings {
  /** Low punch around 105 Hz, in dB. */
  punch: number;
  /** Growl around 780 Hz, in dB. */
  growl: number;
  /** Tube saturation, 0 to 100 %. */
  drive: number;
  /** Top end of the speaker cabinet in Hz. */
  cabinet: number;
  /** How bright a plucked note is: 100 % as built, less is rounder. */
  pluck: number;
  /** Level of the finger thump at the start of a note, in percent. */
  thump: number;
  /** Level of the dead notes (muted strokes), in percent. */
  dead: number;
  /** Level of the snap of slap and pop strokes, in percent. */
  snap: number;
}

export const defaultBassRig = (): BassRigSettings => ({ punch: 3, growl: 3, drive: 24, cabinet: 3800, pluck: 108, thump: 100, dead: 100, snap: 100 });

const BASS_RIG_RANGE: Record<keyof BassRigSettings, [number, number]> = {
  punch: [-6, 9],
  growl: [-6, 9],
  drive: [0, 100],
  cabinet: [1800, 6500],
  pluck: [50, 150],
  thump: [0, 200],
  dead: [0, 250],
  snap: [0, 250],
};

/** Saved settings with every value inside its range; anything missing or odd is the default. */
export function normalizeBassRig(raw: unknown): BassRigSettings {
  const settings = defaultBassRig();
  if (!raw || typeof raw !== "object") return settings;
  for (const key of Object.keys(settings) as (keyof BassRigSettings)[]) {
    const value = (raw as Partial<Record<keyof BassRigSettings, unknown>>)[key];
    const [lo, hi] = BASS_RIG_RANGE[key];
    if (typeof value === "number" && Number.isFinite(value)) settings[key] = clamp(Math.round(value), lo, hi);
  }
  return settings;
}

export class ElectricBassRig {
  readonly input: GainNode;
  private readonly context: AudioContext;
  private readonly dynamicLpf: BiquadFilterNode;
  private readonly cabLpf: BiquadFilterNode;
  private lowPunch!: BiquadFilterNode;
  private growl!: BiquadFilterNode;
  private tube!: WaveShaperNode;
  private pluck = 1;
  private thump = 1;
  private dead = 1;
  private snapLevel = 1;
  private noise?: AudioBuffer;
  /** The end of the chain, after the cabinet: the crack of a slap goes in here, so that the cabinet does not dull it. */
  private out!: GainNode;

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
    boxCut.Q.value = 1.1;
    boxCut.gain.value = -1.0;

    const growl = context.createBiquadFilter();
    growl.type = "peaking";
    growl.frequency.value = 780;
    growl.Q.value = 1.0;
    growl.gain.value = 3.0;

    const tube = context.createWaveShaper();
    tube.curve = makeTubeCurve(0.24);
    tube.oversample = "2x";

    this.dynamicLpf = context.createBiquadFilter();
    this.dynamicLpf.type = "lowpass";
    this.dynamicLpf.frequency.value = 2200;
    this.dynamicLpf.Q.value = 0.85;

    // 1×15 cabinet roll-off strips harsh 90s GM soundfont high-end fizz while preserving phone-speaker clarity.
    this.cabLpf = context.createBiquadFilter();
    this.cabLpf.type = "lowpass";
    this.cabLpf.frequency.value = 3800;
    this.cabLpf.Q.value = 0.75;

    const makeup = context.createGain();
    makeup.gain.value = 1.28;

    this.out = makeup;
    this.lowPunch = lowPunch;
    this.growl = growl;
    this.tube = tube;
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

  /** Sets the knobs; the sound changes at once, also on notes that are already playing. */
  apply(settings: BassRigSettings): void {
    const now = this.context.currentTime;
    this.lowPunch.gain.setTargetAtTime(settings.punch, now, 0.02);
    this.growl.gain.setTargetAtTime(settings.growl, now, 0.02);
    this.cabLpf.frequency.setTargetAtTime(settings.cabinet, now, 0.02);
    this.tube.curve = makeTubeCurve(settings.drive / 100);
    this.pluck = settings.pluck / 100;
    this.thump = settings.thump / 100;
    this.dead = settings.dead / 100;
    this.snapLevel = settings.snap / 100;
  }

  /**
   * The attack of a slap or a pop, laid over the sampled note (which gives the pitch). A slap is the thumb
   * hitting the string against the frets: a short, hard knock with a metallic "tak". A pop is the finger
   * pulling the string until it snaps back: a thinner, much brighter crack.
   */
  playSnap(time: number, midi: number, velocity: number, kind: "slap" | "pop"): void {
    const start = Math.max(this.context.currentTime, time);
    const level = clamp(velocity / 100, 0.4, 1.2) * this.snapLevel;
    if (level <= 0) return;
    const f0 = 440 * 2 ** ((midi - 69) / 12);
    const pop = kind === "pop";

    this.noise ??= this.makeNoise();
    const crack = this.context.createBufferSource();
    crack.buffer = this.noise;
    const band = this.context.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = pop ? 3400 : 1700;
    band.Q.value = pop ? 2.2 : 1.4;
    const env = this.context.createGain();
    const length = pop ? 0.03 : 0.045;
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime((pop ? 0.34 : 0.3) * level, start + 0.0015);
    env.gain.exponentialRampToValueAtTime(0.0001, start + length);
    crack.connect(band).connect(env).connect(this.out);
    crack.start(start);
    crack.stop(start + length + 0.01);

    if (!pop) {
      // The thumb also knocks the string at its fundamental: the "thump" of the slap.
      const thump = this.context.createOscillator();
      thump.type = "sine";
      thump.frequency.setValueAtTime(f0 * 1.5, start);
      thump.frequency.exponentialRampToValueAtTime(f0, start + 0.015);
      const thumpEnv = this.context.createGain();
      thumpEnv.gain.setValueAtTime(0.0001, start);
      thumpEnv.gain.linearRampToValueAtTime(0.22 * level, start + 0.002);
      thumpEnv.gain.exponentialRampToValueAtTime(0.0001, start + 0.06);
      thump.connect(thumpEnv).connect(this.input);
      thump.start(start);
      thump.stop(start + 0.07);
    }
  }

  private makeNoise(): AudioBuffer {
    const buffer = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * 0.12), this.context.sampleRate);
    const data = buffer.getChannelData(0);
    // A fixed pseudo-random sequence: every stroke sounds alike, as the same string struck the same way does.
    let seed = 12345;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = seed / 2 ** 31 - 1;
    }
    return buffer;
  }

  /**
   * A dead note, a muted stroke: the left hand lies across the string and the right hand plucks it, so
   * there is a short "tk" with hardly any pitch, not a quiet note of the sampled instrument. It is made
   * of a burst of noise around the third harmonic of the note and a short, damped sine at its fundamental.
   * @param midi the pitch of the note it stands for; it gives the "tk" its colour
   */
  playDead(time: number, midi: number, velocity: number): void {
    const start = Math.max(this.context.currentTime, time);
    const level = clamp(velocity / 100, 0.35, 1.1) * this.dead;
    if (level <= 0) return;
    const f0 = 440 * 2 ** ((midi - 69) / 12);

    this.noise ??= this.makeNoise();

    const click = this.context.createBufferSource();
    click.buffer = this.noise;
    const band = this.context.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = clamp(f0 * 3, 170, 700);
    band.Q.value = 1.6;
    const clickEnv = this.context.createGain();
    clickEnv.gain.setValueAtTime(0.0001, start);
    clickEnv.gain.linearRampToValueAtTime(0.55 * level, start + 0.002);
    clickEnv.gain.exponentialRampToValueAtTime(0.0001, start + 0.045);
    click.connect(band).connect(clickEnv).connect(this.input);
    click.start(start);
    click.stop(start + 0.06);

    const tone = this.context.createOscillator();
    tone.type = "sine";
    tone.frequency.setValueAtTime(f0 * 1.04, start);
    tone.frequency.exponentialRampToValueAtTime(f0, start + 0.02);
    const toneEnv = this.context.createGain();
    toneEnv.gain.setValueAtTime(0.0001, start);
    toneEnv.gain.linearRampToValueAtTime(0.3 * level, start + 0.003);
    toneEnv.gain.exponentialRampToValueAtTime(0.0001, start + 0.07);
    tone.connect(toneEnv).connect(this.input);
    tone.start(start);
    tone.stop(start + 0.08);
  }

  /**
   * Shapes an incoming bass note with dynamic velocity-to-brightness filtering,
   * subtle anti-machine-gun spectral variation, and a tight finger-mute thump transient.
   */
  shapeNote(time: number, velocity: number, duration: number, ghost: boolean, open = 1): void {
    const start = Math.max(this.context.currentTime, time);
    const norm = clamp((velocity - 55) / 60, 0, 1);
    const jitter = 0.92 + ((Math.round(time * 997) % 17) / 100);
    const attackHz = clamp(bassPluckCutoffHz(velocity, ghost, jitter) * this.pluck * open, 900, 8000);
    const settleHz = (ghost ? 950 : 1350 + norm * 850) * this.pluck * open;
    const decayTau = clamp(duration * 0.35, 0.025, 0.08);

    this.dynamicLpf.frequency.setTargetAtTime(attackHz, start, 0.004);
    this.dynamicLpf.frequency.setTargetAtTime(settleHz, start + 0.018, decayTau);

    // Physical finger-flesh / left-hand mute thump transient.
    const osc = this.context.createOscillator();
    const env = this.context.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(155, start);
    osc.frequency.exponentialRampToValueAtTime(72, start + 0.022);

    const peak = (ghost ? 0.055 : 0.022 * (0.5 + norm * 0.5)) * this.thump;
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peak, start + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, start + 0.026);

    osc.connect(env).connect(this.cabLpf);
    osc.start(start);
    osc.stop(start + 0.032);
  }
}
