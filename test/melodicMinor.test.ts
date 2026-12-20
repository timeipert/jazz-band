import { describe, expect, it } from "vitest";
import { parseChord } from "../src/engine/chords";
import {
  buildChallengeMotif,
  buildLabProgressionForm,
  buildScaleExercise,
  describeMode,
  IMPROV_CHALLENGES,
  LAB_PROGRESSIONS,
  MELODIC_MINOR_MODES,
  SCALE_PATTERNS,
} from "../src/engine/melodicMinor";
import { assignMonophonicTab } from "../src/engine/transcriptions";

describe("Melodic Minor Lab, chord progressions & 5/6-string bass TAB", () => {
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

  it("builds valid, parseable chord progressions for every mode and progression preset", () => {
    for (const mode of MELODIC_MINOR_MODES) {
      for (const prog of LAB_PROGRESSIONS) {
        const form = buildLabProgressionForm(mode, 0, prog.id);
        expect(form.length).toBe(prog.id === "vamp" ? 2 : 4);
        if (prog.id !== "vamp") {
          // Real chord transitions have multiple distinct harmonies
          const unique = new Set(form.flat());
          expect(unique.size).toBeGreaterThanOrEqual(2);
        }
        for (const sym of form.flat()) {
          expect(() => parseChord(sym)).not.toThrow();
        }
      }
    }
  });

  it("generates voice-led 4-bar cadence phrases and 2-bar vamps with playable 5/6-string bass TABs", () => {
    const lydDom = MELODIC_MINOR_MODES.find((m) => m.id === "lydian-dom")!;
    for (const pat of SCALE_PATTERNS) {
      const cadencePhrase = buildScaleExercise(lydDom, 0, pat.id, "cadence");
      expect(cadencePhrase.barStart).toBe(1);
      expect(cadencePhrase.barEnd).toBe(4);
      expect(cadencePhrase.notes.length).toBeGreaterThanOrEqual(12);

      const vampPhrase = buildScaleExercise(lydDom, 0, pat.id, "vamp");
      expect(vampPhrase.barEnd).toBe(2);

      const b5 = assignMonophonicTab(cadencePhrase.notes, "bass5");
      const b6 = assignMonophonicTab(cadencePhrase.notes, "bass6");
      expect(b5.every((p) => p.str >= 1 && p.str <= 5 && p.fret >= 0)).toBe(true);
      expect(b6.every((p) => p.str >= 1 && p.str <= 6 && p.fret >= 0)).toBe(true);
    }
  });

  it("builds sparse anti-scale challenge motifs voice-led across 4-bar chord transitions", () => {
    const altered = MELODIC_MINOR_MODES.find((m) => m.id === "altered")!;
    expect(IMPROV_CHALLENGES.length).toBeGreaterThanOrEqual(5);
    for (const ch of IMPROV_CHALLENGES) {
      const motif = buildChallengeMotif(ch, altered, 7, "cadence");
      expect(motif.barEnd).toBe(4);
      expect(motif.notes.length).toBeGreaterThanOrEqual(6);
      expect(motif.notes.length).toBeLessThanOrEqual(16);
    }
  });
});
