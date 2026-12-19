import { describe, expect, it } from "vitest";
import {
  computeAutoGainDb,
  defaultGuitarRig,
  extractGuitarArtifacts,
  GUITAR_CABINETS,
  GUITAR_PACKS,
  GUITAR_PRESETS,
  normalizeGuitarRig,
} from "../src/audio/guitarAmp";
import { defaultMastering, MASTERING_PRESETS, normalizeMastering } from "../src/audio/mastering";
import { bassPluckCutoffHz, defaultBassRig, normalizeBassRig } from "../src/audio/bassAmp";
import { AUTO_BOUNDS, AUTO_TARGETS, dbToFader, defaultMix, faderDb, readMix, stepAutoGain, stepFaderAuto, stepMasterGuard } from "../src/audio/mix";
import { perform } from "../src/engine/arrange";
import { parseChord } from "../src/engine/chords";
import { chordTabSummary, fretAssignment, GUITAR_TUNING, guitarCandidates, guitarShellCandidates } from "../src/engine/guitar";
import type { ChordQuality } from "../src/engine/types";
import { defaultArrangement, SCHEMES } from "../src/songs";

const F_BLUES = SCHEMES[0];
const F_BLUES_ARRANGEMENT = defaultArrangement(F_BLUES);

describe("guitar fretboard and voicings", () => {
  it("maps classic Drop-2 and shell voicings onto valid playable strings and frets", () => {
    // C7 Drop-2 on middle strings [5, 4, 3, 2]: G2 Bb2 E3 C4? Let's test F7 Drop-3 [6,4,3,2]: F2 Eb3 A3 D4 = [41, 51, 57, 62] -> x:6=1, x, 4=1, 3=2, 2=3, x
    // Actually standard F13 Drop-3 [6,4,3,2]: F2 (6:1=41), Eb3 (4:1=51), A3 (3:2=57), D4 (2:3=62)
    const f13 = fretAssignment([41, 51, 57, 62]);
    expect(f13).not.toBeNull();
    expect(f13!.map((p) => p.str)).toEqual([6, 4, 3, 2]);
    expect(f13!.map((p) => p.fret)).toEqual([1, 1, 2, 3]);
    expect(chordTabSummary(f13!)).toBe("1 x 1 2 3 x");

    // Cmaj7 Drop-2 on [4, 3, 2, 1]: E3 B3 D4 G4 -> [52, 59, 62, 67] -> 4:2, 3:4, 2:3, 1:3
    const cmaj9 = fretAssignment([52, 59, 62, 67]);
    expect(cmaj9).not.toBeNull();
    expect(cmaj9!.map((p) => p.str)).toEqual([4, 3, 2, 1]);
    expect(cmaj9!.map((p) => p.fret)).toEqual([2, 4, 3, 3]);
  });

  it("rejects physically unplayable close clusters and wide stretches", () => {
    // Cluster E3 F3 F#3 G3 cannot fit comfortably across strings.
    expect(fretAssignment([52, 53, 54, 55])).toBeNull();
    // Huge stretch across fret 1 and fret 10 on contiguous strings is rejected.
    expect(fretAssignment([41, 55, 65, 74])).toBeNull();
  });

  it("generates physically playable guitar voicings for all 12 roots and 10 qualities", () => {
    const roots = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
    const suffixes: Record<ChordQuality, string> = {
      dom7: "7",
      min7: "m7",
      maj7: "maj7",
      maj6: "6",
      dim7: "o7",
      min7b5: "m7b5",
      sus7: "7sus",
      aug7: "7#5",
      min6: "m6",
      minMaj7: "mmaj7",
    };
    for (const root of roots) {
      for (const quality of Object.keys(suffixes) as ChordQuality[]) {
        const chord = parseChord(`${root}${suffixes[quality]}`);
        const drops = guitarCandidates(chord);
        const shells = guitarShellCandidates(chord);
        expect(drops.length, `${chord.symbol} drops`).toBeGreaterThan(0);
        expect(shells.length, `${chord.symbol} shells`).toBeGreaterThan(0);
        for (const notes of [...drops, ...shells]) {
          const pos = fretAssignment(notes);
          expect(pos, `${chord.symbol} ${notes.join(",")}`).not.toBeNull();
          expect(pos!.every((p) => p.midi === GUITAR_TUNING[6 - p.str].midi + p.fret)).toBe(true);
        }
      }
    }
  });

  it("only plays physically playable guitar grips in a full performance", () => {
    for (const comp of ["guitar", "guitar-four", "acoustic-guitar"] as const) {
      const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 5, { comp });
      let unplayable = 0;
      for (const v of p.voicings) {
        if (!v.moved && fretAssignment(v.notes) === null) unplayable++;
      }
      expect(unplayable, `${comp} unplayable count`).toBe(0);
    }
  });

  it("extracts fretboard slide and ghost-strum artifacts when grips move across frets", () => {
    const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 3, { comp: "guitar" });
    const artifacts = extractGuitarArtifacts(p.events);
    expect(artifacts.some((a) => a.kind === "slide")).toBe(true);
    expect(artifacts.some((a) => a.kind === "ghost")).toBe(true);
    for (const a of artifacts) {
      expect(a.beat).toBeGreaterThanOrEqual(0);
      expect(a.velocity).toBeGreaterThan(0);
    }
  });

  it("normalizes guitar amp, cabinet, pack, and artifact settings safely", () => {
    const base = defaultGuitarRig();
    expect(base.pack).toBe("fatboy-jazz");
    expect(base.ampForKeys).toBe(true);
    expect(base.autoGain).toBe(true);
    expect(Object.keys(GUITAR_PACKS)).toContain("fluid-clean");
    expect(Object.keys(GUITAR_CABINETS)).toContain("1x15-warm");
    expect(Object.keys(GUITAR_PRESETS)).toContain("tweed");
    expect(Object.keys(GUITAR_PRESETS)).toContain("funkWah");

    const parsed = normalizeGuitarRig({ pack: "invalid", ampForKeys: false, autoGain: false, drive: 250, bass: -40, tone: 75, wah: 130, phaser: -10, artifacts: 80 });
    expect(parsed.pack).toBe("fatboy-jazz");
    expect(parsed.ampForKeys).toBe(false);
    expect(parsed.autoGain).toBe(false);
    expect(parsed.drive).toBe(100);
    expect(parsed.bass).toBe(-12);
    expect(parsed.tone).toBe(75);
    expect(parsed.wah).toBe(100);
    expect(parsed.phaser).toBe(0);
    expect(parsed.artifacts).toBe(80);
  });

  it("computes perceptual auto-gain compensation for EQ, tone, cabinet, and drive", () => {
    const direct = normalizeGuitarRig({ preset: "direct", ...GUITAR_PRESETS.direct.values });
    expect(computeAutoGainDb(direct)).toBe(0);

    // Scooping mids or darkening tone boosts makeup gain; boosting mids/drive trims it.
    const darkScooped = normalizeGuitarRig({ cab: "1x15-warm", drive: 5, bass: 0, mid: -8, treble: 0, tone: 20 });
    const loudHot = normalizeGuitarRig({ cab: "off", drive: 60, bass: 4, mid: 8, treble: 4, tone: 100 });
    expect(computeAutoGainDb(darkScooped)).toBeGreaterThan(4);
    expect(computeAutoGainDb(loudHot)).toBeLessThan(-3);
  });

  it("provides mastering presets, normalization, and a stereo jazz quartet default mix", () => {
    const m = defaultMastering();
    expect(m.preset).toBe("jazz-club");
    expect(Object.keys(MASTERING_PRESETS)).toEqual(["funk-pump", "jazz-club", "studio-tape", "modern-punch", "transparent"]);
    const norm = normalizeMastering({ preset: "unknown", glue: 999, width: -10, warmth: 9, room: 140, drumPunch: -20 });
    expect(norm.preset).toBe("jazz-club");
    expect(norm.glue).toBe(100);
    expect(norm.width).toBe(0);
    expect(norm.warmth).toBe(6);
    expect(norm.room).toBe(100);
    expect(norm.drumPunch).toBe(0);

    const mix = defaultMix();
    expect(mix.autoGain).toBe(true);
    expect(mix.channels.bass.pan).toBe(0);
    expect(mix.channels.kick.pan).toBe(0);
    expect(mix.channels.ride.pan).toBeLessThan(0);
    expect(mix.channels.hihat.pan).toBeGreaterThan(0);
    expect(mix.channels.chords.pan).toBeLessThan(0);
    expect(readMix({ autoGain: false }).autoGain).toBe(false);
  });

  it("levels hot/quiet channels slowly without pumping rests and guards master peaks", () => {
    // Silence (< -40 dBFS) holds trim steady instead of pumping.
    expect(stepAutoGain(-2.5, 0.002, -19, 0.5)).toBe(-2.5);
    // Hot signal (-10 dBFS, rms ~ 0.316) trims smoothly downward toward -19 dBFS.
    expect(stepAutoGain(0, 0.316, -19, 0.5)).toBeLessThan(-0.5);
    // Quiet signal (-30 dBFS, rms ~ 0.0316) lifts gently upward toward -19 dBFS.
    expect(stepAutoGain(0, 0.0316, -19, 0.5)).toBeGreaterThan(0.2);
    // Master peak exceeding ceiling (0.98 > 0.81) pulls master guard down quickly.
    expect(stepMasterGuard(0, 0.98, 0.1)).toBeLessThan(-0.5);
  });

  it("rides actual channel and master faders while preserving user offsets and master ceiling", () => {
    expect(faderDb(100)).toBeCloseTo(0, 4);
    expect(dbToFader(0)).toBeCloseTo(100, 4);
    expect(dbToFader(faderDb(75))).toBeCloseTo(75, 4);

    // Hot signal (-10 dBFS, rawRms ~ 0.316) turns channel fader smoothly below 100.
    expect(stepFaderAuto(100, 0.316, -19, 0, 0.5)).toBeLessThan(98);
    // Quiet signal (-30 dBFS, rawRms ~ 0.0316) raises channel fader smoothly above 100.
    expect(stepFaderAuto(100, 0.0316, -19, 0, 0.5)).toBeGreaterThan(101);
    // Silence (< -40 dBFS) or zeroed fader stays untouched.
    expect(stepFaderAuto(112, 0.002, -19, 0, 0.5)).toBe(112);
    expect(stepFaderAuto(0, 0.316, -19, 0, 0.5)).toBe(0);

    // User +4 dB bias on a signal already hitting -19 dBFS pushes fader higher instead of fighting down.
    const rawForMinus19 = 0.1122;
    expect(stepFaderAuto(100, rawForMinus19, -19, 4, 0.5)).toBeGreaterThan(100.5);

    // Master guard pulls down below user's -6 dB ceiling on clipping and recovers toward -6 dB, never above.
    const ducked = stepMasterGuard(-6, 0.98, 0.1, -6);
    expect(ducked).toBeLessThan(-6.5);
    const recovered = stepMasterGuard(ducked, 0.3, 1.0, -6);
    expect(recovered).toBeGreaterThan(ducked);
    expect(recovered).toBeLessThanOrEqual(-6);
  });

  it("auto-mixes dense drum sub-channels asymmetrically and shapes electric bass pluck brightness", () => {
    // Loud 16th hi-hat (rms ~ 0.18 -> -14.9 dBFS) vs -28.5 dBFS target trims down rapidly below 85.
    const tamedHat = stepFaderAuto(100, 0.18, AUTO_TARGETS.hihat!, 0, 1.0, AUTO_BOUNDS.hihat!, 0.85);
    expect(tamedHat).toBeLessThan(85);
    // Quiet foot-chick hi-hat (rms ~ 0.015 -> -36.5 dBFS) never boosts above +1.5 dB ceiling.
    const gentleHat = stepFaderAuto(100, 0.015, AUTO_TARGETS.hihat!, 0, 10.0, AUTO_BOUNDS.hihat!, 0.85);
    expect(gentleHat).toBeLessThanOrEqual(dbToFader(1.5) + 0.01);

    // Electric bass pluck LPF darkens ghost notes and opens on accented pops.
    expect(bassPluckCutoffHz(50, true)).toBeLessThan(1000);
    expect(bassPluckCutoffHz(105, false)).toBeGreaterThan(2200);
  });
});

describe("bass amp settings", () => {
  it("falls back to the defaults and keeps every value inside its range", () => {
    expect(normalizeBassRig(null)).toEqual(defaultBassRig());
    expect(normalizeBassRig("x")).toEqual(defaultBassRig());
    const odd = normalizeBassRig({ punch: 99, growl: -99, drive: "high", cabinet: 100, pluck: 120.4, thump: Number.NaN, snap: 999, dead: -5 });
    expect(odd.snap).toBe(250);
    expect(odd.dead).toBe(0);
    expect(odd.punch).toBe(9);
    expect(odd.growl).toBe(-6);
    expect(odd.drive).toBe(defaultBassRig().drive);
    expect(odd.cabinet).toBe(1800);
    expect(odd.pluck).toBe(120);
    expect(odd.thump).toBe(defaultBassRig().thump);
  });
});
