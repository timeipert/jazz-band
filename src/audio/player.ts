// Browser playback of a performance with sampled instruments (smplr, Web Audio).
// Samples are fetched at runtime from the public smplr sample hosts.

import { Reverb, Smolken, Soundfont, SplendidGrandPiano, Versilian } from "smplr";
import type { Smplr } from "smplr";
import { eventTime } from "../engine/timing";
import type { TimingOptions } from "../engine/timing";
import type { CompInstrument, DrumPiece, Instrument, NoteEvent } from "../engine/types";

const VCSL = {
  cymbal: "Idiophones/Struck Idiophones/Suspended Cymbal 1",
  hihat: "Idiophones/Struck Idiophones/Hi-Hat Cymbal",
  snare: "Membranophones/Struck Membranophones/Snare Drum, Modern 1",
  kick: "Membranophones/Struck Membranophones/Bass Drum 1",
} as const;

/**
 * Which sample plays which drum piece. The Versilian Community Sample Library (VCSL)
 * has no jazz ride cymbal; a stick hit on a suspended cymbal stands in for it.
 */
const DRUM_MAP: Record<DrumPiece, { kit: keyof typeof VCSL; note: number; gain: number }> = {
  ride: { kit: "cymbal", note: 70, gain: 0.55 }, // stick hit
  rideBell: { kit: "cymbal", note: 69, gain: 0.6 },
  crash: { kit: "cymbal", note: 68, gain: 0.9 },
  hihat: { kit: "hihat", note: 42, gain: 0.8 },
  hihatFoot: { kit: "hihat", note: 44, gain: 0.8 },
  snare: { kit: "snare", note: 61, gain: 0.8 },
  snareGhost: { kit: "snare", note: 65, gain: 0.7 }, // light taps
  crossStick: { kit: "snare", note: 64, gain: 0.8 },
  kick: { kit: "kick", note: 60, gain: 0.8 },
};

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

const LOOKAHEAD_S = 0.3;
const TICK_MS = 40;

export class Player {
  readonly context = new AudioContext();
  /** The loaded chord instruments; `piano` is the one in use. */
  private comps: Partial<Record<CompSound, Smplr>> = {};
  private piano?: Smplr;
  private destination?: AudioNode;
  private reverb?: InstanceType<typeof Reverb>;
  private compVolume = 100;
  private bass?: Smplr;
  private kits: Partial<Record<keyof typeof VCSL, Smplr>> = {};
  private timer?: number;
  /** Sum of all instruments before the limiter; exposed for level meters. */
  master?: GainNode;
  private startTime = 0;
  private queue: QueueItem[] = [];
  private nextIndex = 0;
  /** Seconds from the start up to which notes have been handed to Web Audio. */
  private scheduledUntil = 0;
  private tempo = 120;
  onBeat?: (beat: number) => void;
  onEnd?: () => void;

  async load(onStatus: (text: string) => void): Promise<void> {
    // Master bus: a little headroom and a limiter, so loud passages do not clip.
    const master = this.context.createGain();
    master.gain.value = 0.45;
    const limiter = this.context.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    master.connect(limiter).connect(this.context.destination);
    const destination = master;
    this.master = master;
    this.destination = master;

    const reverb = new Reverb(this.context);
    this.reverb = reverb;
    onStatus("Loading piano, bass and drum samples …");
    this.piano = SplendidGrandPiano(this.context, { volume: 90, destination, decayTime: 0.25 });
    this.bass = Smolken(this.context, { instrument: "Pizzicato", volume: 70, destination });
    const drumNotes: Record<keyof typeof VCSL, number[]> = { cymbal: [], hihat: [], snare: [], kick: [] };
    for (const { kit, note } of Object.values(DRUM_MAP)) drumNotes[kit].push(note);
    for (const kit of Object.keys(VCSL) as (keyof typeof VCSL)[]) {
      this.kits[kit] = Versilian(this.context, {
        instrument: VCSL[kit],
        volume: 100,
        destination,
        notesToLoad: { notes: drumNotes[kit] },
      });
    }
    await Promise.all([this.piano.ready, this.bass.ready, ...Object.values(this.kits).map((k) => k!.ready)]);
    this.piano.output.addEffect("reverb", reverb, 0.12);
    this.kits.cymbal!.output.addEffect("reverb", reverb, 0.08);
    this.comps.piano = this.piano;
    onStatus("Ready.");
  }

  /** Loads the chord instrument if needed and switches to it. */
  async useSound(sound: CompSound): Promise<void> {
    let instrument = this.comps[sound];
    if (!instrument && sound !== "piano") {
      instrument = Soundfont(this.context, { instrument: SOUNDFONTS[sound], destination: this.destination });
      this.comps[sound] = instrument;
      await instrument.ready;
      instrument.output.addEffect("reverb", this.reverb!, 0.1);
    }
    await instrument!.ready;
    this.piano?.stop();
    this.piano = instrument;
    this.piano!.output.volume = this.compVolume;
  }

  setVolume(instrument: Instrument, value: number): void {
    if (instrument === "piano") this.compVolume = value;
    const targets = instrument === "piano" ? [this.piano] : instrument === "bass" ? [this.bass] : Object.values(this.kits);
    for (const t of targets) if (t) t.output.volume = value;
  }

  get playing(): boolean {
    return this.timer !== undefined;
  }

  play(events: NoteEvent[], timing: TimingOptions): void {
    this.stop();
    void this.context.resume();
    this.tempo = timing.tempo;
    this.startTime = this.context.currentTime + 0.15;
    this.scheduledUntil = 0;
    this.enqueue(events, timing);
    const tick = () => {
      const now = this.context.currentTime - this.startTime;
      this.scheduledUntil = Math.max(this.scheduledUntil, now + LOOKAHEAD_S);
      while (this.nextIndex < this.queue.length && this.queue[this.nextIndex].start < this.scheduledUntil) {
        const item = this.queue[this.nextIndex++];
        this.schedule(item.e, this.startTime + item.start, item.duration);
      }
      this.onBeat?.((now * this.tempo) / 60);
      const last = this.queue[this.queue.length - 1];
      if (!last || now > last.start + last.duration + 3) {
        this.stop();
        this.onEnd?.();
      }
    };
    tick();
    this.timer = window.setInterval(tick, TICK_MS);
  }

  /**
   * Replaces the notes that have not been scheduled yet, for live changes while
   * playing. The tempo stays that of the running playback.
   */
  update(events: NoteEvent[], timing: TimingOptions): void {
    if (this.playing) this.enqueue(events, { ...timing, tempo: this.tempo });
  }

  private enqueue(events: NoteEvent[], timing: TimingOptions): void {
    this.queue = events.map((e) => ({ e, ...eventTime(e, timing) })).sort((a, b) => a.start - b.start);
    const index = this.queue.findIndex((q) => q.start >= this.scheduledUntil);
    this.nextIndex = index < 0 ? this.queue.length : index;
  }

  stop(): void {
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.timer = undefined;
    this.piano?.stop();
    this.bass?.stop();
    for (const kit of Object.values(this.kits)) kit?.stop();
  }

  private schedule(e: NoteEvent, time: number, duration: number): void {
    if (e.instrument === "drums") {
      const map = DRUM_MAP[e.piece!];
      // Drum samples ring out on their own; no duration is passed.
      this.kits[map.kit]?.start({ note: map.note, velocity: Math.round(e.velocity * map.gain), time });
    } else {
      const target = e.instrument === "piano" ? this.piano : this.bass;
      target?.start({ note: e.midi!, velocity: e.velocity, time, duration });
    }
  }
}
