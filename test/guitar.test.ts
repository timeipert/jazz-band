import { describe, expect, it } from "vitest";
import {
  defaultGuitarRig,
  extractGuitarArtifacts,
  GUITAR_CABINETS,
  GUITAR_PACKS,
  GUITAR_PRESETS,
  normalizeGuitarRig,
} from "../src/audio/guitarAmp";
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
    expect(Object.keys(GUITAR_PACKS)).toContain("fluid-clean");
    expect(Object.keys(GUITAR_CABINETS)).toContain("1x15-warm");
    expect(Object.keys(GUITAR_PRESETS)).toContain("tweed");

    const parsed = normalizeGuitarRig({ pack: "invalid", drive: 250, bass: -40, tone: 75, artifacts: 80 });
    expect(parsed.pack).toBe("fatboy-jazz");
    expect(parsed.drive).toBe(100);
    expect(parsed.bass).toBe(-12);
    expect(parsed.tone).toBe(75);
    expect(parsed.artifacts).toBe(80);
  });
});
