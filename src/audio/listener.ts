// The microphone as input (docs/listening-band-plan.md, step 1). The sound is taken
// from the audio context of the player, so times of played notes lie on the same clock
// as the band; nothing is recorded to a file or sent anywhere. The finding of notes is
// in engine/heard.ts; this file only moves samples there.

import { AutoGain, beatOffset, clickDelay, HOP, hzOf, NoteTracker } from "../engine/heard";
import type { Frame, PlayedNote } from "../engine/heard";

/** Runs in the audio thread: hands over blocks of 512 samples with the frame of the first one. */
const TAP = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Float32Array(512); this.filled = 0; }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.block[this.filled++] = channel[i];
        if (this.filled === 512) {
          this.port.postMessage({ frame: currentFrame + i + 1 - 512, samples: this.block.slice() });
          this.filled = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("jazz-tap", Tap);
`;

/** True for the names of output devices that work over Bluetooth, which adds 150 to 300 ms. */
export const isBluetooth = (name?: string): boolean =>
  !!name && /bluetooth|airpods|buds|beats|wh-1000|wf-1000|jabra|bose|hands-free|headset|\bbt\b/i.test(name);

/** Delay assumed for a Bluetooth output when nothing better is known, in seconds. */
export const BLUETOOTH_DELAY = 0.2;

export class Listener {
  /** A finished note, with times on the clock of the audio context. */
  onNote?: (note: PlayedNote) => void;
  onFrame?: (frame: Frame) => void;
  onLevel?: (db: number) => void;
  /** Every block of 512 samples as it arrives, with its time and the boost applied to it (for the recorder). */
  onBlock?: (samples: Float32Array, time: number, gain: number) => void;
  /**
   * Seconds between a note being played and its capture: the delay of the loudspeaker or
   * headphones that the player follows plus the delay of the microphone. Subtracted from
   * the times of played notes, so a player who plays with the heard beat has no offset.
   */
  latency = 0.04;

  /** Level control: the boost for a quiet microphone. `auto.manual` fixes it. */
  auto = new AutoGain();
  /** What the input is doing now, for a display: levels in dB after the boost. */
  stats = { levelDb: -120, gainDb: 0, gateDb: -50, clarity: 0, clipped: false };

  private clipUntil = -1;
  private tracker?: NoteTracker;
  private node?: AudioWorkletNode;
  private stream?: MediaStream;
  private silent?: GainNode;
  private ready = false;
  private collect?: (note: PlayedNote) => void;

  constructor(private readonly context: AudioContext) {}

  get running(): boolean {
    return !!this.node;
  }

  /** The note sounding in the stream, if any. */
  get sounding() {
    return this.tracker?.sounding;
  }

  /** Turns the microphone on. Without echo cancellation, noise suppression and level control, which change the timing and the level. */
  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    await this.attach(this.context.createMediaStreamSource(this.stream));
  }

  /**
   * A first guess of the latency in seconds, from what the browser reports. A Bluetooth
   * output is taken as at least 200 ms: browsers report it late or not at all.
   */
  guessLatency(output?: string): number {
    const settings = this.stream?.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined;
    const input = settings?.latency ?? 0.02;
    const reported = this.context.outputLatency || 0;
    const out = isBluetooth(output) ? Math.max(reported, BLUETOOTH_DELAY) : reported;
    return Math.round((input + out + this.context.baseLatency) * 1000) / 1000;
  }

  /** The name of the default output device, if the browser tells (it does so after the microphone was allowed). */
  async outputName(): Promise<string | undefined> {
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audiooutput");
      const chosen = devices.find((d) => d.deviceId === "default") ?? devices[0];
      return chosen?.label.replace(/^Default - /, "").trim() || undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * For headphones, Bluetooth above all: plays clicks that the player answers by playing
   * or clapping along with what is heard. The median distance is the delay of the whole
   * chain, the headphones included. Returns seconds, or undefined if too few clicks were
   * answered. The first two clicks are a lead-in and not counted.
   */
  async calibrateAlong(): Promise<number | undefined> {
    if (!this.running) throw new Error("Turn the microphone on first.");
    const heard: number[] = [];
    this.collect = (note) => heard.push(note.time);
    const first = this.context.currentTime + 1.5;
    const clicks = Array.from({ length: 10 }, (_, k) => first + k * 0.6);
    for (const time of clicks) {
      const osc = this.context.createOscillator();
      const env = this.context.createGain();
      osc.frequency.value = 1000;
      env.gain.setValueAtTime(0.3, time);
      env.gain.linearRampToValueAtTime(0, time + 0.05);
      osc.connect(env).connect(this.context.destination);
      osc.start(time);
      osc.stop(time + 0.06);
    }
    await new Promise((resolve) => setTimeout(resolve, (clicks[9] - this.context.currentTime + 0.8) * 1000));
    this.collect = undefined;
    return beatOffset(clicks.slice(2), heard);
  }

  stop(): void {
    this.tracker?.flush();
    this.node?.disconnect();
    this.silent?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.node = this.silent = this.stream = undefined;
    this.stats = { levelDb: -120, gainDb: 0, gateDb: -50, clarity: 0, clipped: false };
  }

  private async attach(source: AudioNode): Promise<void> {
    if (!this.ready) {
      const url = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
      await this.context.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      this.ready = true;
    }
    await this.context.resume();
    const tracker = new NoteTracker(this.context.sampleRate);
    const manual = this.auto.manual;
    this.auto = new AutoGain();
    this.auto.manual = manual;
    tracker.onNote = (note) => (this.collect ? this.collect(note) : this.onNote?.(note));
    tracker.onFrame = (frame) => {
      this.stats.clarity = frame.clarity;
      this.onFrame?.(frame);
    };
    tracker.onLevel = (db) => {
      // The level control works on the level before the boost and sets the boost for what follows.
      const raw = db - 20 * Math.log10(tracker.gain);
      tracker.gain = 10 ** (this.auto.push(raw, HOP / this.context.sampleRate) / 20);
      this.stats = { ...this.stats, levelDb: db, gainDb: this.auto.gainDb, gateDb: tracker.gateDb };
      this.onLevel?.(db);
    };
    this.tracker = tracker;
    const node = new AudioWorkletNode(this.context, "jazz-tap", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    node.port.onmessage = (event: MessageEvent<{ frame: number; samples: Float32Array }>) => {
      const time = event.data.frame / this.context.sampleRate;
      // A signal that reaches full scale was cut off in the microphone or the system: no boost can repair that.
      let peak = 0;
      for (const x of event.data.samples) peak = Math.max(peak, Math.abs(x));
      if (peak >= 0.98) this.clipUntil = time + 3;
      this.stats.clipped = time < this.clipUntil;
      this.onBlock?.(event.data.samples, time, tracker.gain);
      tracker.push(event.data.samples, time);
    };
    // A node without a way to the output is not run by some browsers: a silent gain leads it there.
    const silent = this.context.createGain();
    silent.gain.value = 0;
    // Rumble below the voice and hiss above the overtones are not notes: they are cut before the analysis.
    const low = this.context.createBiquadFilter();
    low.type = "highpass";
    low.frequency.value = 35;
    const high = this.context.createBiquadFilter();
    high.type = "lowpass";
    high.frequency.value = 4000;
    source.connect(low).connect(high).connect(node).connect(silent).connect(this.context.destination);
    this.node = node;
    this.silent = silent;
  }

  /**
   * Plays clicks through the loudspeakers and measures when the microphone hears them:
   * the latency of this device. Needs the microphone on and loudspeakers (not headphones)
   * within reach of it. Returns seconds, or undefined if too few clicks were heard.
   */
  async calibrate(): Promise<number | undefined> {
    if (!this.running) throw new Error("Turn the microphone on first.");
    const heard: number[] = [];
    this.collect = (note) => heard.push(note.time);
    const buffer = this.context.createBuffer(1, Math.round(0.01 * this.context.sampleRate), this.context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const first = this.context.currentTime + 0.6;
    const clicks = Array.from({ length: 6 }, (_, k) => first + k * 0.6);
    for (const time of clicks) {
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.context.destination);
      source.start(time);
    }
    await new Promise((resolve) => setTimeout(resolve, (clicks[5] - this.context.currentTime + 0.8) * 1000));
    this.collect = undefined;
    return clickDelay(clicks, heard);
  }

  /**
   * Plays a scale into the analysis instead of the microphone, to check that the whole
   * chain works: the worklet, the clock, the finding of notes. Returns how many of the
   * eight notes were found and the mean error of their times in seconds.
   */
  async selfTest(): Promise<{ heard: number; expected: number; error: number }> {
    if (this.running) throw new Error("Turn the microphone off first.");
    const notes: PlayedNote[] = [];
    // The test signal has a known level: no boost.
    const chosen = this.auto.manual;
    this.auto.manual = 0;
    this.collect = (note) => {
      notes.push(note);
      this.onNote?.(note);
    };
    const out = this.context.createGain();
    const start = this.context.currentTime + 0.5;
    const scale = [60, 62, 64, 65, 67, 69, 71, 72];
    scale.forEach((midi, i) => {
      const osc = this.context.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = hzOf(midi);
      const env = this.context.createGain();
      const at = start + i * 0.5;
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(0.1, at + 0.01);
      env.gain.setValueAtTime(0.1, at + 0.39);
      env.gain.linearRampToValueAtTime(0, at + 0.4);
      osc.connect(env).connect(out);
      osc.start(at);
      osc.stop(at + 0.45);
    });
    await this.attach(out);
    await new Promise((resolve) => setTimeout(resolve, (start + 8 * 0.5 + 0.6 - this.context.currentTime) * 1000));
    this.stop();
    this.collect = undefined;
    this.auto.manual = chosen;
    const errors = notes.flatMap((n, i) => (i < scale.length ? [Math.abs(n.time - (start + i * 0.5))] : []));
    return { heard: notes.length, expected: scale.length, error: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : 0 };
  }
}
