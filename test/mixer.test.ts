import { describe, expect, it } from "vitest";
import { computeAutoEq, defaultMix, readMix } from "../src/audio/mix";
import { barSymbols, prettyChord } from "../src/ui/symbols";

describe("computeAutoEq", () => {
  it("applies tighter anti-mud presets in funk than in swing when no spectrum is available", () => {
    const funkChords = computeAutoEq("chords", undefined, "funk");
    const swingChords = computeAutoEq("chords", undefined, "swing");
    expect(funkChords.hpf).toBeGreaterThan(swingChords.hpf);
    expect(funkChords.low).toBeLessThan(swingChords.low);
    expect(funkChords.mid).toBeLessThan(swingChords.mid);
  });

  it("cuts mud when live spectrum shows excess 150-480 Hz energy on chords", () => {
    const clean = computeAutoEq("chords", { sub: -40, mud: -32, body: -30, high: -36 }, "swing");
    const muddy = computeAutoEq("chords", { sub: -22, mud: -22, body: -30, high: -36 }, "swing");
    expect(muddy.mid).toBeLessThan(clean.mid);
    expect(muddy.low).toBeLessThan(clean.low);
    expect(muddy.hpf).toBeGreaterThanOrEqual(clean.hpf);
  });

  it("tames harsh hi-hat highs and lifts dull melody presence", () => {
    const harshHat = computeAutoEq("hihat", { sub: -60, mud: -30, body: -35, high: -25 }, "funk");
    expect(harshHat.high).toBeLessThan(-1);
    const dullMelody = computeAutoEq("melody", { sub: -60, mud: -35, body: -30, high: -42 }, "swing");
    expect(dullMelody.high).toBeGreaterThan(1.5);
  });
});

describe("readMix EQ & reverb persistence", () => {
  it("round-trips per-channel EQ and global reverb settings within bounds", () => {
    const mix = defaultMix();
    mix.reverbLevel = 62;
    mix.reverbDecay = 48;
    mix.channels.chords.eq = { hpf: 180, low: -4, mid: -3, high: 1.5 };
    const loaded = readMix(JSON.parse(JSON.stringify(mix)));
    expect(loaded.reverbLevel).toBe(62);
    expect(loaded.reverbDecay).toBe(48);
    expect(loaded.channels.chords.eq).toEqual({ hpf: 180, low: -4, mid: -3, high: 1.5 });

    const clamped = readMix({ reverbLevel: 999, reverbDecay: 2, channels: { chords: { eq: { hpf: 9999, low: -50, mid: 50, high: 2 } } } });
    expect(clamped.reverbLevel).toBe(mix.reverbLevel === 62 ? defaultMix().reverbLevel : 0);
    expect(clamped.reverbDecay).toBe(defaultMix().reverbDecay);
    expect(clamped.channels.chords.eq.high).toBe(2);
  });
});

describe("slash chord formatting", () => {
  it("formats slash chords and preserves repeated-chord slashes", () => {
    expect(prettyChord("Bbmaj7/D")).toBe("B♭Δ7/D");
    expect(prettyChord("Ab9sus/Eb")).toBe("A♭9sus/E♭");
    expect(prettyChord("F#m7/E")).toBe("F♯−7/E");
    expect(barSymbols(["Ebmaj9", "Ebmaj9", "Bbmaj7/D"])).toEqual(["E♭Δ9", "/", "B♭Δ7/D"]);
  });
});
