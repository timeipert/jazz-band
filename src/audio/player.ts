// Browser playback of a performance with sampled instruments (smplr, Web Audio).
// Samples are fetched at runtime from the public smplr sample hosts.

import { Reverb, Smolken, Soundfont, SplendidGrandPiano, Versilian } from "smplr";
import type { Smplr } from "smplr";
import { eventTime } from "../engine/timing";
import type { TimingOptions } from "../engine/timing";
import type { CompInstrument, DrumPiece, NoteEvent } from "../engine/types";
import { CHANNELS, channelGain, defaultMix, DRUM_CHANNELS, faderGain, isDrumPart } from "./mix";
import type { ChannelId, DrumChannel, MixSettings } from "./mix";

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
const LEVEL = { chords: 100, bass: 58, drums: 118, melody: 100 };

/** Soundfont instruments that can play the melody. */
export const SOLOISTS = {
  vibraphone: "Vibraphone",
  flute: "Flute",
  trumpet: "Trumpet",
  tenor_sax: "Tenor saxophone",
  clarinet: "Clarinet",
} as const;
export type Soloist = keyof typeof SOLOISTS;
const MASTER_GAIN = 0.45;

/** The audio nodes of one mixer channel: input → fader → pan → bus, with a reverb send and a meter. */
interface Strip {
  input: GainNode;
  pan: StereoPannerNode;
  send: GainNode;
  meter: AnalyserNode;
}

interface QueueItem {
  e: NoteEvent;
  start: number;
  duration: number;
}

/** General-MIDI soundfonts (MusyngKite) for the chord instruments other than the grand piano. */
const SOUNDFONTS = {
  epiano: "electric_piano_1",
  guitar: "electric_guitar_jazz",
  nylon: "acoustic_guitar_nylon",
} as const;
export type CompSound = "piano" | keyof typeof SOUNDFONTS;

/** Which instrument plays the chords for a way of comping. A bossa on guitar uses nylon strings. */
export function compSound(comp: CompInstrument, bossa: boolean): CompSound {
  if (comp === "piano" || comp === "epiano") return comp;
  return bossa ? "nylon" : "guitar";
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
  /** The loaded chord instruments; `piano` is the one in use. */
  private comps: Partial<Record<CompSound, Smplr>> = {};
  private piano?: Smplr;
  private strips: Partial<Record<ChannelId, Strip>> = {};
  private mix: MixSettings = defaultMix();
  private bass?: Smplr;
  private soloists: Partial<Record<Soloist, Smplr>> = {};
  private soloist?: Smplr;
  private kits: Partial<Record<DrumChannel, Smplr>> = {};
  private timer?: number;
  /** Sum of all instruments before the limiter. */
  private master?: GainNode;
  private masterMeter?: AnalyserNode;
  private samples = new Float32Array(1024);
  private startTime = 0;
  private queue: QueueItem[] = [];
  private nextIndex = 0;
  /** Seconds from the start up to which notes have been handed to Web Audio. */
  private scheduledUntil = 0;
  private tempo = 120;
  /** Beats (from the start of the count-in) of a stretch that repeats until stopped. */
  private loop?: Loop;
  /** Seconds that the loop has added, so the song position is the time played minus this. */
  private looped = 0;
  /** Time played (seconds) at which the last jump is heard, and how far it went. */
  private jumpAt = -1;
  private jumpShift = 0;
  /** A recorded track that sounds with the band (the player's own solo), if one was given to `play`. */
  private track?: AudioBufferSourceNode;
  onBeat?: (beat: number) => void;
  onEnd?: () => void;

  async load(onStatus: (text: string) => void): Promise<void> {
    // Master bus: a little headroom and a limiter, so loud passages do not clip.
    const master = this.context.createGain();
    const limiter = this.context.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    master.connect(limiter).connect(this.context.destination);
    this.master = master;
    this.masterMeter = this.context.createAnalyser();
    limiter.connect(this.masterMeter);

    const reverb = new Reverb(this.context);
    await reverb.ready();
    reverb.connect(master);
    for (const { id } of CHANNELS) this.strips[id] = this.createStrip(reverb.input);
    // The parts of the drum kit feed the drum channel, the other channels the master.
    for (const { id } of CHANNELS) this.strips[id]!.pan.connect(isDrumPart(id) ? this.strips.drums!.input : master);
    this.setMix(this.mix);

    onStatus("Loading piano, bass and drum samples …");
    const to = (id: ChannelId) => this.strips[id]!.input;
    this.piano = SplendidGrandPiano(this.context, { volume: LEVEL.chords, destination: to("chords"), decayTime: 0.25 });
    this.bass = Smolken(this.context, { instrument: "Pizzicato", volume: LEVEL.bass, destination: to("bass") });
    for (const channel of DRUM_CHANNELS) {
      const notes = Object.values(DRUM_MAP).filter((d) => d.channel === channel).map((d) => d.note);
      this.kits[channel] = Versilian(this.context, {
        instrument: DRUM_SAMPLES[channel],
        volume: LEVEL.drums,
        destination: to(channel),
        notesToLoad: { notes },
      });
    }
    await Promise.all([this.piano.ready, this.bass.ready, ...Object.values(this.kits).map((k) => k!.ready)]);
    this.comps.piano = this.piano;
    onStatus("Ready.");
  }

  private createStrip(reverb: AudioNode): Strip {
    const input = this.context.createGain();
    const pan = this.context.createStereoPanner();
    const send = this.context.createGain();
    const meter = this.context.createAnalyser();
    input.connect(pan);
    input.connect(send).connect(reverb);
    pan.connect(meter);
    return { input, pan, send, meter };
  }

  /** Applies the mixer settings; safe to call while playing. */
  setMix(mix: MixSettings): void {
    this.mix = mix;
    if (!this.master) return;
    const now = this.context.currentTime;
    const ramp = (param: AudioParam, value: number) => param.setTargetAtTime(value, now, 0.01);
    ramp(this.master.gain, MASTER_GAIN * faderGain(mix.master));
    for (const { id } of CHANNELS) {
      const strip = this.strips[id];
      if (!strip) continue;
      const { pan, reverb } = mix.channels[id];
      const gain = channelGain(mix, id);
      ramp(strip.input.gain, gain);
      ramp(strip.pan.pan, pan / 100);
      // A drum part's reverb also follows the drum channel it feeds.
      ramp(strip.send.gain, (reverb / 200) * (isDrumPart(id) ? channelGain(mix, "drums") : 1));
    }
  }

  /** Peak of a channel over the last moment, 0 to 1. */
  level(id: ChannelId | "master"): number {
    const meter = id === "master" ? this.masterMeter : this.strips[id]?.meter;
    if (!meter) return 0;
    const samples = this.samples.subarray(0, meter.fftSize);
    meter.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const x of samples) peak = Math.max(peak, Math.abs(x));
    return peak;
  }

  /** Loads the chord instrument if needed and switches to it. */
  async useSound(sound: CompSound): Promise<void> {
    let instrument = this.comps[sound];
    if (!instrument && sound !== "piano") {
      instrument = Soundfont(this.context, { instrument: SOUNDFONTS[sound], destination: this.strips.chords!.input });
      this.comps[sound] = instrument;
      await instrument.ready;
      instrument.output.volume = LEVEL.chords;
    }
    await instrument!.ready;
    this.piano?.stop();
    this.piano = instrument;
  }

  /** Loads the melody instrument if needed and switches to it. */
  async useSoloist(name: Soloist): Promise<void> {
    let instrument = this.soloists[name];
    if (!instrument) {
      instrument = Soundfont(this.context, { instrument: name, destination: this.strips.melody!.input });
      this.soloists[name] = instrument;
      await instrument.ready;
      instrument.output.volume = LEVEL.melody;
    }
    await instrument.ready;
    this.soloist?.stop();
    this.soloist = instrument;
  }

  /** Plays single notes on the instrument of a part, to hear what was written. */
  preview(part: "melody" | "piano" | "bass", notes: number[]): void {
    void this.context.resume();
    const time = this.context.currentTime + 0.02;
    const target = part === "melody" ? this.soloist : part === "bass" ? this.bass : this.piano;
    for (const note of notes) target?.start({ note, velocity: 76, time, duration: 0.6 });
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
    return ((played < this.jumpAt ? position + this.jumpShift : position) * this.tempo) / 60;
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
    const from = (Math.max(0, options?.from ?? 0) * 60) / timing.tempo;
    this.startTime = this.context.currentTime + 0.15 - from;
    this.scheduledUntil = from;
    this.looped = 0;
    this.jumpAt = -1;
    this.enqueue(events, timing);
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
      const seconds = (beat: number) => (beat * 60) / this.tempo - CUT_S;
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
      }
      this.scheduledUntil = sent;
      const position = played - this.looped;
      // Until the jump is heard, the sounding place is the one before it.
      const shown = played < this.jumpAt ? position + this.jumpShift : position;
      this.onBeat?.((shown * this.tempo) / 60);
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
    this.queue = events.map((e) => ({ e, ...eventTime(e, timing) })).sort((a, b) => a.start - b.start);
    const index = this.queue.findIndex((q) => q.start >= this.scheduledUntil);
    this.nextIndex = index < 0 ? this.queue.length : index;
  }

  stop(): void {
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.timer = undefined;
    try {
      this.track?.stop();
    } catch {
      // Not started, or already stopped.
    }
    this.track = undefined;
    this.piano?.stop();
    this.bass?.stop();
    this.soloist?.stop();
    for (const kit of Object.values(this.kits)) kit?.stop();
  }

  private schedule(e: NoteEvent, time: number, duration: number): void {
    if (e.instrument === "drums") {
      const map = DRUM_MAP[e.piece!];
      // Drum samples ring out on their own; no duration is passed.
      this.kits[map.channel]?.start({ note: map.note, velocity: Math.round(e.velocity * map.gain), time });
    } else {
      const target = e.instrument === "piano" ? this.piano : e.instrument === "bass" ? this.bass : this.soloist;
      target?.start({ note: e.midi!, velocity: e.velocity, time, duration });
    }
  }
}
