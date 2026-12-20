import { describe, expect, it } from "vitest";
import { FUSION_FLAVORS, generateFusionLine } from "../src/engine/fusionGen";
import { assignMonophonicTab } from "../src/engine/transcriptions";

describe("Neo-Soul sax-fusion generator", () => {
  it("generates deterministic, playable 4-bar phrases for all flavors", () => {
    for (const fl of FUSION_FLAVORS) {
      const a = generateFusionLine({ rootPc: 5, flavor: fl.id, seed: 42, octaveShift: 0 });
      const b = generateFusionLine({ rootPc: 5, flavor: fl.id, seed: 42, octaveShift: 0 });
      expect(a).toEqual(b);
      expect(a.barStart).toBe(1);
      expect(a.barEnd).toBe(4);
      expect(a.notes.length).toBeGreaterThanOrEqual(8);

      // Should always produce valid 6-string bass TABs
      const tab6 = assignMonophonicTab(a.notes, "bass6");
      expect(tab6).toHaveLength(a.notes.length);
      expect(tab6.every((t) => t.str >= 1 && t.str <= 6 && t.fret >= 0)).toBe(true);
    }
  });

  it("shifts pitch register cleanly with octaveShift (-12 / 0 / +12)", () => {
    const low = generateFusionLine({ rootPc: 0, flavor: "siding", seed: 7, octaveShift: -12 });
    const high = generateFusionLine({ rootPc: 0, flavor: "siding", seed: 7, octaveShift: 12 });
    expect(high.notes[0].midi - low.notes[0].midi).toBe(24);
  });
});
