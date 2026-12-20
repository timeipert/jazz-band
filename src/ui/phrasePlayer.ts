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
  const phraseDur = totalBeats * secPerBeat;

  let stopped = false;
  let timer: number | undefined;
  const barTimers: number[] = [];
  const activeNodes: AudioNode[] = [];

  const track = <T extends AudioNode>(node: T): T => {
    activeNodes.push(node);
    return node;
  };

  function scheduleNote(startTime: number, freq: number, durSec: number) {
    const osc = track(ctx.createOscillator());
    const over = track(ctx.createOscillator());
    const gain = track(ctx.createGain());
    const filter = track(ctx.createBiquadFilter());

    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, startTime);
    over.type = "sine";
    over.frequency.setValueAtTime(freq * 2, startTime);

    const overGain = track(ctx.createGain());
    overGain.gain.setValueAtTime(0.18, startTime);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(3600, freq * 4.5), startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.22, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + Math.max(0.08, durSec * 0.96));

    osc.connect(filter);
    over.connect(overGain).connect(filter);
    filter.connect(gain).connect(ctx.destination);

    osc.start(startTime);
    over.start(startTime);
    const end = startTime + Math.max(0.09, durSec + 0.03);
    osc.stop(end);
    over.stop(end);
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

    if (opts.click !== false) {
      for (let b = 0; b < totalBeats; b++) {
        scheduleClick(t0 + b * secPerBeat, b % 4 === 0);
      }
    }

    for (const n of phrase.notes) {
      const offsetBeats = (n.bar - phrase.barStart) * 4 + n.beat;
      if (offsetBeats < 0 || offsetBeats >= totalBeats) continue;
      scheduleNote(t0 + offsetBeats * secPerBeat, midiToFreq(n.midi), n.dur * secPerBeat);
    }

    if (opts.onBar) {
      for (let i = 0; i < barCount; i++) {
        const barNum = phrase.barStart + i;
        const bt = window.setTimeout(() => {
          if (!stopped) opts.onBar?.(barNum);
        }, Math.max(0, (0.05 + i * 4 * secPerBeat) * 1000));
        barTimers.push(bt);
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
    }, Math.max(100, phraseDur * 1000 + 60));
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
