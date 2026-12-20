import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import { flatCurves } from "../src/engine/curves";
import { createRng } from "../src/engine/rng";
import { applyEnsemblePocket, autoSwing, buildTempoMap, estimateTempo, eventTime, placementMs, unwarpBeat, warpBeat } from "../src/engine/timing";
import type { NoteEvent } from "../src/engine/types";
import { defaultArrangement, SCHEMES } from "../src/songs";
import { checkPiece } from "../src/songs/piece";

describe("Friberg & Sundström swing curve", () => {
  it("keeps ~100 ms offbeat eighths at medium-fast tempos and tapers smoothly", () => {
    expect(autoSwing(90)).toBeGreaterThan(0.7);
    expect(autoSwing(200)).toBeCloseTo(2 / 3, 2);
    for (const tempo of [200, 220, 240, 260]) {
      const offbeatMs = (1 - autoSwing(tempo)) * (60000 / tempo);
      expect(offbeatMs).toBeGreaterThan(85);
      expect(offbeatMs).toBeLessThan(115);
    }
    expect(autoSwing(320)).toBeGreaterThanOrEqual(0.53);
  });

  it("places hi-hat backbeats crisp and feathered kick softly behind", () => {
    const drum = (piece: NoteEvent["piece"], beat: number): NoteEvent => ({
      instrument: "drums",
      piece,
      beat,
      duration: 0.5,
      velocity: 80,
      jitterMs: 0,
      bar: 0,
    });
    expect(placementMs(drum("hihatFoot", 1), 130)).toBeLessThan(0);
    expect(placementMs(drum("kick", 0), 130)).toBeGreaterThan(0);
    expect(placementMs(drum("ride", 1.5), 130)).toBeGreaterThan(placementMs(drum("ride", 1), 130));
  });
});

describe("correlated ensemble pocket", () => {
  it("correlates timing drift across bass and drums on the same beat", () => {
    const events: NoteEvent[] = [];
    for (let b = 0; b < 64; b++) {
      events.push({ instrument: "bass", beat: b, duration: 0.9, midi: 40, velocity: 85, jitterMs: 0, bar: Math.floor(b / 4) });
      events.push({ instrument: "drums", beat: b, duration: 0.5, piece: "ride", velocity: 80, jitterMs: 0, bar: Math.floor(b / 4) });
    }
    applyEnsemblePocket(events, createRng(12), 64);
    const bass = events.filter((e) => e.instrument === "bass").map((e) => e.jitterMs);
    const drums = events.filter((e) => e.instrument === "drums").map((e) => e.jitterMs);
    expect(bass).toEqual(drums);
    expect(Math.max(...bass.map(Math.abs))).toBeLessThanOrEqual(4.5);
    // Autocorrelation across consecutive beats should be clearly positive (AR(1) drift).
    let num = 0;
    let den = 0;
    for (let i = 1; i < bass.length; i++) {
      num += bass[i] * bass[i - 1];
      den += bass[i] * bass[i];
    }
    expect(num / den).toBeGreaterThan(0.5);
  });
});

describe("Markov ride variations", () => {
  it("varies 4/4 swing ride patterns across choruses while keeping ride active", () => {
    const scheme = SCHEMES[0];
    const arr = defaultArrangement(scheme);
    const swingOnly = { ...arr, choruses: arr.choruses.map(() => ({ bass: "swing" as const, drums: "swing" as const })) };
    const patterns = new Set<string>();
    for (let seed = 1; seed <= 10; seed++) {
      const p = perform(scheme, swingOnly, seed);
      for (const bar of p.timeline.bars.filter((b) => !b.isEnding)) {
        const rides = p.events
          .filter((e) => e.instrument === "drums" && (e.piece === "ride" || e.piece === "rideBell") && e.bar === bar.index)
          .map((e) => (e.beat - p.songStart - bar.start).toFixed(1));
        if (rides.length > 0) patterns.add(rides.join(","));
      }
    }
    expect(patterns.size).toBeGreaterThan(2);
  });

  it("responds to Style ride and pocket curves and upgrades older saved 7-curve pieces", () => {
    const scheme = SCHEMES[0];
    const base = defaultArrangement(scheme);
    const bars = base.curves.register.length;
    const swingOnly = base.choruses.map(() => ({ bass: "swing" as const, drums: "swing" as const }));

    const sparse = perform(scheme, { ...base, choruses: swingOnly, curves: flatCurves({ ride: 0.05, pocket: 0 }, bars) }, 7);
    const driving = perform(scheme, { ...base, choruses: swingOnly, curves: flatCurves({ ride: 0.95, pocket: 1 }, bars) }, 7);

    const rideCount = (p: ReturnType<typeof perform>) =>
      p.events.filter((e) => e.instrument === "drums" && (e.piece === "ride" || e.piece === "rideBell")).length;
    const jitterSpread = (p: ReturnType<typeof perform>) =>
      p.events.filter((e) => e.instrument === "bass").reduce((s, e) => s + Math.abs(e.jitterMs), 0);

    expect(rideCount(driving)).toBeGreaterThan(rideCount(sparse));
    expect(jitterSpread(driving)).toBeGreaterThan(jitterSpread(sparse));

    // Legacy 7-curve piece payload still decodes with default curves for the new parameters.
    const legacy = {
      title: "Legacy",
      chart: "F7 | Bb7 | F7 | C7",
      ending: "F6",
      feels: ["swing"],
      curves: {
        register: [0.5, 0.5, 0.5, 0.5],
        density: [0.5, 0.5, 0.5, 0.5],
        color: [0.5, 0.5, 0.5, 0.5],
        intensity: [0.5, 0.5, 0.5, 0.5],
        kicks: [0.5, 0.5, 0.5, 0.5],
        ornaments: [0.3, 0.3, 0.3, 0.3],
        sustain: [0.5, 0.5, 0.5, 0.5],
      },
    };
    const decoded = checkPiece(legacy);
    expect(decoded.curves?.ride).toHaveLength(4);
    expect(decoded.curves?.bassMotion).toHaveLength(4);
    expect(decoded.curves?.bassSpace).toHaveLength(4);
    expect(decoded.curves?.pocket).toHaveLength(4);
    expect(decoded.curves?.tempoDrift).toHaveLength(4);
  });

  it("applies continuous monotonic human tempo drift when enabled and stays exact at 0", () => {
    expect(warpBeat(16, { drift: 0, driftSeed: 3 })).toBe(16);
    expect(warpBeat(-2, { drift: 1, driftSeed: 3 })).toBe(-2);

    const opts = { drift: 0.6, driftSeed: 7 };
    let prev = -4;
    for (let b = -3; b <= 64; b += 0.5) {
      const w = warpBeat(b, opts);
      expect(w).toBeGreaterThan(prev);
      expect(unwarpBeat(w, opts)).toBeCloseTo(b, 6);
      prev = w;
    }

    // Per-bar TempoMap: steady metronome for first 16 beats, then human breathing afterwards.
    const tempoMap = buildTempoMap(32, (b) => (b < 16 ? 0 : 0.8), 7);
    expect(warpBeat(8, { tempoMap })).toBeCloseTo(8, 6);
    expect(warpBeat(24, { tempoMap })).not.toBeCloseTo(24, 2);
    expect(unwarpBeat(warpBeat(24, { tempoMap }), { tempoMap })).toBeCloseTo(24, 4);

    const sample: NoteEvent = { instrument: "bass", beat: 12, duration: 1, velocity: 85, jitterMs: 0, bar: 3 };
    const strict = eventTime(sample, { tempo: 120, swing: 0.5, drift: 0, driftSeed: 7 });
    const human = eventTime(sample, { tempo: 120, swing: 0.5, drift: 0.8, driftSeed: 7 });
    expect(human.start).not.toBeCloseTo(strict.start, 3);
  });
});

describe("estimateTempo", () => {
  it("estimates idiomatic tempos from style, feel, meter, and harmonic rhythm", () => {
    expect(estimateTempo({ feel: "ballad", style: "Ballad", form: [["Fmaj7"], ["Gm7", "C7"]] })).toBe(68);
    expect(estimateTempo({ feel: "swing", style: "Up Tempo Swing", form: [["Bbmaj7", "G7"], ["Cm7", "F7"]] })).toBe(204);
    expect(estimateTempo({ feel: "bossa", style: "Bossa Nova", form: [["Cmaj7"], ["Dm7"]] })).toBe(128);
    expect(estimateTempo({ feel: "samba", form: [["Dm7"], ["G7"]] })).toBe(184);
    expect(estimateTempo({ feel: "funk", form: [["F9"], ["Bb9"]] })).toBe(108);
    expect(estimateTempo({ feel: "swing", form: [["Cm7"], ["Cm7"]], meters: ["3/4"] })).toBe(152);
    expect(estimateTempo({ feel: "swing", form: [["Cmaj7", "Eb7", "Abmaj7"], ["B7", "Emaj7", "G7"]] })).toBe(138);
  });
});
