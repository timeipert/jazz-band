// Tests of the offline analysis of a finished recording with synthetic fast runs.

import { describe, expect, it } from "vitest";
import { hzOf } from "../src/engine/heard";
import { analyseOffline } from "../src/engine/offline";

const RATE = 44100;

/** A scale run of `perSecond` notes per second with uneven loudness; `plucked` notes decay, the others are steady. */
function run(perSecond: number, plucked: boolean, base = 60, seconds = 3) {
  let seed = 11;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const count = Math.round(perSecond * seconds);
  const length = Math.round(RATE / perSecond);
  const lead = Math.round(RATE * 0.5);
  const x = new Float32Array(lead + count * length + RATE);
  const steps = [0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2];
  const truth: { time: number; midi: number }[] = [];
  for (let k = 0; k < count; k++) {
    const midi = base + steps[k % steps.length];
    const hz = hzOf(midi);
    const start = lead + k * length;
    truth.push({ time: start / RATE, midi });
    const amp = 0.15 + 0.2 * rnd();
    let phase = rnd() * 6;
    for (let i = 0; i < length; i++) {
      phase += (2 * Math.PI * hz) / RATE;
      const env = (plucked ? Math.exp(-(i / RATE) * 12) * Math.min(1, i / 24) : Math.min(1, i / 48)) * amp;
      x[start + i] += env * (Math.sin(phase) + 0.4 * Math.sin(2 * phase) + 0.2 * Math.sin(3 * phase));
    }
  }
  for (let i = 0; i < x.length; i++) x[i] += 0.004 * (rnd() - 0.5) * 2;
  return { x, truth };
}

describe("analyseOffline", () => {
  for (const [perSecond, plucked] of [
    [8, true],
    [16, true],
    [20, true],
    [12, false],
    [20, false],
  ] as const) {
    it(`finds the notes of a run of ${perSecond} per second (${plucked ? "plucked" : "steady"})`, async () => {
      const { x, truth } = run(perSecond, plucked);
      const notes = await analyseOffline(x, RATE);
      let found = 0;
      let right = 0;
      let early = 0;
      for (const t of truth) {
        const near = notes.filter((n) => n.midi !== undefined && Math.abs(n.time - t.time) < 0.05).sort((a, b) => Math.abs(a.time - t.time) - Math.abs(b.time - t.time))[0];
        if (!near) continue;
        found++;
        if (Math.abs(near.midi! - t.midi) < 0.5) right++;
        early += Math.abs(near.time - t.time) * 1000;
      }
      expect(found).toBeGreaterThanOrEqual(Math.floor(truth.length * 0.95));
      expect(right).toBeGreaterThanOrEqual(Math.floor(truth.length * 0.93));
      expect(early / found).toBeLessThan(8);
      // No swarm of invented notes.
      expect(notes.length).toBeLessThanOrEqual(truth.length + 2);
    });
  }

  it("finds low notes", async () => {
    const { x, truth } = run(6, true, 40);
    const notes = await analyseOffline(x, RATE);
    const right = truth.filter((t) => notes.some((n) => n.midi !== undefined && Math.abs(n.time - t.time) < 0.05 && Math.abs(n.midi - t.midi) < 0.5));
    expect(right.length).toBeGreaterThanOrEqual(Math.floor(truth.length * 0.9));
  });

  it("finds nothing in noise", async () => {
    let seed = 3;
    const x = Float32Array.from({ length: RATE * 2 }, () => 0.01 * (((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) - 0.5));
    expect(await analyseOffline(x, RATE)).toHaveLength(0);
  });

  it("repeats a note that is struck again", async () => {
    const hz = hzOf(64);
    const x = new Float32Array(RATE * 2);
    for (const start of [0.3, 0.6, 0.9, 1.2]) {
      const from = Math.round(start * RATE);
      for (let i = 0; i < Math.round(0.28 * RATE); i++) x[from + i] += 0.3 * Math.exp(-(i / RATE) * 8) * Math.min(1, i / 24) * (Math.sin((2 * Math.PI * hz * i) / RATE) + 0.4 * Math.sin((4 * Math.PI * hz * i) / RATE));
    }
    const notes = await analyseOffline(x, RATE);
    expect(notes).toHaveLength(4);
    expect(notes.every((n) => n.midi !== undefined && Math.abs(n.midi - 64) < 0.3)).toBe(true);
  });

  it("moves a stretch that jumped to the third harmonic back down", async () => {
    // A note whose fundamental is weak for 90 ms in the middle: the pitch method hears a twelfth up there.
    const hz = hzOf(50);
    const x = new Float32Array(Math.round(RATE * 1.2));
    let phase = 0;
    for (let i = 0; i < x.length; i++) {
      phase += (2 * Math.PI * hz) / RATE;
      const t = i / RATE;
      const weak = t > 0.55 && t < 0.64;
      const env = Math.min(1, i / 400, (x.length - i) / 400) * 0.3;
      x[i] = env * ((weak ? 0.12 : 1) * Math.sin(phase) + (weak ? 0.2 : 0.4) * Math.sin(2 * phase) * (weak ? 0 : 1) + (weak ? 1 : 0.5) * Math.sin(3 * phase));
    }
    const notes = await analyseOffline(x, RATE);
    expect(notes.every((n) => n.midi !== undefined && Math.abs(n.midi - 50) < 0.5)).toBe(true);
    expect(notes.length).toBeLessThanOrEqual(2);
  });
});
