// Lightweight Web Audio preview player for solo transcription & pattern phrases.
// Plays the melody line at the selected tempo ladder percentage with warm
// voice-led chord pads and a subtle metronome click so chord transitions & tensions
// are immediately audible right beside the TAB.

import { buildChordSlots, splitBarChords } from "../engine/transitionPatterns";
import type { ChordSlot } from "../engine/transitionPatterns";
import type { SoloPhrase } from "../engine/transcriptions";

const midiToFreq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

export interface PhrasePlayerOptions {
  bpm: number;
  tempoPct: number;
  loop?: boolean;
  click?: boolean;
  /** Plays warm guide-tone chord pads under the line (default true when chords exist). */
  chords?: boolean;
  /** When true, each phrase is followed by equal bars of chords + click for your response. */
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

/** Places pitch-class `pc` near `target` inside `[lo, hi]`. */
function placeNear(pc: number, target: number, lo: number, hi: number): number {
  const want = ((pc % 12) + 12) % 12;
  let best = target;
  let bestDist = Infinity;
  for (let m = lo; m <= hi; m++) {
    if (m % 12 !== want) continue;
    const d = Math.abs(m - target);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

/** Builds a smooth 4-note Rhodes-style shell voicing [bassRoot, 3rd, 7th, color] voice-led from `prevCenter`. */
function voiceChordSlot(slot: ChordSlot, prevCenter: number): { notes: number[]; center: number } {
  const bassPc = slot.chord.bass ?? slot.chord.root;
  const bass = placeNear(bassPc, 45, 40, 51);
  const third = placeNear(slot.chordPcs[1], prevCenter - 2, 53, 66);
  const seventh = placeNear(slot.chordPcs[3], prevCenter + 1, 54, 68);
  // Pick a signature tension: #11 on Lydian/LydDom, b13/b9 on alt, 9th otherwise
  const sym = slot.symbol;
  const colorPc = /#11/.test(sym)
    ? slot.scalePcs[3]
    : /alt|b13|#5/.test(sym)
      ? slot.scalePcs[5]
      : slot.scalePcs[1];
  let color = placeNear(colorPc, Math.max(third, seventh) + 3, 57, 71);
  if (color === third || color === seventh) color += 12;
  const upper = [third, seventh, color].sort((a, b) => a - b);
  const center = Math.round((upper[0] + upper[1] + upper[2]) / 3);
  return { notes: [bass, ...upper], center };
}

export function playPhrasePreview(phrase: SoloPhrase, opts: PhrasePlayerOptions): PhrasePlayerHandle {
  const ctx = getCtx();
  const effectiveBpm = Math.max(30, (opts.bpm * opts.tempoPct) / 100);
  const secPerBeat = 60 / effectiveBpm;
  const barCount = Math.max(1, phrase.barEnd - phrase.barStart + 1);
  const totalBeats = barCount * 4;

  const hasRealChords = phrase.chords.some((c) => splitBarChords(c).length > 0);
  const chordSlots = opts.chords !== false && hasRealChords ? buildChordSlots(phrase.chords, phrase.barStart) : [];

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
    gain.gain.linearRampToValueAtTime(isLow ? 0.28 : 0.23, startTime + 0.012);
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

  function scheduleChordPad(startTime: number, midis: number[], durSec: number) {
    const filter = track(ctx.createBiquadFilter());
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1450, startTime);

    const bus = track(ctx.createGain());
    bus.gain.setValueAtTime(0.0001, startTime);
    bus.gain.linearRampToValueAtTime(0.052, startTime + 0.028);
    bus.gain.setTargetAtTime(0.034, startTime + 0.08, 0.25);
    bus.gain.exponentialRampToValueAtTime(0.0005, startTime + Math.max(0.18, durSec * 0.96));
    filter.connect(bus).connect(ctx.destination);

    const end = startTime + Math.max(0.2, durSec + 0.04);
    midis.forEach((m, idx) => {
      const f = midiToFreq(m);
      const osc = track(ctx.createOscillator());
      const vGain = track(ctx.createGain());
      osc.type = idx === 0 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(f, startTime);
      // Slight harmonic warmth on bass root so chords stay audible on phone speakers too
      vGain.gain.setValueAtTime(idx === 0 ? 1.15 : 0.85, startTime);
      osc.connect(vGain).connect(filter);
      osc.start(startTime);
      osc.stop(end);

      if (idx === 0) {
        const oct = track(ctx.createOscillator());
        const octGain = track(ctx.createGain());
        oct.type = "sine";
        oct.frequency.setValueAtTime(f * 2, startTime);
        octGain.gain.setValueAtTime(0.45, startTime);
        oct.connect(octGain).connect(filter);
        oct.start(startTime);
        oct.stop(end);
      }
    });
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
    const passes = opts.callResponse ? 2 : 1;
    const cycleBeats = totalBeats * passes;
    const cycleDur = cycleBeats * secPerBeat;

    if (opts.click !== false) {
      for (let b = 0; b < cycleBeats; b++) {
        scheduleClick(t0 + b * secPerBeat, b % 4 === 0);
      }
    }

    if (chordSlots.length > 0) {
      let center = 60;
      for (let pass = 0; pass < passes; pass++) {
        const passOffsetBeats = pass * totalBeats;
        for (const slot of chordSlots) {
          const slotBeat = passOffsetBeats + (slot.bar - phrase.barStart) * 4 + slot.startBeat;
          const voiced = voiceChordSlot(slot, center);
          center = voiced.center;
          scheduleChordPad(t0 + slotBeat * secPerBeat, voiced.notes, slot.beats * secPerBeat);
        }
      }
    }

    for (const n of phrase.notes) {
      const offsetBeats = (n.bar - phrase.barStart) * 4 + n.beat;
      if (offsetBeats < 0 || offsetBeats >= totalBeats) continue;
      scheduleNote(t0 + offsetBeats * secPerBeat, midiToFreq(n.midi), n.dur * secPerBeat, n.midi);
    }

    if (opts.onBar) {
      for (let pass = 0; pass < passes; pass++) {
        const passBeats = pass * totalBeats;
        for (let i = 0; i < barCount; i++) {
          const barNum = phrase.barStart + i;
          const bt = window.setTimeout(() => {
            if (!stopped) opts.onBar?.(barNum);
          }, Math.max(0, (0.05 + (passBeats + i * 4) * secPerBeat) * 1000));
          barTimers.push(bt);
        }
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
