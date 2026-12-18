// Web Audio guitar amp, procedural speaker cabinet IR, spring reverb, chorus,
// sample-pack registry, and fretboard slide / muted-strum artifact synthesis.

import { fretAssignment } from "../engine/guitar";
import type { NoteEvent } from "../engine/types";

export const GUITAR_PACKS = {
  "fatboy-jazz": {
    label: "FatBoy Jazz Archtop",
    url: "https://gleitz.github.io/midi-js-soundfonts/FatBoy/electric_guitar_jazz-mp3.js",
  },
  "fluid-jazz": {
    label: "FluidR3 Jazz Guitar",
    kit: "FluidR3_GM" as const,
    instrument: "electric_guitar_jazz" as const,
  },
  "fluid-clean": {
    label: "FluidR3 Clean Pickup (for Amp)",
    kit: "FluidR3_GM" as const,
    instrument: "electric_guitar_clean" as const,
  },
  "musyng-jazz": {
    label: "MusyngKite Jazz Guitar",
    kit: "MusyngKite" as const,
    instrument: "electric_guitar_jazz" as const,
  },
} as const;
export type GuitarSamplePack = keyof typeof GUITAR_PACKS;

export const GUITAR_CABINETS = {
  "1x15-warm": "1×15 Warm Jazz Cab",
  "1x12-jazz": "1×12 Combo",
  "2x12-open": "2×12 Open Back",
  "4x10-tweed": "4×10 Tweed",
  off: "Cabinet Off (Direct)",
} as const;
export type GuitarCabinet = keyof typeof GUITAR_CABINETS;

export interface GuitarRigSettings {
  pack: GuitarSamplePack;
  preset: GuitarAmpPreset;
  cab: GuitarCabinet;
  drive: number;
  bass: number;
  mid: number;
  treble: number;
  tone: number;
  spring: number;
  chorus: number;
  artifacts: number;
}

export const GUITAR_PRESETS = {
  polytone: {
    label: "Polytone Jazz",
    values: { cab: "1x15-warm", drive: 18, bass: 3, mid: 2, treble: -2, tone: 50, spring: 18, chorus: 8, artifacts: 55 },
  },
  tweed: {
    label: "Tweed Tube",
    values: { cab: "4x10-tweed", drive: 38, bass: 1, mid: 4, treble: 0, tone: 62, spring: 26, chorus: 0, artifacts: 60 },
  },
  twin: {
    label: "Twin Clean",
    values: { cab: "2x12-open", drive: 12, bass: 2, mid: -3, treble: 3, tone: 76, spring: 36, chorus: 18, artifacts: 55 },
  },
  studio: {
    label: "Warm Studio",
    values: { cab: "1x12-jazz", drive: 8, bass: 1, mid: 0, treble: -1, tone: 70, spring: 14, chorus: 0, artifacts: 45 },
  },
  direct: {
    label: "Direct (Bypass)",
    values: { cab: "off", drive: 0, bass: 0, mid: 0, treble: 0, tone: 100, spring: 0, chorus: 0, artifacts: 0 },
  },
} as const;
export type GuitarAmpPreset = keyof typeof GUITAR_PRESETS;

export function defaultGuitarRig(): GuitarRigSettings {
  return {
    pack: "fatboy-jazz",
    preset: "polytone",
    ...GUITAR_PRESETS.polytone.values,
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function normalizeGuitarRig(raw: unknown): GuitarRigSettings {
  const base = defaultGuitarRig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<GuitarRigSettings>;
  return {
    pack: r.pack && r.pack in GUITAR_PACKS ? r.pack : base.pack,
    preset: r.preset && r.preset in GUITAR_PRESETS ? r.preset : base.preset,
    cab: r.cab && r.cab in GUITAR_CABINETS ? r.cab : base.cab,
    drive: typeof r.drive === "number" ? clamp(r.drive, 0, 100) : base.drive,
    bass: typeof r.bass === "number" ? clamp(r.bass, -12, 12) : base.bass,
    mid: typeof r.mid === "number" ? clamp(r.mid, -12, 12) : base.mid,
    treble: typeof r.treble === "number" ? clamp(r.treble, -12, 12) : base.treble,
    tone: typeof r.tone === "number" ? clamp(r.tone, 0, 100) : base.tone,
    spring: typeof r.spring === "number" ? clamp(r.spring, 0, 100) : base.spring,
    chorus: typeof r.chorus === "number" ? clamp(r.chorus, 0, 100) : base.chorus,
    artifacts: typeof r.artifacts === "number" ? clamp(r.artifacts, 0, 100) : base.artifacts,
  };
}

export interface GuitarArtifact {
  beat: number;
  kind: "slide" | "ghost";
  velocity: number;
  pitchHint: number;
}

/**
 * Finds natural fretboard slides (before neck shifts >= 2 frets) and occasional
 * muted ghost strums from a rendered performance's chord events.
 */
export function extractGuitarArtifacts(events: NoteEvent[]): GuitarArtifact[] {
  const strokes = new Map<number, { beat: number; midis: number[]; tag?: string }>();
  for (const e of events) {
    if (e.instrument !== "piano" || e.midi === undefined || e.beat < 0) continue;
    const entry = strokes.get(e.beat);
    if (entry) entry.midis.push(e.midi);
    else strokes.set(e.beat, { beat: e.beat, midis: [e.midi], tag: e.tag });
  }
  const ordered = [...strokes.values()].sort((a, b) => a.beat - b.beat);
  const out: GuitarArtifact[] = [];
  let prev: { beat: number; minFret: number; avgFret: number } | undefined;

  for (const stroke of ordered) {
    const pos = fretAssignment(stroke.midis);
    if (!pos || pos.length === 0) continue;
    const fretted = pos.filter((p) => p.fret > 0).map((p) => p.fret);
    const minFret = fretted.length ? Math.min(...fretted) : 0;
    const avgFret = pos.reduce((s, p) => s + p.fret, 0) / pos.length;

    if (prev) {
      const dt = stroke.beat - prev.beat;
      const shift = Math.abs(minFret - prev.minFret);
      const avgShift = Math.abs(avgFret - prev.avgFret);
      if (dt >= 0.4 && dt <= 4.5 && (shift >= 2 || avgShift >= 2.2)) {
        out.push({
          beat: Math.max(0.05, stroke.beat - Math.min(0.14, dt * 0.22)),
          kind: "slide",
          velocity: 46,
          pitchHint: avgFret > prev.avgFret ? 1.12 : 0.88,
        });
      } else if (dt >= 1.5 && stroke.tag !== "hit" && stroke.tag !== "ending") {
        // Subtle deterministic muted pick chunk before ~26% of spaced chord hits.
        const hash = ((Math.round(stroke.beat * 4) * 2654435761) >>> 0) % 100;
        if (hash < 26) {
          out.push({
            beat: Math.max(0.05, stroke.beat - 0.5),
            kind: "ghost",
            velocity: 38,
            pitchHint: 1,
          });
        }
      }
    }
    prev = { beat: stroke.beat, minFret, avgFret };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Procedural Cabinet IR, Tube Saturation Curve & Spring Reverb Tank

interface CabSpec {
  resHz: number;
  dipHz: number;
  coneHz: number;
  cutoffHz: number;
}

const CAB_SPECS: Record<Exclude<GuitarCabinet, "off">, CabSpec> = {
  "1x15-warm": { resHz: 95, dipHz: 390, coneHz: 1850, cutoffHz: 3200 },
  "1x12-jazz": { resHz: 112, dipHz: 440, coneHz: 2250, cutoffHz: 3800 },
  "2x12-open": { resHz: 105, dipHz: 480, coneHz: 2550, cutoffHz: 4400 },
  "4x10-tweed": { resHz: 122, dipHz: 520, coneHz: 2800, cutoffHz: 4700 },
};

function makeCabImpulse(ctx: BaseAudioContext, cab: Exclude<GuitarCabinet, "off">): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(256, Math.round(sr * 0.016));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const { resHz, dipHz, coneHz, cutoffHz } = CAB_SPECS[cab];

  // Build minimum-phase-like damped speaker modes + short wood-baffle reflections.
  const raw = new Float32Array(len);
  const r2 = Math.round(sr * 0.0022);
  const r5 = Math.round(sr * 0.0049);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const imp = i === 0 ? 1.0 : 0;
    const res = 0.24 * Math.exp(-t * 190) * Math.sin(2 * Math.PI * resHz * t);
    const dip = -0.14 * Math.exp(-t * 320) * Math.sin(2 * Math.PI * dipHz * t);
    const cone = 0.16 * Math.exp(-t * 520) * Math.cos(2 * Math.PI * coneHz * t);
    raw[i] = imp + res + dip + cone;
  }
  if (r2 < len) raw[r2] += 0.12;
  if (r5 < len) raw[r5] -= 0.07;

  // Apply 2-pole lowpass smoothing matching the speaker cone rolloff, then RMS-normalize.
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sr;
  const a = dt / (rc + dt);
  let y1 = 0;
  let y2 = 0;
  let energy = 0;
  for (let i = 0; i < len; i++) {
    y1 += a * (raw[i] - y1);
    y2 += a * (y1 - y2);
    data[i] = y2;
    energy += y2 * y2;
  }
  const scale = energy > 0 ? 1 / Math.sqrt(energy) : 1;
  for (let i = 0; i < len; i++) data[i] *= scale * 0.85;
  return buf;
}

function makeSpringImpulse(ctx: BaseAudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.round(sr * 1.15);
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    let lp = 0;
    let hp = 0;
    let prev = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Sparse spring bounces early + band-limited tank decay.
      const bounce = (i === Math.round(sr * (0.021 + ch * 0.004)) ? 0.45 : 0) + (i === Math.round(sr * (0.043 + ch * 0.006)) ? -0.3 : 0);
      const decay = Math.exp(-t * 4.2);
      const n = rand() * decay + bounce;
      lp += 0.34 * (n - lp);
      hp = 0.92 * (hp + lp - prev);
      prev = lp;
      out[i] = hp * 0.32;
    }
  }
  return buf;
}

function makeTubeCurve(drivePct: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const amount = 1 + (drivePct / 100) * 7.5;
  const norm = Math.tanh(amount * 0.85);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    // Slight asymmetry (+0.07 bias) creates warm 2nd-harmonic triode richness.
    curve[i] = drivePct <= 0 ? x : (Math.tanh((x + 0.07) * amount) - Math.tanh(0.07 * amount)) / norm;
  }
  return curve;
}

function makeNoiseBuffer(ctx: AudioContext, seconds = 0.2): AudioBuffer {
  const len = Math.round(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  let s = 918273;
  for (let i = 0; i < len; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    ch[i] = (s / 0xffffffff) * 2 - 1;
  }
  return buf;
}

export class GuitarRig {
  readonly input: GainNode;
  readonly output: GainNode;

  private readonly preDrive: GainNode;
  private readonly shaper: WaveShaperNode;
  private readonly postDrive: GainNode;
  private readonly toneFilter: BiquadFilterNode;
  private readonly bassEq: BiquadFilterNode;
  private readonly midEq: BiquadFilterNode;
  private readonly trebleEq: BiquadFilterNode;
  private readonly cabDry: GainNode;
  private readonly cabWet: GainNode;
  private readonly cabConvolver: ConvolverNode;
  private readonly springSend: GainNode;
  private readonly chorusSend: GainNode;
  private readonly chorusLfo: OscillatorNode;
  private readonly cabCache = new Map<Exclude<GuitarCabinet, "off">, AudioBuffer>();
  private readonly noise: AudioBuffer;
  private currentCab: GuitarCabinet = "1x15-warm";
  private artifactScale = 0.55;

  constructor(private readonly ctx: AudioContext, destination: AudioNode, initial: GuitarRigSettings) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.output.connect(destination);
    this.noise = makeNoiseBuffer(ctx, 0.18);

    this.preDrive = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = "2x";
    this.postDrive = ctx.createGain();

    this.toneFilter = ctx.createBiquadFilter();
    this.toneFilter.type = "lowpass";
    this.toneFilter.Q.value = 0.65;

    this.bassEq = ctx.createBiquadFilter();
    this.bassEq.type = "lowshelf";
    this.bassEq.frequency.value = 120;

    this.midEq = ctx.createBiquadFilter();
    this.midEq.type = "peaking";
    this.midEq.frequency.value = 680;
    this.midEq.Q.value = 0.9;

    this.trebleEq = ctx.createBiquadFilter();
    this.trebleEq.type = "highshelf";
    this.trebleEq.frequency.value = 2700;

    const cabSplit = ctx.createGain();
    const cabSum = ctx.createGain();
    this.cabDry = ctx.createGain();
    this.cabWet = ctx.createGain();
    this.cabConvolver = ctx.createConvolver();
    this.cabConvolver.normalize = false;

    this.input
      .connect(this.preDrive)
      .connect(this.shaper)
      .connect(this.postDrive)
      .connect(this.toneFilter)
      .connect(this.bassEq)
      .connect(this.midEq)
      .connect(this.trebleEq)
      .connect(cabSplit);

    cabSplit.connect(this.cabDry).connect(cabSum);
    cabSplit.connect(this.cabConvolver).connect(this.cabWet).connect(cabSum);

    // Direct signal + dedicated Spring Reverb tank + subtle Mod Chorus.
    cabSum.connect(this.output);

    this.springSend = ctx.createGain();
    const springTank = ctx.createConvolver();
    springTank.buffer = makeSpringImpulse(ctx);
    cabSum.connect(this.springSend).connect(springTank).connect(this.output);

    this.chorusSend = ctx.createGain();
    const delay = ctx.createDelay(0.05);
    delay.delayTime.value = 0.015;
    const depth = ctx.createGain();
    depth.gain.value = 0.0028;
    this.chorusLfo = ctx.createOscillator();
    this.chorusLfo.type = "sine";
    this.chorusLfo.frequency.value = 0.52;
    this.chorusLfo.connect(depth).connect(delay.delayTime);
    this.chorusLfo.start();
    cabSum.connect(this.chorusSend).connect(delay).connect(this.output);

    this.apply(initial);
  }

  apply(settings: GuitarRigSettings): void {
    const now = this.ctx.currentTime;
    const ramp = (p: AudioParam, val: number) => p.setTargetAtTime(val, now, 0.015);

    this.shaper.curve = makeTubeCurve(settings.drive);
    const driveGain = 0.8 + (settings.drive / 100) * 1.4;
    ramp(this.preDrive.gain, driveGain);
    ramp(this.postDrive.gain, 1 / Math.sqrt(driveGain));

    // Guitar tone pot: exponential sweep from warm 1300 Hz to open 7500 Hz.
    const cutoff = 1300 * Math.pow(7500 / 1300, settings.tone / 100);
    ramp(this.toneFilter.frequency, cutoff);
    ramp(this.bassEq.gain, settings.bass);
    ramp(this.midEq.gain, settings.mid);
    ramp(this.trebleEq.gain, settings.treble);

    if (settings.cab === "off") {
      ramp(this.cabDry.gain, 1);
      ramp(this.cabWet.gain, 0);
    } else {
      if (!this.cabConvolver.buffer || this.currentCab !== settings.cab) {
        let ir = this.cabCache.get(settings.cab);
        if (!ir) {
          ir = makeCabImpulse(this.ctx, settings.cab);
          this.cabCache.set(settings.cab, ir);
        }
        this.cabConvolver.buffer = ir;
      }
      ramp(this.cabDry.gain, 0);
      ramp(this.cabWet.gain, 1);
    }
    this.currentCab = settings.cab;

    ramp(this.springSend.gain, (settings.spring / 100) * 0.65);
    ramp(this.chorusSend.gain, (settings.chorus / 100) * 0.42);
    this.artifactScale = settings.artifacts / 100;
  }

  /** Triggers a realistic fretboard finger slide/squeak or muted pick ghost through the rig. */
  triggerArtifact(kind: "slide" | "ghost", time: number, velocity: number, pitchHint = 1, dest: AudioNode = this.input): void {
    if (this.artifactScale <= 0.01) return;
    const level = this.artifactScale * (velocity / 127);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);

    if (kind === "slide") {
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.value = 5.2;
      const f0 = 1850 * pitchHint;
      const f1 = 2750 * pitchHint;
      bp.frequency.setValueAtTime(f0, time);
      bp.frequency.exponentialRampToValueAtTime(f1, time + 0.085);

      const peak = 0.085 * level;
      env.gain.linearRampToValueAtTime(peak, time + 0.014);
      env.gain.exponentialRampToValueAtTime(0.0001, time + 0.095);

      src.connect(bp).connect(env).connect(dest);
      src.start(time);
      src.stop(time + 0.11);
    } else {
      const thump = this.ctx.createBiquadFilter();
      thump.type = "bandpass";
      thump.frequency.value = 340;
      thump.Q.value = 2.1;

      const click = this.ctx.createBiquadFilter();
      click.type = "bandpass";
      click.frequency.value = 2250;
      click.Q.value = 1.9;

      const clickGain = this.ctx.createGain();
      clickGain.gain.value = 0.45;

      const peak = 0.11 * level;
      env.gain.linearRampToValueAtTime(peak, time + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, time + 0.048);

      src.connect(thump).connect(env);
      src.connect(click).connect(clickGain).connect(env);
      env.connect(dest);
      src.start(time);
      src.stop(time + 0.06);
    }
  }

  dispose(): void {
    try {
      this.chorusLfo.stop();
    } catch {
      // Already stopped.
    }
  }
}
