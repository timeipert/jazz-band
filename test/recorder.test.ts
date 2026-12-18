// Tests of the recording memory used to listen back to a take.

import { describe, expect, it } from "vitest";
import { MAX_SECONDS, Recorder } from "../src/audio/recorder";

const RATE = 1000;
/** Blocks of 100 samples, one beat per 500 samples (a tempo of 120 at a rate of 1000). */
function recorded(blocks: number, startBeat = -4) {
  const r = new Recorder(RATE);
  for (let i = 0; i < blocks; i++) r.push(new Float32Array(100).fill(i / 100), startBeat + (i * 100) / 500);
  return r;
}

describe("recorder", () => {
  it("finds the sample of a beat and the beat of a sample", () => {
    const r = recorded(100);
    expect(r.sampleOf(0)!.sample).toBe(2000);
    expect(r.sampleOf(2.5)!.sample).toBe(3250);
    expect(r.beatOf(3250)).toBeCloseTo(2.5, 6);
    expect(r.sampleOf(-100)).toBeUndefined();
    expect(r.sampleOf(1000)).toBeUndefined();
  });

  it("cuts a passage by beats", () => {
    const r = recorded(100);
    const a = r.sampleOf(1)!;
    const b = r.sampleOf(2, a.index)!;
    const part = r.slice(a.sample, b.sample);
    expect(part.length).toBe(500);
    expect(part[0]).toBeCloseTo(25 / 100, 3);
  });

  it("follows a loop: a beat that comes twice is found again after the first stretch", () => {
    const r = new Recorder(RATE);
    for (let i = 0; i < 10; i++) r.push(new Float32Array(100), (i * 100) / 500);
    for (let i = 0; i < 10; i++) r.push(new Float32Array(100), (i * 100) / 500);
    const first = r.sampleOf(1)!;
    const second = r.sampleOf(1, first.index + 1)!;
    expect(first.sample).toBe(500);
    expect(second.sample).toBe(1500);
  });

  it("applies the boost, clips and stops at the limit", () => {
    const r = new Recorder(RATE);
    r.push(new Float32Array([0.2, -0.9]), 0, 2);
    expect(Array.from(r.slice(0, 2))).toEqual([expect.closeTo(0.4, 3), -1]);
    const big = new Recorder(RATE);
    for (let i = 0; i < MAX_SECONDS + 5; i++) big.push(new Float32Array(RATE), i);
    expect(big.seconds).toBe(MAX_SECONDS);
    big.clear();
    expect(big.empty).toBe(true);
  });
});

describe("recorder: loudness and storing", () => {
  it("raises a quiet recording to the target and leaves a loud one alone", () => {
    const quiet = new Recorder(RATE);
    quiet.push(new Float32Array([0.05, -0.1]), 0);
    const gain = quiet.normalize(0.7);
    expect(gain).toBeCloseTo(7, 1);
    expect(Math.max(...Array.from(quiet.slice(0, 2)).map(Math.abs))).toBeCloseTo(0.7, 2);
    const loud = new Recorder(RATE);
    loud.push(new Float32Array([0.95, -0.9]), 0);
    expect(loud.normalize(0.7)).toBe(1);
    const tiny = new Recorder(RATE);
    tiny.push(new Float32Array([0.0001]), 0);
    expect(tiny.normalize(0.7, 16)).toBe(16);
  });

  it("survives being stored and read back", () => {
    const r = recorded(20);
    const back = Recorder.fromStored(r.toStored());
    expect(back.length).toBe(r.length);
    expect(back.sampleOf(-2)!.sample).toBe(r.sampleOf(-2)!.sample);
    expect(back.beatOf(750)).toBeCloseTo(r.beatOf(750)!, 9);
    expect(Array.from(back.slice(100, 110))).toEqual(Array.from(r.slice(100, 110)));
  });
});
