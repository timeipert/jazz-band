// Lightweight Web Audio preview player for solo transcription phrases.
// Plays the melody line at the selected tempo ladder percentage with a subtle
// metronome click so players can hear and practice chunks directly beside the TAB.

import type { SoloPhrase } from "../engine/transcriptions";

const midiToFreq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

export interface PhrasePlayerOptions {
  bpm: number;
  tempoPct: number;
  loop?: boolean;
  click?: boolean;
  /** When true, each phrase is followed by equal bars of click-only space for your response. */
  callResponse?: boolean;
  onBar?: (barNum: number | null) => void;
  /** Called at the end of a cycle when `loop` is true, allowing callers to advance key (e.g. 12-key rotation). */
  onCycleEnd?: () => boolean;
  onStop?: () => void;
}

export interface PhrasePlayerHandle {
  stop: () => void;
}

let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext {
  if (!sharedCtx || sharedCtx.state === "closed") {
    sharedCtx = new AudioContext();
  }
  if (sharedCtx.state === "suspended") {
    void sharedCtx.resume();
  }
  return sharedCtx;
}

export function playPhrasePreview(phrase: SoloPhrase, opts: PhrasePlayerOptions): PhrasePlayerHandle {
  const ctx = getCtx();
  const effectiveBpm = Math.max(30, (opts.bpm * opts.tempoPct) / 100);
  const secPerBeat = 60 / effectiveBpm;
  const barCount = Math.max(1, phrase.barEnd - phrase.barStart + 1);
  const totalBeats = barCount * 4;

  let stopped = false;
  let timer: number | undefined;
  const barTimers: number[] = [];
  const activeNodes: AudioNode[] = [];

  const track = <T extends AudioNode>(node: T): T => {
    activeNodes.push(node);
    return node;
  };

  function scheduleNote(startTime: number, freq: number, durSec: number, midi: number) {
    const isLow = midi < 52;
    const osc = track(ctx.createOscillator());
    const over2 = track(ctx.createOscillator());
    const over3 = track(ctx.createOscillator());
    const gain = track(ctx.createGain());
    const filter = track(ctx.createBiquadFilter());

    osc.type = isLow ? "sawtooth" : "triangle";
    osc.frequency.setValueAtTime(freq, startTime);
    over2.type = "triangle";
    over2.frequency.setValueAtTime(freq * 2, startTime);
    over3.type = "sine";
    over3.frequency.setValueAtTime(freq * 3, startTime);

    const over2Gain = track(ctx.createGain());
    over2Gain.gain.setValueAtTime(isLow ? 0.55 : 0.18, startTime);
    const over3Gain = track(ctx.createGain());
    over3Gain.gain.setValueAtTime(isLow ? 0.28 : 0.06, startTime);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.max(950, Math.min(3800, freq * 6)), startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(isLow ? 0.28 : 0.22, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + Math.max(0.08, durSec * 0.96));

    osc.connect(filter);
    over2.connect(over2Gain).connect(filter);
    over3.connect(over3Gain).connect(filter);
    filter.connect(gain).connect(ctx.destination);

    osc.start(startTime);
    over2.start(startTime);
    over3.start(startTime);
    const end = startTime + Math.max(0.09, durSec + 0.03);
    osc.stop(end);
    over2.stop(end);
    over3.stop(end);
  }

  function scheduleClick(startTime: number, accent: boolean) {
    const osc = track(ctx.createOscillator());
    const gain = track(ctx.createGain());
    osc.type = "sine";
    osc.frequency.setValueAtTime(accent ? 1200 : 880, startTime);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(accent ? 0.07 : 0.04, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.035);
    osc.connect(gain).connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + 0.04);
  }

  function scheduleCycle() {
    if (stopped) return;
    const t0 = ctx.currentTime + 0.05;
    const cycleBeats = opts.callResponse ? totalBeats * 2 : totalBeats;
    const cycleDur = cycleBeats * secPerBeat;

    if (opts.click !== false) {
      for (let b = 0; b < cycleBeats; b++) {
        scheduleClick(t0 + b * secPerBeat, b % 4 === 0);
      }
    }

    for (const n of phrase.notes) {
      const offsetBeats = (n.bar - phrase.barStart) * 4 + n.beat;
      if (offsetBeats < 0 || offsetBeats >= totalBeats) continue;
      scheduleNote(t0 + offsetBeats * secPerBeat, midiToFreq(n.midi), n.dur * secPerBeat, n.midi);
    }

    if (opts.onBar) {
      for (let i = 0; i < barCount; i++) {
        const barNum = phrase.barStart + i;
        const bt = window.setTimeout(() => {
          if (!stopped) opts.onBar?.(barNum);
        }, Math.max(0, (0.05 + i * 4 * secPerBeat) * 1000));
        barTimers.push(bt);
      }
      if (opts.callResponse) {
        const clearT = window.setTimeout(() => {
          if (!stopped) opts.onBar?.(null);
        }, Math.max(0, (0.05 + totalBeats * secPerBeat) * 1000));
        barTimers.push(clearT);
      }
    }

    timer = window.setTimeout(() => {
      if (stopped) return;
      if (opts.loop) {
        if (opts.onCycleEnd?.()) {
          stop();
          return;
        }
        scheduleCycle();
      } else {
        stop();
      }
    }, Math.max(100, cycleDur * 1000 + 60));
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    if (timer !== undefined) window.clearTimeout(timer);
    for (const bt of barTimers) window.clearTimeout(bt);
    barTimers.length = 0;
    opts.onBar?.(null);
    for (const node of activeNodes) {
      try {
        if ("stop" in node && typeof (node as OscillatorNode).stop === "function") {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // Already stopped or disconnected.
      }
    }
    activeNodes.length = 0;
    opts.onStop?.();
  }

  scheduleCycle();
  return { stop };
}
