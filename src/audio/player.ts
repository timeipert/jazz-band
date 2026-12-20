// Browser playback of a performance with sampled instruments (smplr, Web Audio).
// Samples are fetched at runtime from the public smplr sample hosts.

import { CacheStorage, DrumMachine, ElectricPiano, Mallet, Smolken, Soundfont, SplendidGrandPiano, Versilian } from "smplr";
import type { Smplr, Storage } from "smplr";
import { buildTempoMap, eventTime, unwarpBeat, warpBeat } from "../engine/timing";
import type { TimingOptions } from "../engine/timing";
import type { CompInstrument, DrumPiece, Feel, NoteEvent } from "../engine/types";
import { ElectricBassRig, defaultBassRig } from "./bassAmp";
import type { BassRigSettings } from "./bassAmp";
import { bassArticulation } from "../engine/bassPhrasing";
import { defaultGuitarRig, extractGuitarArtifacts, GUITAR_PACKS, GuitarRig } from "./guitarAmp";
import type { GuitarArtifact, GuitarRigSettings, GuitarSamplePack } from "./guitarAmp";
import { defaultMastering, MasteringChain } from "./mastering";
import type { MasteringSettings } from "./mastering";
import { AUTO_BOUNDS, AUTO_TARGETS, CHANNELS, channelGain, computeAutoEq, dbToFader, defaultMix, DRUM_CHANNELS, faderDb, faderGain, isDrumPart, stepFaderAuto, stepMasterGuard } from "./mix";
import type { ChannelId, DrumChannel, MixSettings, SpectralBands } from "./mix";

const VCSL = {
  cymbal: "Idiophones/Struck Idiophones/Suspended Cymbal 1",
  hihat: "Idiophones/Struck Idiophones/Hi-Hat Cymbal",
  snare: "Membranophones/Struck Membranophones/Snare Drum, Modern 1",
  kick: "Membranophones/Struck Membranophones/Bass Drum 1",
} as const;

/**
 * Which sample plays which drum piece, and on which mixer channel. The Versilian
 * Community Sample Library (VCSL) has no jazz ride cymbal; a stick hit on a
 * suspended cymbal stands in for it.
 */
const DRUM_MAP: Record<DrumPiece, { channel: DrumChannel; note: number; gain: number }> = {
  ride: { channel: "ride", note: 70, gain: 0.55 }, // stick hit
  rideBell: { channel: "ride", note: 69, gain: 0.6 },
  crash: { channel: "crash", note: 68, gain: 0.9 },
  hihat: { channel: "hihat", note: 42, gain: 0.8 },
  hihatFoot: { channel: "hihat", note: 44, gain: 0.8 },
  snare: { channel: "snare", note: 61, gain: 0.8 },
  snareGhost: { channel: "snare", note: 65, gain: 0.7 }, // light taps
  crossStick: { channel: "snare", note: 64, gain: 0.8 },
  kick: { channel: "kick", note: 60, gain: 0.8 },
};

const DRUM_SAMPLES: Record<DrumChannel, string> = {
  ride: VCSL.cymbal,
  crash: VCSL.cymbal,
  hihat: VCSL.hihat,
  snare: VCSL.snare,
  kick: VCSL.kick,
};

/** Sample levels (MIDI volume) at which the mixer faders stand at 100 %. */
const LEVEL = { chords: 100, bass: 84, drums: 112, melody: 100 };

/**
 * Instruments that can play the melody.
 * Vibraphone uses VCSL sampled mallets; the others use MusyngKite General-MIDI soundfonts.
 */
export const SOLOISTS = {
  tenor_sax: "Tenor saxophone",
  alto_sax: "Alto saxophone",
  soprano_sax: "Soprano saxophone",
  trumpet: "Trumpet",
  muted_trumpet: "Muted trumpet",
  electric_guitar_jazz: "Jazz guitar",
  electric_bass_finger: "Electric bass (Solo)",
  fretless_bass: "Fretless bass (Solo)",
  acoustic_grand_piano: "Piano (Solo)",
  vibraphone: "Vibraphone (VCSL)",
  flute: "Flute",
  clarinet: "Clarinet",
} as const;
export type Soloist = keyof typeof SOLOISTS;

/** Bass instruments the player can switch between. */
export const BASS_SOUNDS = {
  upright: "Upright bass (Pizzicato)",
  arco: "Upright bass (Arco)",
  electric: "Electric bass (Finger)",
  pick: "Electric bass (Pick)",
  slap: "Slap bass",
  fretless: "Fretless bass",
  acoustic: "Acoustic bass",
} as const;
export type BassSound = keyof typeof BASS_SOUNDS;
export type BassChoice = "auto" | BassSound;
export type DrumKitChoice = "auto" | "vcsl" | "lm2" | "tr808";

/** Infers an idiomatic `Feel` from a free-form style string (e.g. from iReal Pro or Practice drills). */
export function inferFeelFromStyle(style?: string, fallback: Feel = "swing"): Feel {
  if (!style) return fallback;
  if (/samba/i.test(style)) return "samba";
  if (/afro|cuban|mambo|salsa|son|guaguanco|latin/i.test(style)) return "afro";
  if (/bossa/i.test(style)) return "bossa";
  if (/funk|fusion|neo-soul|groove|soul|boogaloo|even|rock|pop|r&b|hip/i.test(style)) return "funk";
  if (/ballad|largo|adagio|very slow/i.test(style)) return "ballad";
  if (/shuffle/i.test(style)) return "blues";
  if (/half-?time|two-?feel/i.test(style)) return "halftime";
  if (/swing|bebop|bop|medium|up|fast|jazz/i.test(style)) return "swing";
  return fallback;
}

/** Picks the actual bass sample instrument for a choice, style feel, and optional style text hint. */
export function resolveBassSound(choice: BassChoice, feel: Feel, styleHint?: string): BassSound {
  if (choice !== "auto") return choice;
  if (styleHint) {
    if (/\bslap\b/i.test(styleHint)) return "slap";
    if (/fretless/i.test(styleHint)) return "fretless";
    if (/\bpick\b/i.test(styleHint)) return "pick";
    if (/\barco\b|bowed/i.test(styleHint)) return "arco";
    if (/upright|walking|bebop|\bbop\b/i.test(styleHint)) return "upright";
    if (/electric|fusion|neo-soul|funk|rock|pop|r&b|soul|motown/i.test(styleHint)) return "electric";
  }
  if (feel === "funk") return "electric";
  if (feel === "blues") {
    return styleHint && /jazz/i.test(styleHint) && !/shuffle|chicago|electric/i.test(styleHint) ? "upright" : "electric";
  }
  return "upright";
}

const MASTER_GAIN = 0.64;

/** Builds a short 140 ms stereo early-reflection studio room impulse (no long hall tail). */
function makeRoomImpulse(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.round(sr * 0.14);
  const buf = ctx.createBuffer(2, len, sr);
  const tapsL = [[0.009, 0.55], [0.017, -0.42], [0.024, 0.34], [0.033, -0.25], [0.044, 0.18], [0.058, -0.11]] as const;
  const tapsR = [[0.011, 0.52], [0.019, 0.40], [0.027, -0.32], [0.036, 0.24], [0.047, -0.16], [0.061, 0.10]] as const;
  for (const [ch, taps] of [[0, tapsL], [1, tapsR]] as const) {
    const data = buf.getChannelData(ch);
    for (const [sec, amp] of taps) {
      const idx = Math.min(len - 1, Math.round(sec * sr));
      data[idx] += amp;
    }
    let seed = 4242 + ch * 17;
    for (let i = Math.round(0.012 * sr); i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const t = i / sr;
      data[i] += ((seed / 0xffffffff) * 2 - 1) * 0.045 * Math.exp(-t * 28);
    }
  }
  return buf;
}

/** Builds a tight stereo studio plate/room impulse (0.3s to 2.0s) with 14 ms pre-delay. */
function makePlateImpulse(ctx: AudioContext, decayPercent: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const t = Math.max(0.15, Math.min(1, decayPercent / 100));
  const seconds = 0.25 + t * 1.75;
  const preDelay = Math.round(sr * 0.014);
  const len = Math.max(1, Math.round(sr * seconds));
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let seed = 1337 + ch * 7919;
    let lp = 0;
    for (let i = preDelay; i < len; i++) {
      seed = (seed * 16807) % 2147483647;
      const white = (seed / 2147483647) * 2 - 1;
      // Gentle one-pole damping so the tail gets warmer over time instead of fizzy.
      lp = lp * 0.42 + white * 0.58;
      const norm = (i - preDelay) / Math.max(1, len - preDelay);
      const env = Math.pow(1 - norm, 3.2) * (norm < 0.03 ? norm / 0.03 : 1);
      data[i] = lp * env * 0.38;
    }
  }
  return buf;
}

/** The audio nodes of one mixer channel: input → EQ → fader → safety → pan → bus. */
interface Strip {
  input: GainNode;
  fader: GainNode;
  preMeter?: AnalyserNode;
  pan: StereoPannerNode;
  send: GainNode;
  meter: AnalyserNode;
  eq: {
    hpf: BiquadFilterNode;
    low: BiquadFilterNode;
    mid: BiquadFilterNode;
    high: BiquadFilterNode;
  };
}

/** Instrument-tailored EQ corner frequencies (Hz) and mid Q so each channel carves its own space. */
const CHANNEL_EQ_FREQ: Record<ChannelId, { low: number; mid: number; q: number; high: number }> = {
  melody: { low: 180, mid: 2200, q: 0.9, high: 5500 },
  you: { low: 160, mid: 2200, q: 0.9, high: 5500 },
  chords: { low: 150, mid: 360, q: 1.0, high: 5200 },
  bass: { low: 95, mid: 280, q: 1.1, high: 2800 },
  drums: { low: 90, mid: 350, q: 1.0, high: 6500 },
  kick: { low: 75, mid: 320, q: 1.3, high: 3600 },
  snare: { low: 150, mid: 420, q: 1.1, high: 4800 },
  hihat: { low: 350, mid: 3400, q: 1.2, high: 8000 },
  ride: { low: 300, mid: 3600, q: 1.3, high: 6800 },
  crash: { low: 260, mid: 3200, q: 1.1, high: 7000 },
};

interface QueueItem {
  e: NoteEvent;
  start: number;
  duration: number;
}

/** Per-channel EQ stages placed after the fader to keep drums crisp and the mix uncrowded. */
interface FilterSpec {
  type: BiquadFilterType;
  frequency: number;
  q?: number;
  gain?: number;
}

/** General-MIDI soundfonts (MusyngKite) for guitar and organ chord comping. */
const COMP_SOUNDFONTS = {
  organ: "drawbar_organ",
  guitar: "electric_guitar_jazz",
  nylon: "acoustic_guitar_nylon",
  "acoustic-guitar": "acoustic_guitar_steel",
} as const;

export type CompSound = "piano" | "epiano" | "rhodes" | "clavinet" | "cp80" | "vibraphone" | "funk-guitar" | keyof typeof COMP_SOUNDFONTS;
export type CompChoice = "auto" | CompInstrument;

/** Picks the idiomatic chord instrument for a style when set to Auto. */
export function resolveCompInstrument(choice: CompChoice, feel: Feel, styleHint?: string): CompInstrument {
  if (choice !== "auto") return choice;
  if (styleHint) {
    if (/clav/i.test(styleHint)) return "clavinet";
    if (/rhodes|neo-soul|fusion/i.test(styleHint)) return "rhodes";
    if (/wurli|epiano|e-piano/i.test(styleHint)) return "epiano";
    if (/organ|hammond|boogaloo/i.test(styleHint)) return "organ";
    if (/vibes|vibraphone/i.test(styleHint)) return "vibraphone";
    if (/funk.*guitar/i.test(styleHint)) return "funk-guitar";
    if (/guitar/i.test(styleHint)) return feel === "funk" ? "funk-guitar" : "guitar";
  }
  if (feel === "funk") return "epiano";
  if (feel === "bossa" || feel === "samba") return "guitar";
  return "piano";
}

/** Which instrument plays the chords for a way of comping. Bossa/samba on guitar uses nylon strings. */
export function compSound(comp: CompInstrument, bossa: boolean): CompSound {
  if (comp === "guitar" || comp === "guitar-four") return bossa ? "nylon" : "guitar";
  return comp;
}

/**
 * A stretch that repeats until stopped, in beats from the start of the count-in.
 * With `lead`, playback jumps from there (the end of the count-in) to the stretch.
 */
export interface Loop {
  from: number;
  to: number;
  lead?: number;
}

const LOOKAHEAD_S = 0.3;
const TICK_MS = 40;
const CUT_S = 0.04;

export class Player {
  readonly context = new AudioContext();
  private storage?: Storage;
  /** The loaded chord instruments; `piano` is the one in use. */
  private comps: Partial<Record<CompSound, Smplr>> = {};
  private guitarPacks: Partial<Record<GuitarSamplePack, Smplr>> = {};
  private guitarRig?: GuitarRig;
  private bassRig?: ElectricBassRig;
  private bassRigSettings: BassRigSettings = defaultBassRig();
  private mutedGuitar?: Smplr;
  private keysBus?: GainNode;
  private keysAmp?: GainNode;
  private keysDry?: GainNode;
  private keysDynamicLpf?: BiquadFilterNode;
  private tremoloDepth?: GainNode;
  private hihatDynamicLpf?: BiquadFilterNode;
  private snareSnapEq?: BiquadFilterNode;
  private kickPunchEq?: BiquadFilterNode;
  private roomGain?: GainNode;
  private reverbConv?: ConvolverNode;
  private reverbGain?: GainNode;
  private lastReverbDecay = -1;
  private drumsComp?: DynamicsCompressorNode;
  private drumsMakeup?: GainNode;
  private acousticDest?: AudioNode;
  private currentFeel: Feel = "swing";
  private reverbStyleScale = 1.0;
  private currentBassSound: BassSound = "upright";
  private guitarSettings: GuitarRigSettings = defaultGuitarRig();
  private mastering?: MasteringChain;
  private masteringSettings: MasteringSettings = defaultMastering();
  private currentCompSound: CompSound = "piano";
  private piano?: Smplr;
  private compReq = 0;
  private bassReq = 0;
  private soloistReq = 0;
  private strips: Partial<Record<ChannelId, Strip>> = {};
  private mix: MixSettings = defaultMix();
  private basses: Partial<Record<BassSound, Smplr>> = {};
  private bass?: Smplr;
  private soloists: Partial<Record<Soloist, Smplr>> = {};
  private soloist?: Smplr;
  private kits: Partial<Record<DrumChannel, Smplr>> = {};
  private drumKitChoice: DrumKitChoice = "auto";
  private drumMachines: Partial<Record<"lm2" | "tr808", Partial<Record<DrumChannel, DrumMachine>>>> = {};
  private drumMachineNames: Partial<Record<"lm2" | "tr808", Partial<Record<DrumPiece, string>>>> = {};
  private drumMachineLoading: Partial<Record<"lm2" | "tr808", Promise<void>>> = {};
  private timer?: number;
  /** Sum of all instruments before mastering. */
  private master?: GainNode;
  private masterMeter?: AnalyserNode;
  private trackingSeeded = false;
  private lastAutoGain = true;
  private autoVolumes: Partial<Record<ChannelId, number>> = {};
  private autoMasterVol = 100;
  private autoRmsAccum: Partial<Record<ChannelId, number>> = {};
  private masterCeilingVol = 100;
  private masterGuardDb = 0;
  private channelBiasDb: Partial<Record<ChannelId, number>> = {};
  private faderCooldownUntil: Partial<Record<ChannelId | "master", number>> = {};
  private activeAuto: Partial<Record<ChannelId | "master", boolean>> = {};
  private samples = new Float32Array(1024);
  private startTime = 0;
  private queue: QueueItem[] = [];
  private nextIndex = 0;
  private artifactQueue: { a: GuitarArtifact; start: number }[] = [];
  private nextArtifactIndex = 0;
  /** Seconds from the start up to which notes have been handed to Web Audio. */
  private scheduledUntil = 0;
  private tempo = 120;
  private timingOpts: TimingOptions = { tempo: 120, swing: 0.67, drift: 0, driftSeed: 1 };
  /** Beats (from the start of the count-in) of a stretch that repeats until stopped. */
  private loop?: Loop;
  /** Seconds that the loop has added, so the song position is the time played minus this. */
  private looped = 0;
  private onLoopWrap?: () => void;

  /** Registers an optional callback invoked whenever loop playback wraps back to the start of the loop. */
  setOnLoopWrap(cb?: () => void) {
    this.onLoopWrap = cb;
  }
  /** Time played (seconds) at which the last jump is heard, and how far it went. */
  private jumpAt = -1;
  private jumpShift = 0;
  /** A recorded track that sounds with the band (the player's own solo), if one was given to `play`. */
  private track?: AudioBufferSourceNode;
  onBeat?: (beat: number) => void;
  onEnd?: () => void;

  async load(onStatus: (text: string) => void): Promise<void> {
    // Master bus: user master fader feeding the mastering chain.
    const master = this.context.createGain();
    this.mastering = new MasteringChain(this.context, this.context.destination, this.masteringSettings);
    master.connect(this.mastering.input);
    this.master = master;
    this.masterMeter = this.context.createAnalyser();
    this.mastering.output.connect(this.masterMeter);

    this.storage = typeof caches !== "undefined" ? new CacheStorage("jazz-band-samples") : undefined;

    const reverbIn = this.context.createGain();
    const reverbConv = this.context.createConvolver();
    reverbConv.buffer = makePlateImpulse(this.context, this.mix.reverbDecay);
    this.lastReverbDecay = this.mix.reverbDecay;
    const reverbGain = this.context.createGain();
    reverbGain.gain.value = (this.mix.reverbLevel / 100) * 0.72;
    this.reverbConv = reverbConv;
    this.reverbGain = reverbGain;
    // Shape reverb return (highpass 300 Hz, lowpass 4.8 kHz) so bass stays tight and cymbals clean.
    const reverbReturn = this.filterChain(
      [
        { type: "highpass", frequency: 300, q: 0.7 },
        { type: "lowpass", frequency: 4800, q: 0.7 },
      ],
      master,
    );
    reverbIn.connect(reverbConv).connect(reverbGain).connect(reverbReturn);
    const roomIn = this.context.createGain();
    const roomGain = this.context.createGain();
    roomGain.gain.value = 0.2;
    const roomConv = this.context.createConvolver();
    roomConv.buffer = makeRoomImpulse(this.context);
    const roomReturn = this.filterChain(
      [
        { type: "highpass", frequency: 280, q: 0.7 },
        { type: "lowpass", frequency: 6000, q: 0.7 },
      ],
      master,
    );
    roomIn.connect(roomConv).connect(roomGain).connect(roomReturn);
    this.roomGain = roomGain;

    for (const { id } of CHANNELS) this.strips[id] = this.createStrip(id, reverbIn);
    // The parts of the drum kit feed the drum channel, the other channels the master.
    for (const { id } of CHANNELS) this.strips[id]!.pan.connect(isDrumPart(id) ? this.strips.drums!.input : master);
    for (const id of ["drums", "chords", "melody"] as const) this.strips[id]!.pan.connect(roomIn);
    this.setMix(this.mix);

    onStatus("Loading piano, bass and drum samples …");
    const to = (id: ChannelId) => this.strips[id]!.input;
    this.guitarRig = new GuitarRig(this.context, to("chords"), this.guitarSettings);
    this.bassRig = new ElectricBassRig(this.context, to("bass"));
    this.bassRig.apply(this.bassRigSettings);
    this.keysBus = this.context.createGain();
    this.keysAmp = this.context.createGain();
    this.keysDry = this.context.createGain();
    this.keysBus.connect(this.keysAmp).connect(this.guitarRig.input);
    this.keysBus.connect(this.keysDry).connect(this.createKeysPreamp(to("chords")));
    this.syncKeysRoute();
    this.acousticDest = this.filterChain(
      [
        { type: "peaking", frequency: 2200, q: 1.1, gain: -2.5 },
        { type: "lowpass", frequency: 5400, q: 0.65 },
      ],
      to("chords"),
    );
    this.piano = SplendidGrandPiano(this.context, {
      volume: LEVEL.chords,
      destination: to("chords"),
      decayTime: 0.12,
      storage: this.storage,
    });
    this.bass = Smolken(this.context, {
      instrument: "Pizzicato",
      volume: LEVEL.bass,
      destination: to("bass"),
      storage: this.storage,
    });
    for (const channel of DRUM_CHANNELS) {
      const notes = Object.values(DRUM_MAP).filter((d) => d.channel === channel).map((d) => d.note);
      let drumDest: AudioNode = to(channel);
      if (channel === "hihat") {
        const hhLpf = this.context.createBiquadFilter();
        hhLpf.type = "lowpass";
        hhLpf.frequency.value = 8500;
        hhLpf.Q.value = 0.7;
        hhLpf.connect(to(channel));
        this.hihatDynamicLpf = hhLpf;
        drumDest = hhLpf;
      } else if (channel === "snare") {
        const snap = this.context.createBiquadFilter();
        snap.type = "peaking";
        snap.frequency.value = 3200;
        snap.Q.value = 1.1;
        snap.gain.value = 0;
        snap.connect(to(channel));
        this.snareSnapEq = snap;
        drumDest = snap;
      } else if (channel === "kick") {
        const punch = this.context.createBiquadFilter();
        punch.type = "peaking";
        punch.frequency.value = 2200;
        punch.Q.value = 1.2;
        punch.gain.value = 0;
        punch.connect(to(channel));
        this.kickPunchEq = punch;
        drumDest = punch;
      }
      this.kits[channel] = Versilian(this.context, {
        instrument: DRUM_SAMPLES[channel],
        volume: LEVEL.drums,
        destination: drumDest,
        notesToLoad: { notes },
        storage: this.storage,
      });
    }
    await Promise.all([this.piano.ready, this.bass.ready, ...Object.values(this.kits).map((k) => k!.ready)]);
    this.comps.piano = this.piano;
    this.basses.upright = this.bass;
    onStatus("Ready.");
  }

  private filterChain(specs: FilterSpec[], target: AudioNode): AudioNode {
    if (specs.length === 0) return target;
    const entry = this.context.createGain();
    let tail: AudioNode = entry;
    for (const spec of specs) {
      const filter = this.context.createBiquadFilter();
      filter.type = spec.type;
      filter.frequency.value = spec.frequency;
      if (spec.q !== undefined) filter.Q.value = spec.q;
      if (spec.gain !== undefined) filter.gain.value = spec.gain;
      tail.connect(filter);
      tail = filter;
    }
    tail.connect(target);
    return entry;
  }

  private createStrip(id: ChannelId, reverb: AudioNode): Strip {
    const input = this.context.createGain();
    const fader = this.context.createGain();
    const pan = this.context.createStereoPanner();
    const send = this.context.createGain();
    const meter = this.context.createAnalyser();
    const eqOut = this.context.createGain();
    const freq = CHANNEL_EQ_FREQ[id];
    const hpf = this.context.createBiquadFilter();
    hpf.type = "highpass";
    hpf.Q.value = 0.7;
    hpf.frequency.value = Math.max(10, this.mix.channels[id].eq.hpf);
    const low = this.context.createBiquadFilter();
    low.type = "lowshelf";
    low.frequency.value = freq.low;
    low.gain.value = this.mix.channels[id].eq.low;
    const mid = this.context.createBiquadFilter();
    mid.type = "peaking";
    mid.frequency.value = freq.mid;
    mid.Q.value = freq.q;
    mid.gain.value = this.mix.channels[id].eq.mid;
    const high = this.context.createBiquadFilter();
    high.type = "highshelf";
    high.frequency.value = freq.high;
    high.gain.value = this.mix.channels[id].eq.high;
    hpf.connect(low).connect(mid).connect(high).connect(eqOut);
    const eq = { hpf, low, mid, high };
    input.connect(hpf);

    if (isDrumPart(id)) {
      // Each drum sub-channel has its own fader and preMeter for internal auto-mixing (e.g. taming 16th hi-hats).
      const preMeter = this.context.createAnalyser();
      eqOut.connect(preMeter);
      eqOut.connect(fader);
      fader.connect(pan);
      fader.connect(send).connect(reverb);
      pan.connect(meter);
      return { input, fader, preMeter, pan, send, meter, eq };
    }

    const preMeter = this.context.createAnalyser();
    eqOut.connect(preMeter);
    eqOut.connect(fader);

    // Gentle transparent peak guard (switches to punchy Vulf FET pocket on funk drums).
    const guard = this.context.createDynamicsCompressor();
    if (id === "drums") {
      guard.threshold.value = -15;
      guard.ratio.value = 3;
      guard.knee.value = 6;
      guard.attack.value = 0.012;
      guard.release.value = 0.11;
      const makeup = this.context.createGain();
      makeup.gain.value = 1.0;
      this.drumsComp = guard;
      this.drumsMakeup = makeup;
      fader.connect(guard).connect(makeup).connect(pan);
      fader.connect(send).connect(reverb);
      pan.connect(meter);
      return { input, fader, preMeter, pan, send, meter, eq };
    } else {
      guard.threshold.value = -3;
      guard.ratio.value = 8;
      guard.knee.value = 4;
      guard.attack.value = 0.002;
      guard.release.value = 0.06;
    }
    fader.connect(guard).connect(pan);
    fader.connect(send).connect(reverb);
    pan.connect(meter);
    return { input, fader, preMeter, pan, send, meter, eq };
  }

  /** Vintage direct preamp for Wurlitzer/Rhodes/Clavinet with reed bite, subtle warmth, velocity LPF, and tremolo. */
  private createKeysPreamp(target: AudioNode): AudioNode {
    const entry = this.context.createGain();
    const hp = this.context.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 85;
    hp.Q.value = 0.7;

    const reedBite = this.context.createBiquadFilter();
    reedBite.type = "peaking";
    reedBite.frequency.value = 2150;
    reedBite.Q.value = 1.0;
    reedBite.gain.value = 2.2;

    const warmth = this.context.createWaveShaper();
    const curve = new Float32Array(new ArrayBuffer(1024 * 4));
    for (let i = 0; i < 1024; i++) {
      const x = (i * 2) / 1023 - 1;
      curve[i] = Math.tanh(x * 1.45) / Math.tanh(1.45);
    }
    warmth.curve = curve;

    const dynLpf = this.context.createBiquadFilter();
    dynLpf.type = "lowpass";
    dynLpf.frequency.value = 5800;
    dynLpf.Q.value = 0.75;
    this.keysDynamicLpf = dynLpf;

    const tremGain = this.context.createGain();
    tremGain.gain.value = 1;
    const tremDepth = this.context.createGain();
    tremDepth.gain.value = 0;
    const lfo = this.context.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 6.2;
    lfo.connect(tremDepth).connect(tremGain.gain);
    lfo.start();
    this.tremoloDepth = tremDepth;

    entry.connect(hp).connect(reedBite).connect(warmth).connect(dynLpf).connect(tremGain).connect(target);
    return entry;
  }

  /** Adapts room reverb dryness, drum-bus compression, and keys preamp routing to the active style. */
  setFeelProfile(feel: Feel): void {
    const changed = this.currentFeel !== feel;
    this.currentFeel = feel;
    const scales: Record<Feel, number> = {
      funk: 0.42,
      blues: 0.85,
      samba: 0.55,
      afro: 0.55,
      bossa: 0.78,
      swing: 1.0,
      halftime: 1.0,
      ballad: 1.25,
    };
    this.reverbStyleScale = scales[feel];
    const desired = this.activeDrumMachineKind();
    if (desired) void this.ensureDrumMachine(desired);
    this.syncRoomAndDrums();
    this.applyReverbSends();
    if (changed) this.syncKeysRoute();
  }

  /** Selects the drum kit manually ("auto" picks LM-2 for funk, acoustic VCSL otherwise). */
  setDrumKit(choice: DrumKitChoice): void {
    this.drumKitChoice = choice;
    const desired = this.activeDrumMachineKind();
    if (desired) void this.ensureDrumMachine(desired);
  }

  /** Ensures any drum machine required by the current feel / kit choice is loaded before playback starts. */
  async prepareDrumKit(): Promise<void> {
    const desired = this.activeDrumMachineKind();
    if (desired) await this.ensureDrumMachine(desired);
  }

  private activeDrumMachineKind(): "lm2" | "tr808" | undefined {
    if (this.drumKitChoice === "vcsl") return undefined;
    if (this.drumKitChoice === "lm2" || this.drumKitChoice === "tr808") return this.drumKitChoice;
    return this.currentFeel === "funk" ? "lm2" : undefined;
  }

  /** Lazily loads a dry drum machine kit ("LM-2" or "TR-808") via smplr DrumMachine. */
  private ensureDrumMachine(kind: "lm2" | "tr808"): Promise<void> {
    if (this.drumMachineLoading[kind]) return this.drumMachineLoading[kind]!;
    if (!this.strips.drums) return Promise.resolve();
    const instrumentName = kind === "lm2" ? "LM-2" : "TR-808";
    const pending = (async () => {
      try {
        const destOf = (ch: DrumChannel): AudioNode =>
          ch === "hihat"
            ? (this.hihatDynamicLpf ?? this.strips.hihat!.input)
            : ch === "snare"
              ? (this.snareSnapEq ?? this.strips.snare!.input)
              : ch === "kick"
                ? (this.kickPunchEq ?? this.strips.kick!.input)
                : this.strips[ch]!.input;

        const created: Partial<Record<DrumChannel, DrumMachine>> = {};
        await Promise.all(
          DRUM_CHANNELS.map(async (ch) => {
            const dm = DrumMachine(this.context, {
              instrument: instrumentName,
              volume: LEVEL.drums,
              destination: destOf(ch),
              storage: this.storage,
            });
            await dm.ready;
            created[ch] = dm;
          }),
        );
        const ref = created.kick ?? created.snare;
        const pool = ref ? [...ref.getGroupNames(), ...ref.getSampleNames()] : [];
        const pick = (patterns: RegExp[], fallback: string) => {
          for (const re of patterns) {
            const hit = pool.find((n) => re.test(n));
            if (hit) return hit;
          }
          return fallback;
        };
        this.drumMachineNames[kind] = {
          kick: pick([/^kick$/i, /kick/i], "kick"),
          snare: pick([/^snare-m$/i, /^snare$/i, /snare/i], "snare"),
          snareGhost: pick([/^snare-l$/i, /snare/i], "snare"),
          crossStick: pick([/rim|sidestick|stick/i, /clap/i, /snare/i], "snare"),
          hihat: pick([/hihat.*clos/i, /closed/i, /hh.*c/i, /hihat/i], "hihat"),
          hihatFoot: pick([/hihat.*clos/i, /closed/i, /hh.*c/i, /hihat/i], "hihat"),
          ride: pick([/ride/i, /crash/i, /cymbal/i], "ride"),
          rideBell: pick([/bell|ride/i, /crash/i, /cymbal/i], "ride"),
          crash: pick([/crash/i, /cymbal/i, /ride/i], "crash"),
        };
        this.drumMachines[kind] = created;
      } catch {
        delete this.drumMachineLoading[kind];
      }
    })();
    this.drumMachineLoading[kind] = pending;
    return pending;
  }

  private syncRoomAndDrums(): void {
    const now = this.context.currentTime;
    const feel = this.currentFeel;
    const roomPct = this.masteringSettings.room / 100;
    const styleRoom =
      feel === "funk"
        ? 0.22
        : feel === "samba" || feel === "afro"
          ? 0.26
          : feel === "bossa"
            ? 0.34
            : feel === "ballad"
              ? 0.46
              : 0.48;
    if (this.roomGain) {
      this.roomGain.gain.setTargetAtTime(roomPct * styleRoom, now, 0.03);
    }
    const punch = this.masteringSettings.drumPunch / 100;
    if (this.drumsComp && this.drumsMakeup) {
      const baseThresh = feel === "funk" ? -22 : -12;
      const baseRatio = feel === "funk" ? 4.5 : 2.0;
      this.drumsComp.threshold.setTargetAtTime(baseThresh - punch * (feel === "funk" ? 14 : 10), now, 0.03);
      this.drumsComp.ratio.setTargetAtTime(baseRatio + punch * (feel === "funk" ? 4.5 : 2.8), now, 0.03);
      this.drumsComp.knee.setTargetAtTime(feel === "funk" ? 3 : 6, now, 0.03);
      this.drumsComp.attack.setTargetAtTime(feel === "funk" ? 0.005 : 0.012, now, 0.03);
      this.drumsComp.release.setTargetAtTime(feel === "funk" ? 0.055 : 0.11, now, 0.03);
      this.drumsMakeup.gain.setTargetAtTime(1 + (feel === "funk" ? 0.25 : 0) + punch * (feel === "funk" ? 0.55 : 0.22), now, 0.03);
    }
  }

  private applyReverbSends(): void {
    const now = this.context.currentTime;
    for (const { id } of CHANNELS) {
      const strip = this.strips[id];
      if (!strip) continue;
      const { reverb } = this.mix.channels[id];
      const drumScale = isDrumPart(id) ? channelGain(this.mix, "drums") : 1;
      strip.send.gain.setTargetAtTime((reverb / 200) * this.reverbStyleScale * drumScale, now, 0.02);
    }
  }

  private seedAutoTracking(mix: MixSettings): void {
    this.autoMasterVol = mix.master;
    this.masterCeilingVol = mix.master;
    this.masterGuardDb = 0;
    this.lastAutoGain = mix.autoGain;
    this.channelBiasDb = {};
    this.activeAuto = {};
    for (const { id } of CHANNELS) this.autoVolumes[id] = mix.channels[id].volume;
    this.trackingSeeded = true;
  }

  /** Resets any manual auto-balance offset after a fader double-click reset or full mixer reset. */
  resetAutoTracking(id?: ChannelId | "master"): void {
    if (!id) {
      this.seedAutoTracking(this.mix);
      this.faderCooldownUntil = {};
      return;
    }
    if (id === "master") {
      this.masterCeilingVol = this.mix.master;
      this.autoMasterVol = this.mix.master;
      this.masterGuardDb = 0;
      this.faderCooldownUntil.master = 0;
      this.activeAuto.master = false;
      return;
    }
    this.channelBiasDb[id] = 0;
    this.autoVolumes[id] = this.mix.channels[id].volume;
    this.faderCooldownUntil[id] = 0;
    this.activeAuto[id] = false;
  }

  /** Applies the mixer settings; safe to call while playing. */
  setMix(mix: MixSettings): void {
    this.mix = mix;
    if (!this.trackingSeeded) {
      this.seedAutoTracking(mix);
    } else if (!this.lastAutoGain && mix.autoGain) {
      this.seedAutoTracking(mix);
    } else if (mix.autoGain) {
      const nowMs = typeof performance !== "undefined" ? performance.now() : 0;
      for (const { id } of CHANNELS) {
        if (AUTO_TARGETS[id] === undefined) continue;
        const newVol = mix.channels[id].volume;
        const oldVol = this.autoVolumes[id] ?? newVol;
        if (Math.abs(newVol - oldVol) >= 0.01) {
          if (oldVol > 0 && newVol > 0) {
            const deltaDb = faderDb(newVol) - faderDb(oldVol);
            this.channelBiasDb[id] = Math.max(-24, Math.min(12, (this.channelBiasDb[id] ?? 0) + deltaDb));
          }
          this.autoVolumes[id] = newVol;
          this.faderCooldownUntil[id] = nowMs + 350;
        }
      }
      if (Math.abs(mix.master - this.autoMasterVol) >= 0.01) {
        this.masterCeilingVol = mix.master;
        this.autoMasterVol = mix.master;
        this.masterGuardDb = 0;
        this.faderCooldownUntil.master = nowMs + 350;
      }
    } else {
      this.masterGuardDb = 0;
      this.activeAuto = {};
    }
    this.lastAutoGain = mix.autoGain;

    if (!this.master) return;
    const now = this.context.currentTime;
    const ramp = (param: AudioParam, value: number) => param.setTargetAtTime(value, now, 0.01);
    ramp(this.master.gain, MASTER_GAIN * faderGain(mix.master));
    if (this.reverbGain) ramp(this.reverbGain.gain, (mix.reverbLevel / 100) * 0.72);
    if (this.reverbConv && mix.reverbDecay !== this.lastReverbDecay) {
      this.lastReverbDecay = mix.reverbDecay;
      this.reverbConv.buffer = makePlateImpulse(this.context, mix.reverbDecay);
    }
    for (const { id } of CHANNELS) {
      const strip = this.strips[id];
      if (!strip) continue;
      const { pan, reverb, eq } = mix.channels[id];
      const gain = channelGain(mix, id);
      ramp(strip.fader.gain, gain);
      ramp(strip.pan.pan, pan / 100);
      ramp(strip.eq.hpf.frequency, Math.max(10, eq.hpf));
      ramp(strip.eq.low.gain, eq.low);
      ramp(strip.eq.mid.gain, eq.mid);
      ramp(strip.eq.high.gain, eq.high);
      // A drum part's reverb also follows the drum channel it feeds and style dryness.
      ramp(strip.send.gain, (reverb / 200) * this.reverbStyleScale * (isDrumPart(id) ? channelGain(mix, "drums") : 1));
    }
  }

  private measureAnalyser(analyser: AnalyserNode): { peak: number; rms: number } {
    const samples = this.samples.subarray(0, analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    let peak = 0;
    let sumSq = 0;
    for (const x of samples) {
      const abs = Math.abs(x);
      if (abs > peak) peak = abs;
      sumSq += x * x;
    }
    return { peak, rms: Math.sqrt(sumSq / samples.length) };
  }

  private updateAutoGain(dtSec: number): void {
    if (!this.mix.autoGain) return;
    const now = this.context.currentTime;
    const nowMs = typeof performance !== "undefined" ? performance.now() : 0;
    for (const { id } of CHANNELS) {
      const targetDb = AUTO_TARGETS[id];
      const strip = this.strips[id];
      if (targetDb === undefined || !strip?.preMeter) continue;
      if (nowMs < (this.faderCooldownUntil[id] ?? 0) || channelGain(this.mix, id) <= 0) {
        this.activeAuto[id] = false;
        continue;
      }
      const { rms } = this.measureAnalyser(strip.preMeter);
      // Integrate energy over ~4 measures so auto-leveling balances songs smoothly without pumping individual hits.
      const windowSec = Math.max(4, Math.min(12, (16 * 60) / Math.max(60, this.tempo)));
      let smoothedRms = rms;
      if (rms >= 0.01) {
        const prevSq = this.autoRmsAccum[id] ?? rms * rms;
        const alpha = 1 - Math.exp(-dtSec / (windowSec * 0.5));
        const nextSq = prevSq + (rms * rms - prevSq) * alpha;
        this.autoRmsAccum[id] = nextSq;
        smoothedRms = Math.sqrt(nextSq);
      } else {
        this.activeAuto[id] = false;
        continue;
      }
      const currVol = this.mix.channels[id].volume;
      const bounds = AUTO_BOUNDS[id] ?? ([-8, 6] as const);
      const downTau = id === "hihat" || id === "ride" || id === "crash" ? 3.2 : 5.5;
      const nextVol = stepFaderAuto(currVol, smoothedRms, targetDb, this.channelBiasDb[id] ?? 0, dtSec, bounds, downTau);
      if (Math.abs(nextVol - currVol) >= 0.01) {
        this.mix.channels[id].volume = nextVol;
        this.autoVolumes[id] = nextVol;
        const g = faderGain(nextVol);
        strip.fader.gain.setTargetAtTime(g, now, 0.08);
        this.activeAuto[id] = true;
        if (isDrumPart(id)) {
          const drumGain = channelGain(this.mix, "drums");
          strip.send.gain.setTargetAtTime((this.mix.channels[id].reverb / 200) * this.reverbStyleScale * drumGain, now, 0.08);
        }
        if (id === "drums") {
          const drumGain = channelGain(this.mix, "drums");
          for (const part of DRUM_CHANNELS) {
            const pStrip = this.strips[part];
            if (pStrip) pStrip.send.gain.setTargetAtTime((this.mix.channels[part].reverb / 200) * this.reverbStyleScale * drumGain, now, 0.08);
          }
        }
      } else {
        this.activeAuto[id] = false;
      }
    }
    if (this.master && this.masterMeter && this.mix.master > 0 && nowMs >= (this.faderCooldownUntil.master ?? 0)) {
      const { peak } = this.measureAnalyser(this.masterMeter);
      const ceilingDb = faderDb(this.masterCeilingVol);
      const currDb = faderDb(this.mix.master);
      const nextDb = stepMasterGuard(currDb, peak, dtSec, ceilingDb);
      const nextVol = dbToFader(nextDb);
      this.masterGuardDb = nextDb - ceilingDb;
      this.activeAuto.master = this.masterGuardDb <= -0.2;
      if (Math.abs(nextVol - this.mix.master) >= 0.01) {
        this.mix.master = nextVol;
        this.autoMasterVol = nextVol;
        this.master.gain.setTargetAtTime(MASTER_GAIN * faderGain(nextVol), now, 0.04);
      }
    }
  }

  /** Measures each channel's live FFT spectrum (if playing) and applies clean anti-mud Auto-EQ. */
  autoBalanceEq(mix: MixSettings): number {
    let analyzed = 0;
    const nyquist = this.context.sampleRate / 2;
    for (const { id } of CHANNELS) {
      const strip = this.strips[id];
      let bands: SpectralBands | undefined;
      if (strip?.preMeter && this.playing) {
        const bins = new Float32Array(strip.preMeter.frequencyBinCount);
        strip.preMeter.getFloatFrequencyData(bins);
        const avgBand = (loHz: number, hiHz: number) => {
          const i0 = Math.max(0, Math.floor((loHz / nyquist) * bins.length));
          const i1 = Math.min(bins.length - 1, Math.ceil((hiHz / nyquist) * bins.length));
          let sum = 0;
          let count = 0;
          for (let i = i0; i <= i1; i++) {
            const v = bins[i];
            if (Number.isFinite(v) && v > -120) {
              sum += Math.pow(10, v / 10);
              count++;
            }
          }
          return count > 0 && sum > 0 ? 10 * Math.log10(sum / count) : -90;
        };
        const body = avgBand(480, 2500);
        if (body > -72) {
          bands = {
            sub: avgBand(25, 150),
            mud: avgBand(150, 480),
            body,
            high: avgBand(2500, 12000),
          };
          analyzed++;
        }
      }
      mix.channels[id].eq = computeAutoEq(id, bands, this.currentFeel);
    }
    this.setMix(mix);
    return analyzed;
  }

  /** Live auto-mix status for a bus: bias/guard dB offset and whether the fader is actively riding. */
  autoState(id: ChannelId | "master"): { db: number; active: boolean } {
    if (id === "master") return { db: this.masterGuardDb, active: this.activeAuto.master ?? false };
    return { db: this.channelBiasDb[id] ?? 0, active: this.activeAuto[id] ?? false };
  }

  /** Live auto-gain compensation or user bias on a bus (dB). */
  autoGainDb(id: ChannelId | "master"): number {
    return this.autoState(id).db;
  }

  /** Live pre-fader FFT spectrum for the mixer EQ overlay. */
  channelSpectrum(id: ChannelId): { bins: Float32Array; nyquist: number } | undefined {
    const meter = this.strips[id]?.preMeter;
    if (!meter || !this.playing) return undefined;
    const bins = new Float32Array(meter.frequencyBinCount);
    meter.getFloatFrequencyData(bins);
    return { bins, nyquist: this.context.sampleRate / 2 };
  }

  /** Peak of a channel over the last moment, 0 to 1. */
  level(id: ChannelId | "master"): number {
    const meter = id === "master" ? this.masterMeter : this.strips[id]?.meter;
    return meter ? this.measureAnalyser(meter).peak : 0;
  }

  private async loadCached<K extends string>(
    cache: Partial<Record<K, Smplr>>,
    key: K,
    create: () => { instrument: Smplr; volume?: number },
  ): Promise<Smplr> {
    let instrument = cache[key];
    if (!instrument) {
      const created = create();
      instrument = created.instrument;
      cache[key] = instrument;
      try {
        await instrument.ready;
      } catch (err) {
        if (cache[key] === instrument) delete cache[key];
        throw err;
      }
      if (created.volume !== undefined) instrument.output.volume = created.volume;
    }
    await instrument.ready;
    return instrument;
  }

  private syncKeysRoute(): void {
    if (!this.keysAmp || !this.keysDry) return;
    const now = this.context.currentTime;
    const useAmp = this.guitarSettings.ampForKeys;
    // Pad keys slightly (-2.5 dB) before the amp so dense 4-note chords stay clean in the headroom sweet spot.
    this.keysAmp.gain.setTargetAtTime(useAmp ? 0.75 : 0, now, 0.015);
    this.keysDry.gain.setTargetAtTime(useAmp ? 0 : 1, now, 0.015);
    if (this.tremoloDepth) {
      const hasTrem = this.currentCompSound === "epiano" || this.currentCompSound === "rhodes";
      this.tremoloDepth.gain.setTargetAtTime(hasTrem ? 0.06 : 0, now, 0.03);
    }
  }

  /** Updates guitar & keys amp, cabinet, spring reverb, chorus, and artifact levels live. */
  setGuitarRig(settings: GuitarRigSettings): void {
    this.guitarSettings = settings;
    this.guitarRig?.apply(settings);
    this.syncKeysRoute();
  }

  /** Updates the electric bass amp live. */
  setBassRig(settings: BassRigSettings): void {
    this.bassRigSettings = settings;
    this.bassRig?.apply(settings);
  }

  /** Updates master bus glue, tape warmth, M/S width, room mic, drum punch, and tone live. */
  setMastering(settings: MasteringSettings): void {
    this.masteringSettings = settings;
    this.mastering?.apply(settings);
    this.syncRoomAndDrums();
  }

  private async loadFatboyWithFallback(sfName: string, destination: AudioNode, volume: number): Promise<Smplr> {
    const storage = this.storage;
    const url = `https://gleitz.github.io/midi-js-soundfonts/FatBoy/${sfName}-mp3.js`;
    let instrument = Soundfont(this.context, { instrumentUrl: url, destination, storage });
    try {
      await instrument.ready;
    } catch {
      instrument = Soundfont(this.context, { kit: "FluidR3_GM", instrument: sfName, destination, storage });
      await instrument.ready;
    }
    instrument.output.volume = volume;
    return instrument;
  }

  private async ensureMutedGuitar(): Promise<void> {
    if (this.mutedGuitar) return;
    const baseDest = this.guitarRig?.input ?? this.strips.chords!.input;
    const dest = this.filterChain(
      [
        { type: "highpass", frequency: 320, q: 0.7 },
        { type: "peaking", frequency: 2400, q: 1.1, gain: 3 },
      ],
      baseDest,
    );
    const muted = Soundfont(this.context, { kit: "FluidR3_GM", instrument: "electric_guitar_muted", destination: dest, storage: this.storage });
    try {
      await muted.ready;
      muted.output.volume = LEVEL.chords - 4;
      this.mutedGuitar = muted;
    } catch {
      // Optional muted chuck layer.
    }
  }

  private async loadCompSound(sound: CompSound): Promise<Smplr> {
    if (sound === "piano") return this.comps.piano!;
    if (sound === "guitar") {
      if (this.currentFeel === "funk") void this.ensureMutedGuitar();
      return this.loadGuitarPack(this.guitarSettings.pack);
    }
    const cached = this.comps[sound];
    if (cached) {
      await cached.ready;
      return cached;
    }
    const destination = this.strips.chords!.input;
    const keysDest = this.keysBus ?? destination;
    const storage = this.storage;
    let instrument: Smplr;
    if (sound === "epiano") {
      instrument = ElectricPiano(this.context, { instrument: "WurlitzerEP200", destination: keysDest, volume: LEVEL.chords, storage });
      await instrument.ready;
    } else if (sound === "cp80") {
      instrument = ElectricPiano(this.context, { instrument: "CP80", destination: keysDest, volume: LEVEL.chords, storage });
      await instrument.ready;
    } else if (sound === "rhodes") {
      instrument = await this.loadFatboyWithFallback("electric_piano_1", keysDest, LEVEL.chords);
    } else if (sound === "clavinet") {
      instrument = await this.loadFatboyWithFallback("clavinet", keysDest, LEVEL.chords - 4);
    } else if (sound === "funk-guitar") {
      const stratDest = this.guitarRig?.input ?? destination;
      instrument = Soundfont(this.context, { kit: "FluidR3_GM", instrument: "electric_guitar_clean", destination: stratDest, storage });
      await instrument.ready;
      instrument.output.volume = LEVEL.chords - 2;
      void this.ensureMutedGuitar();
    } else if (sound === "vibraphone") {
      instrument = Mallet(this.context, { instrument: "Vibraphone - Soft Mallets", destination, volume: LEVEL.chords, storage });
      await instrument.ready;
    } else {
      const dest = sound === "organ" ? keysDest : sound === "nylon" || sound === "acoustic-guitar" ? (this.acousticDest ?? destination) : destination;
      instrument = Soundfont(this.context, { instrument: COMP_SOUNDFONTS[sound], destination: dest, storage });
      await instrument.ready;
      instrument.output.volume = sound === "organ" ? LEVEL.chords - 12 : LEVEL.chords;
    }
    this.comps[sound] = instrument;
    return instrument;
  }

  private async loadGuitarPack(pack: GuitarSamplePack): Promise<Smplr> {
    const cached = this.guitarPacks[pack];
    if (cached) {
      await cached.ready;
      return cached;
    }
    const spec = GUITAR_PACKS[pack];
    const destination = this.guitarRig?.input ?? this.strips.chords!.input;
    const storage = this.storage;
    let instrument = "url" in spec
      ? Soundfont(this.context, { instrumentUrl: spec.url, destination, storage })
      : Soundfont(this.context, { kit: spec.kit, instrument: spec.instrument, destination, storage });
    try {
      await instrument.ready;
    } catch {
      instrument = Soundfont(this.context, { kit: "FluidR3_GM", instrument: "electric_guitar_jazz", destination, storage });
      await instrument.ready;
    }
    instrument.output.volume = LEVEL.chords;
    this.guitarPacks[pack] = instrument;
    return instrument;
  }

  private async loadBassSound(sound: BassSound): Promise<Smplr> {
    const cached = this.basses[sound];
    if (cached) {
      await cached.ready;
      return cached;
    }
    const destination = this.strips.bass!.input;
    const storage = this.storage;
    let instrument: Smplr;
    if (sound === "upright" || sound === "arco") {
      instrument = Smolken(this.context, {
        instrument: sound === "arco" ? "Arco" : "Pizzicato",
        volume: sound === "arco" ? LEVEL.bass + 6 : LEVEL.bass,
        destination,
        storage,
      });
      await instrument.ready;
    } else {
      const sfMap: Record<Exclude<BassSound, "upright" | "arco">, string> = {
        electric: "electric_bass_finger",
        pick: "electric_bass_pick",
        slap: "slap_bass_1",
        fretless: "fretless_bass",
        acoustic: "acoustic_bass",
      };
      const rigDest = this.bassRig?.input ?? destination;
      instrument = await this.loadFatboyWithFallback(sfMap[sound], rigDest, 100);
    }
    this.basses[sound] = instrument;
    return instrument;
  }

  /** Loads the chord instrument if needed and switches to it seamlessly (safe while playing). */
  async useSound(sound: CompSound): Promise<void> {
    const req = ++this.compReq;
    const instrument = await this.loadCompSound(sound);
    if (req !== this.compReq) return;
    this.currentCompSound = sound;
    this.syncKeysRoute();
    if (this.piano !== instrument) {
      this.piano?.stop();
      this.piano = instrument;
    }
  }

  /** Loads the bass instrument if needed and switches to it seamlessly (safe while playing). */
  async useBassSound(sound: BassSound): Promise<void> {
    const req = ++this.bassReq;
    const instrument = await this.loadBassSound(sound);
    if (req !== this.bassReq) return;
    this.currentBassSound = sound;
    if (this.bass !== instrument) {
      this.bass?.stop();
      this.bass = instrument;
    }
  }

  /** Loads the melody instrument if needed and switches to it seamlessly (safe while playing). */
  async useSoloist(name: Soloist): Promise<void> {
    const req = ++this.soloistReq;
    const destination = this.strips.melody!.input;
    let instrument: Smplr;
    if (name === "electric_bass_finger" || name === "fretless_bass") {
      if (!this.soloists[name]) {
        this.soloists[name] = await this.loadFatboyWithFallback(name, destination, LEVEL.melody + 8);
      }
      instrument = this.soloists[name]!;
      await instrument.ready;
    } else {
      instrument = await this.loadCached(this.soloists, name, () => {
        const storage = this.storage;
        if (name === "vibraphone") {
          return { instrument: Mallet(this.context, { instrument: "Vibraphone - Soft Mallets", volume: LEVEL.melody, destination, storage }) };
        }
        return {
          instrument: Soundfont(this.context, { instrument: name, destination, storage }),
          volume: LEVEL.melody,
        };
      });
    }
    if (req !== this.soloistReq) return;
    if (this.soloist !== instrument) {
      this.soloist?.stop();
      this.soloist = instrument;
    }
  }

  /** Plays single notes on the instrument of a part, to hear what was written. */
  preview(part: "melody" | "piano" | "bass", notes: number[]): void {
    void this.context.resume();
    const time = this.context.currentTime + 0.02;
    const target = part === "melody" ? this.soloist : part === "bass" ? this.bass : this.piano;
    for (const note of notes) target?.start({ note, velocity: 76, time, duration: 0.6 });
  }

  /**
   * Plays bass notes through the same path as the performance, so that a preview sounds as it does in the
   * band: with the articulations, the muted strokes and, on the slap bass, the slap and the pop.
   * @param events the notes, with beats counted from 0
   * @param tempo beats per minute
   */
  previewBass(events: NoteEvent[], tempo: number): void {
    void this.context.resume();
    if (!this.playing) this.tempo = tempo;
    const start = this.context.currentTime + 0.05;
    const seconds = 60 / tempo;
    for (const e of events) this.schedule(e, start + e.beat * seconds, e.duration * seconds);
  }

  /** Plays one chord on the chord instrument, to compare voicings. */
  audition(notes: number[]): void {
    void this.context.resume();
    const time = this.context.currentTime + 0.05;
    for (const note of notes) this.piano?.start({ note, velocity: 72, time, duration: 1.4 });
  }

  get playing(): boolean {
    return this.timer !== undefined;
  }

  /** The beat (from the start of the count-in) that sounds at a time on the clock of the context; undefined when not playing. */
  beatAt(time: number): number | undefined {
    if (!this.playing) return undefined;
    const played = time - this.startTime;
    const position = played - this.looped;
    return unwarpBeat(((played < this.jumpAt ? position + this.jumpShift : position) * this.tempo) / 60, this.timingOpts);
  }

  /**
   * Starts the band. `from` is a beat (counted from the start of the count-in) to start at
   * instead of the beginning. `track` is a recording that sounds through the channel "Your solo":
   * `offset` is the time, in seconds from the beginning of the performance, at which its first
   * sample sounds (negative if it begins before the performance does).
   */
  play(events: NoteEvent[], timing: TimingOptions, loop?: Loop, options?: { from?: number; track?: { buffer: AudioBuffer; offset: number } }): void {
    this.stop();
    void this.context.resume();
    this.tempo = timing.tempo;
    this.setLoop(loop);
    this.enqueue(events, timing);
    const from = (warpBeat(Math.max(0, options?.from ?? 0), this.timingOpts) * 60) / timing.tempo;
    this.startTime = this.context.currentTime + 0.15 - from;
    this.scheduledUntil = from;
    if (from > 0) this.seekQueue(from);
    this.looped = 0;
    this.jumpAt = -1;
    const track = options?.track;
    if (track && this.strips.you) {
      const source = this.context.createBufferSource();
      source.buffer = track.buffer;
      source.connect(this.strips.you.input);
      const when = this.startTime + track.offset;
      const now = this.context.currentTime;
      if (when >= now) source.start(when);
      else if (now - when < track.buffer.duration) source.start(now, now - when);
      this.track = source;
    }
    const tick = () => {
      const played = this.context.currentTime - this.startTime;
      // Notes up to `sent` (song seconds) are with Web Audio; `ahead` is how far they should go.
      let sent = this.scheduledUntil;
      let ahead = Math.max(sent, played - this.looped + LOOKAHEAD_S);
      // The cut lies a little before the bar lines, so a note that is placed a few
      // milliseconds early belongs to the pass in which its bar sounds.
      const seconds = (beat: number) => (warpBeat(beat, this.timingOpts) * 60) / this.tempo - CUT_S;
      const loop = this.loop && { from: seconds(this.loop.from), to: seconds(this.loop.to), lead: this.loop.lead === undefined ? undefined : seconds(this.loop.lead) };
      for (;;) {
        // Where time jumps to the start of the loop: at its end; before it, at the end
        // of the count-in; when the loop was set behind the sounding place, at once.
        let edge = Infinity;
        if (loop && sent < loop.from) edge = loop.lead === undefined ? Infinity : Math.max(loop.lead, sent);
        else if (loop) edge = sent > loop.to ? sent : loop.to;
        const limit = Math.min(ahead, edge);
        while (this.nextIndex < this.queue.length && this.queue[this.nextIndex].start < limit) {
          const item = this.queue[this.nextIndex++];
          this.schedule(item.e, this.startTime + this.looped + item.start, item.duration);
        }
        while (this.nextArtifactIndex < this.artifactQueue.length && this.artifactQueue[this.nextArtifactIndex].start < limit) {
          const item = this.artifactQueue[this.nextArtifactIndex++];
          const isGuitar = this.currentCompSound === "guitar" || this.currentCompSound === "funk-guitar" || this.currentCompSound === "nylon" || this.currentCompSound === "acoustic-guitar";
          if (this.guitarRig && isGuitar) {
            const dest = this.currentCompSound === "guitar" || this.currentCompSound === "funk-guitar" ? this.guitarRig.input : (this.acousticDest ?? this.strips.chords!.input);
            this.guitarRig.triggerArtifact(item.a.kind, this.startTime + this.looped + item.start, item.a.velocity, item.a.pitchHint, dest);
          }
        }
        sent = limit;
        if (!loop || ahead < edge) break;
        const shift = edge - loop.from;
        this.jumpAt = edge + this.looped;
        this.jumpShift = shift;
        this.looped += shift;
        ahead = loop.from + (ahead - edge);
        sent = loop.from;
        const next = this.queue.findIndex((q) => q.start >= loop.from);
        this.nextIndex = next < 0 ? this.queue.length : next;
        const nextArt = this.artifactQueue.findIndex((q) => q.start >= loop.from);
        this.nextArtifactIndex = nextArt < 0 ? this.artifactQueue.length : nextArt;
        this.onLoopWrap?.();
      }
      this.scheduledUntil = sent;
      const position = played - this.looped;
      // Until the jump is heard, the sounding place is the one before it.
      const shown = played < this.jumpAt ? position + this.jumpShift : position;
      this.updateAutoGain(TICK_MS / 1000);
      this.onBeat?.(unwarpBeat((shown * this.tempo) / 60, this.timingOpts));
      const last = this.queue[this.queue.length - 1];
      if (!this.loop && (!last || shown > last.start + last.duration + 3)) {
        this.stop();
        this.onEnd?.();
      }
    };
    tick();
    this.timer = window.setInterval(tick, TICK_MS);
  }

  /**
   * Replaces the notes that have not been scheduled yet, for live changes while
   * playing. A new tempo starts at the sounding beat.
   */
  update(events: NoteEvent[], timing: TimingOptions): void {
    if (!this.playing) return;
    if (timing.tempo !== this.tempo) {
      const now = this.context.currentTime;
      const factor = this.tempo / timing.tempo;
      this.startTime = now - (now - this.startTime) * factor;
      this.looped *= factor;
      this.jumpShift *= factor;
      this.jumpAt *= factor;
      this.scheduledUntil *= factor;
      this.tempo = timing.tempo;
    }
    this.enqueue(events, timing);
  }

  /** Sets or clears the stretch that repeats; changes count from the next pass. */
  setLoop(loop?: Loop): void {
    this.loop = loop && loop.to > loop.from ? loop : undefined;
  }

  private enqueue(events: NoteEvent[], timing: TimingOptions): void {
    const maxBeat = events.reduce((m, e) => Math.max(m, e.beat + e.duration), 32);
    const tempoMap = timing.tempoMap ?? buildTempoMap(maxBeat, timing.driftAt ?? (() => timing.drift ?? 0), timing.driftSeed ?? 1);
    const resolved: TimingOptions = { ...timing, tempoMap };
    this.timingOpts = resolved;
    this.queue = events.map((e) => ({ e, ...eventTime(e, resolved) })).sort((a, b) => a.start - b.start);
    this.artifactQueue = extractGuitarArtifacts(events)
      .map((a) => ({ a, start: (warpBeat(a.beat, resolved) * 60) / resolved.tempo }))
      .sort((a, b) => a.start - b.start);
    this.seekQueue(this.scheduledUntil);
  }

  private seekQueue(seconds: number): void {
    const index = this.queue.findIndex((q) => q.start >= seconds);
    this.nextIndex = index < 0 ? this.queue.length : index;
    const artIdx = this.artifactQueue.findIndex((q) => q.start >= seconds);
    this.nextArtifactIndex = artIdx < 0 ? this.artifactQueue.length : artIdx;
  }

  stop(): void {
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.timer = undefined;
    this.scheduledUntil = 0;
    this.looped = 0;
    this.jumpAt = -1;
    this.jumpShift = 0;
    this.nextIndex = 0;
    this.nextArtifactIndex = 0;
    try {
      this.track?.stop();
    } catch {
      // Not started, or already stopped.
    }
    this.track = undefined;
    this.piano?.stop();
    this.mutedGuitar?.stop();
    this.bass?.stop();
    this.soloist?.stop();
    for (const kit of Object.values(this.kits)) kit?.stop();
    for (const dmMap of Object.values(this.drumMachines)) {
      if (dmMap) for (const kit of Object.values(dmMap)) kit?.stop();
    }
  }

  private schedule(e: NoteEvent, time: number, duration: number): void {
    if (e.instrument === "drums") {
      const piece = e.piece!;
      const map = DRUM_MAP[piece];
      let velocity = Math.round(e.velocity * map.gain);
      let drumDuration: number | undefined;
      const straight = e.straight === 1;

      if (piece === "hihat" || piece === "hihatFoot") {
        // Anti-machine-gun dynamic tip-vs-shoulder filter and subtle velocity variation on 16ths.
        const normVel = Math.max(0, Math.min(1, (e.velocity - 30) / 70));
        const jitter = 0.91 + ((Math.round(time * 1237) % 19) / 100);
        if (this.hihatDynamicLpf) {
          const cutoff = (4400 + normVel * 6400) * jitter;
          this.hihatDynamicLpf.frequency.setTargetAtTime(cutoff, Math.max(this.context.currentTime, time), 0.003);
        }
        const velJitter = 0.96 + ((Math.round(time * 733) % 9) / 100);
        velocity = Math.max(1, Math.min(127, Math.round(velocity * velJitter)));
      } else if ((piece === "snare" || piece === "snareGhost") && this.snareSnapEq) {
        const norm = Math.max(0, Math.min(1, (e.velocity - 24) / 76));
        const punchScale = 0.4 + (this.masteringSettings.drumPunch / 100) * 0.9;
        this.snareSnapEq.gain.setTargetAtTime((-2 + norm * 6.5) * punchScale, Math.max(this.context.currentTime, time), 0.003);
      } else if (piece === "kick" && this.kickPunchEq) {
        const norm = Math.max(0, Math.min(1, (e.velocity - 40) / 60));
        const punchScale = 0.4 + (this.masteringSettings.drumPunch / 100) * 0.9;
        this.kickPunchEq.gain.setTargetAtTime((-1 + norm * 4.5) * punchScale, Math.max(this.context.currentTime, time), 0.003);
      }

      if (straight && this.currentFeel === "funk") {
        // Tight dead-dry funk kit: choke baked-in VCSL room tails on cymbals, hat, snare, and kick
        // so heavy drum-bus compression pumps the attack instead of lifting hall ambience.
        if (piece === "hihat") drumDuration = e.duration >= 0.35 ? 0.26 : 0.075;
        else if (piece === "hihatFoot") drumDuration = 0.06;
        else if (piece === "ride") drumDuration = 0.35;
        else if (piece === "rideBell") drumDuration = 0.28;
        else if (piece === "crash") drumDuration = 0.75;
        else if (piece === "kick") drumDuration = 0.2;
        else if (piece === "snare") drumDuration = e.tag === "hit" ? 0.28 : 0.16;
        else if (piece === "snareGhost") drumDuration = 0.075;
      } else if (straight) {
        if (piece === "hihat") drumDuration = this.currentFeel === "samba" ? 0.12 : 0.16;
        else if (piece === "snareGhost") drumDuration = 0.14;
        else if (piece === "kick") drumDuration = 0.34;
        else if (piece === "ride") drumDuration = 0.9;
        else if (piece === "rideBell") drumDuration = 0.55;
      } else {
        // Suspended-cymbal stand-ins ring very long at fast tempos; cap ride hits gently.
        drumDuration = piece === "ride" ? 0.9 : piece === "rideBell" ? 1.0 : undefined;
      }

      const dmKind = this.activeDrumMachineKind();
      const dmKit = dmKind ? this.drumMachines[dmKind]?.[map.channel] : undefined;
      if (dmKind && dmKit) {
        const noteName = this.drumMachineNames[dmKind]?.[piece] ?? piece;
        const openHat = piece === "hihat" && e.duration >= 0.35;
        const openCandidate = openHat ? dmKit.getGroupNames().concat(dmKit.getSampleNames()).find((n) => /hihat.*open|open/i.test(n)) : undefined;
        dmKit.start({
          note: openCandidate ?? noteName,
          velocity,
          time,
          ...(drumDuration !== undefined ? { duration: drumDuration } : {}),
        });
        return;
      }

      this.kits[map.channel]?.start({
        note: map.note,
        velocity,
        time,
        ...(drumDuration !== undefined ? { duration: drumDuration } : {}),
      });
      return;
    }

    if (e.instrument === "bass") {
      // A muted stroke is made by the rig itself: a quiet note of the sampled bass would sound hollow.
      if (this.bassRig && e.midi !== undefined && (e.tag === "skip" || e.art === "dead")) {
        this.bassRig.playDead(time, e.midi, e.velocity);
        return;
      }
      // Slap bass: the thumb and the finger strike with a sound of their own, laid over the sampled note.
      if (this.bassRig && e.midi !== undefined && this.currentBassSound === "slap" && (e.art === "slap" || e.art === "pop")) {
        this.bassRig.playSnap(time, e.midi, e.velocity, e.art);
      }
      if (this.bassRig && this.currentBassSound !== "upright" && this.currentBassSound !== "arco") {
        this.bassRig.shapeNote(time, e.velocity, duration, e.tag === "skip" || e.velocity < 66 || e.art === "dead" || e.art === "ghost", e.art === "pop" ? 2.4 : e.art === "slap" ? 1.7 : 1);
      }
      // The phrasing (bassPhrasing.ts): how the note is damped and how dull it sounds.
      const voice = bassArticulation(e.art);
      const length = voice.maxBeats === undefined ? duration : Math.min(duration, voice.maxBeats * (60 / this.tempo));
      this.bass?.start({
        note: e.midi!,
        velocity: e.velocity,
        time,
        duration: length,
        ...(voice.lpfCutoffHz !== undefined ? { lpfCutoffHz: voice.lpfCutoffHz } : {}),
        ...(voice.ampRelease !== undefined ? { ampRelease: voice.ampRelease } : {}),
      });
      return;
    }

    if (e.instrument === "piano") {
      this.guitarRig?.triggerWah(time, e.velocity);
      const isFunkChuck =
        (this.currentCompSound === "funk-guitar" || (this.currentCompSound === "guitar" && this.currentFeel === "funk")) &&
        (e.tag === "chuck" || (e.tag === "approach" && e.duration <= 0.2)) &&
        this.mutedGuitar;
      if (this.keysDynamicLpf && (this.currentCompSound === "epiano" || this.currentCompSound === "rhodes" || this.currentCompSound === "clavinet" || this.currentCompSound === "cp80" || this.currentCompSound === "organ")) {
        const norm = Math.max(0, Math.min(1, (e.velocity - 32) / 68));
        this.keysDynamicLpf.frequency.setTargetAtTime(1800 + norm * 4800, Math.max(this.context.currentTime, time), 0.005);
      }
      const target = isFunkChuck ? this.mutedGuitar : this.piano;
      target?.start({ note: e.midi!, velocity: e.velocity, time, duration });
      return;
    }

    this.soloist?.start({ note: e.midi!, velocity: e.velocity, time, duration });
  }
}
