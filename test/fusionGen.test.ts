import { describe, expect, it } from "vitest";
import { parseChord } from "../src/engine/chords";
import { FUSION_FLAVORS, FUSION_PROGRESSIONS, generateFusionLine } from "../src/engine/fusionGen";
import { splitBarChords } from "../src/engine/transitionPatterns";
import { assignMonophonicTab } from "../src/engine/transcriptions";

describe("Neo-Soul sax-fusion generator", () => {
  it("generates deterministic, voice-led 4-bar phrases across all progressions and flavors", () => {
    for (const prog of FUSION_PROGRESSIONS) {
      for (const fl of FUSION_FLAVORS) {
        const a = generateFusionLine({ rootPc: 5, flavor: fl.id, progression: prog.id, seed: 42, octaveShift: 0 });
        const b = generateFusionLine({ rootPc: 5, flavor: fl.id, progression: prog.id, seed: 42, octaveShift: 0 });
        expect(a).toEqual(b);
        expect(a.barStart).toBe(1);
        expect(a.barEnd).toBe(4);
        expect(a.notes.length).toBeGreaterThanOrEqual(10);

        // Multi-chord progression (not a static 1-chord vamp) and all symbols parse
        const syms = a.chords.flatMap((c) => splitBarChords(c));
        expect(new Set(syms).size).toBeGreaterThanOrEqual(3);
        for (const sym of syms) expect(() => parseChord(sym)).not.toThrow();

        // Should always produce valid 6-string bass TABs
        const tab6 = assignMonophonicTab(a.notes, "bass6");
        expect(tab6).toHaveLength(a.notes.length);
        expect(tab6.every((t) => t.str >= 1 && t.str <= 6 && t.fret >= 0)).toBe(true);
      }
    }
  });

  it("shifts pitch register cleanly with octaveShift (-12 / 0 / +12)", () => {
    const low = generateFusionLine({ rootPc: 0, flavor: "siding", seed: 7, octaveShift: -12 });
    const high = generateFusionLine({ rootPc: 0, flavor: "siding", seed: 7, octaveShift: 12 });
    expect(high.notes[0].midi - low.notes[0].midi).toBe(24);
  });
});
