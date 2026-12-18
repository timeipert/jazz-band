// Tests of the audio analysis with synthetic signals (docs/listening-band-plan.md, step 1).

import { describe, expect, it } from "vitest";
import { isBluetooth } from "../src/audio/listener";
import { analyse, beatOffset, clickDelay, hzOf, noteName, NoteTracker, yin } from "../src/engine/heard";
import type { PlayedNote } from "../src/engine/heard";

const RATE = 44100;

/** A tone with a few harmonics, like a voice or a horn, with a short attack and release. */
function tone(midi: number, seconds: number, rate = RATE, level = 0.3): Float32Array {
  const hz = hzOf(midi);
  const out = new Float32Array(Math.round(seconds * rate));
  const ramp = Math.round(0.01 * rate);
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let h = 1; h <= 5; h++) sum += Math.sin(2 * Math.PI * hz * h * (i / rate)) / h;
    const edge = Math.min(1, i / ramp, (out.length - i) / ramp);
    out[i] = sum * 0.5 * level * edge;
  }
  return out;
}

const silence = (seconds: number, rate = RATE) => new Float32Array(Math.round(seconds * rate));

/** Joins parts; returns the signal and the start time of each part. */
function join(parts: Float32Array[], rate = RATE) {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  const starts: number[] = [];
  let at = 0;
  for (const p of parts) {
    starts.push(at / rate);
    out.set(p, at);
    at += p.length;
  }
  return { signal: out, starts };
}

/** A tiny deterministic noise source. */
function noise(seconds: number, level: number, decay = 0): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  let state = 12345;
  for (let i = 0; i < out.length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    out[i] = ((state / 2 ** 32) * 2 - 1) * level * Math.exp((-decay * i) / RATE);
  }
  return out;
}

const C_MAJOR = [60, 62, 64, 65, 67, 69, 71, 72];

describe("pitch (YIN)", () => {
  for (const [midi, rate] of [[40, 44100], [60, 44100], [69, 48000], [84, 44100]] as const) {
    it(`finds ${noteName(midi)} at ${rate} Hz without an octave error`, () => {
      const found = yin(tone(midi, 0.1, rate).subarray(0, 2048), rate);
      expect(found).not.toBeNull();
      expect(Math.abs(69 + 12 * Math.log2(found!.hz / 440) - midi)).toBeLessThan(0.1);
      expect(found!.clarity).toBeGreaterThan(0.9);
    });
  }

  it("finds no period in noise", () => {
    expect(yin(noise(0.1, 0.3).subarray(0, 2048), RATE)).toBeNull();
  });
});

describe("notes in audio", () => {
  it("finds a scale with rests: right notes, right times", () => {
    const { signal, starts } = join([silence(0.3), ...C_MAJOR.flatMap((m) => [tone(m, 0.4), silence(0.1)])]);
    const notes = analyse(signal, RATE);
    expect(notes.map((n) => Math.round(n.midi!))).toEqual(C_MAJOR);
    notes.forEach((n, i) => {
      expect(Math.abs(n.midi! - C_MAJOR[i])).toBeLessThan(0.15);
      // The strike of note i is the start of its part (parts alternate with silences).
      expect(Math.abs(n.time - starts[1 + 2 * i])).toBeLessThan(0.02);
      expect(n.end - n.time).toBeGreaterThan(0.3);
    });
  });

  it("splits a legato line without a break at each new pitch", () => {
    const { signal, starts } = join([silence(0.2), ...C_MAJOR.map((m) => tone(m, 0.4)), silence(0.2)]);
    const notes = analyse(signal, RATE);
    expect(notes.map((n) => Math.round(n.midi!))).toEqual(C_MAJOR);
    notes.forEach((n, i) => expect(Math.abs(n.time - starts[1 + i])).toBeLessThan(0.08));
  });

  it("hears the same notes at 48 kHz and from small, uneven blocks", () => {
    const { signal } = join([silence(0.2, 48000), ...C_MAJOR.slice(0, 4).flatMap((m) => [tone(m, 0.35, 48000), silence(0.1, 48000)])], 48000);
    const whole = analyse(signal, 48000);
    const tracker = new NoteTracker(48000);
    const chunked: PlayedNote[] = [];
    tracker.onNote = (n) => chunked.push(n);
    for (let at = 0, size = 97; at < signal.length; at += size, size = (size * 7) % 300 + 50) {
      tracker.push(signal.subarray(at, at + size), at / 48000);
    }
    tracker.push(silence(0.2, 48000), signal.length / 48000);
    tracker.flush();
    expect(whole.length).toBe(4);
    expect(chunked.map((n) => Math.round(n.midi!))).toEqual(whole.map((n) => Math.round(n.midi!)));
    chunked.forEach((n, i) => expect(Math.abs(n.time - whole[i].time)).toBeLessThan(0.01));
  });

  it("hears nothing in a quiet room", () => {
    expect(analyse(noise(2, 0.0005), RATE)).toEqual([]);
  });

  it("reports hits without a pitch as unpitched notes at the right time", () => {
    const { signal, starts } = join([silence(0.3), ...[0, 1, 2, 3].flatMap(() => [noise(0.06, 0.5, 60), silence(0.44)])]);
    const notes = analyse(signal, RATE);
    expect(notes).toHaveLength(4);
    notes.forEach((n, i) => {
      expect(n.midi).toBeUndefined();
      expect(Math.abs(n.time - starts[1 + 2 * i])).toBeLessThan(0.015);
    });
  });

  it("tells soft from loud", () => {
    const { signal } = join([silence(0.2), tone(60, 0.4, RATE, 0.02), silence(0.2), tone(60, 0.4, RATE, 0.5), silence(0.2)]);
    const [soft, loud] = analyse(signal, RATE);
    expect(loud.velocity).toBeGreaterThan(soft.velocity + 30);
  });

  it("starts a new note at each strike of the same pitch", () => {
    const { signal, starts } = join([silence(0.2), tone(65, 0.25), tone(65, 0.25), tone(65, 0.25), silence(0.3)]);
    const notes = analyse(signal, RATE);
    expect(notes).toHaveLength(3);
    notes.forEach((n, i) => expect(Math.abs(n.time - starts[1 + i])).toBeLessThan(0.03));
  });
});

describe("latency from clicks", () => {
  it("is the median delay of the onsets heard for each click", () => {
    const clicks = [1, 1.5, 2, 2.5, 3];
    expect(clickDelay(clicks, clicks.map((c) => c + 0.045))).toBeCloseTo(0.045, 6);
    // One click was missed, one answered by an extra sound before it: the median holds.
    expect(clickDelay(clicks, [0.5, 1.044, 1.545, 2.046, 3.045])).toBeCloseTo(0.045, 2);
  });

  it("gives up when most clicks were not heard", () => {
    expect(clickDelay([1, 2, 3, 4], [2.05])).toBeUndefined();
  });
});

describe("names", () => {
  it("writes note names with the distance in cents", () => {
    expect(noteName(69)).toBe("A4");
    expect(noteName(60.12, true)).toBe("C4 +12");
    expect(noteName(61.9, true)).toBe("D4 −10");
  });
});

describe("playing along with clicks", () => {
  const clicks = [1, 1.6, 2.2, 2.8, 3.4, 4];
  it("measures a player who follows headphones that are 200 ms late", () => {
    expect(beatOffset(clicks, clicks.map((c, i) => c + 0.2 + (i % 2 ? 0.006 : -0.006)))).toBeCloseTo(0.2, 2);
  });
  it("measures a player who plays ahead of the click", () => {
    expect(beatOffset(clicks, clicks.map((c) => c - 0.03))).toBeCloseTo(-0.03, 3);
  });
  it("gives up when the clicks were not answered", () => {
    expect(beatOffset(clicks, [1.02, 9])).toBeUndefined();
  });
  it("tells Bluetooth outputs by their names", () => {
    expect(isBluetooth("AirPods Pro")).toBe(true);
    expect(isBluetooth("WH-1000XM5 (Bluetooth)")).toBe(true);
    expect(isBluetooth("MacBook Pro Speakers")).toBe(false);
    expect(isBluetooth(undefined)).toBe(false);
  });
});
