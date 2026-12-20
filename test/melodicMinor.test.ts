import { describe, expect, it } from "vitest";
import { buildScaleExercise, describeMode, MELODIC_MINOR_MODES } from "../src/engine/melodicMinor";
import { assignMonophonicTab } from "../src/engine/transcriptions";

describe("Melodic Minor Lab & 5/6-string bass TAB", () => {
  it("computes accurate parent-scale shortcuts for signature fusion modes", () => {
    const altered = MELODIC_MINOR_MODES.find((m) => m.id === "altered")!;
    const lydDom = MELODIC_MINOR_MODES.find((m) => m.id === "lydian-dom")!;
    const locN2 = MELODIC_MINOR_MODES.find((m) => m.id === "locrian-n2")!;

    // G7alt -> Ab Melodic Minor
    expect(describeMode(altered, 7).parentScale).toBe("A♭ Melodic Minor");
    // C7#11 -> G Melodic Minor
    expect(describeMode(lydDom, 0).parentScale).toBe("G Melodic Minor");
    // Bm7b5 -> D Melodic Minor
    expect(describeMode(locN2, 11).parentScale).toBe("D Melodic Minor");
  });

  it("generates playable 2-bar phrases and 5/6-string bass TAB positions", () => {
    const lydDom = MELODIC_MINOR_MODES.find((m) => m.id === "lydian-dom")!;
    for (const pattern of ["scale", "thirds", "fourths", "triadPair", "enclosure"] as const) {
      const phrase = buildScaleExercise(lydDom, 0, pattern);
      expect(phrase.notes).toHaveLength(16);
      expect(phrase.barStart).toBe(1);
      expect(phrase.barEnd).toBe(2);

      const b5 = assignMonophonicTab(phrase.notes, "bass5");
      const b6 = assignMonophonicTab(phrase.notes, "bass6");
      expect(b5.every((p) => p.str >= 1 && p.str <= 5 && p.fret >= 0)).toBe(true);
      expect(b6.every((p) => p.str >= 1 && p.str <= 6 && p.fret >= 0)).toBe(true);
    }
  });
});
