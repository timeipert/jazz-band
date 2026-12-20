import { describe, expect, it } from "vitest";
import {
  buildChordSlots,
  buildTransitionExercise,
  splitBarChords,
  TRANSITION_PATTERNS,
} from "../src/engine/transitionPatterns";
import { assignMonophonicTab } from "../src/engine/transcriptions";

describe("voice-led chord-transition patterns", () => {
  it("splits multi-chord bars while keeping slash chords intact", () => {
    expect(splitBarChords("Dm7b5 / G7alt")).toEqual(["Dm7b5", "G7alt"]);
    expect(splitBarChords("Dm9 G7alt")).toEqual(["Dm9", "G7alt"]);
    expect(splitBarChords("C/E / Fmaj7")).toEqual(["C/E", "Fmaj7"]);
    expect(splitBarChords("–")).toEqual([]);
  });

  it("weaves all 8 patterns smoothly across ii–V–I and minor cadences without robotic leaps at barlines", () => {
    const form = [["Dm7b5"], ["G7alt"], ["CmMaj7"], ["Fm9", "Bb7#11"]];
    const slots = buildChordSlots(form, 1);
    expect(slots).toHaveLength(5);

    for (const pat of TRANSITION_PATTERNS) {
      const phrase = buildTransitionExercise({ form, pattern: pat.id, startBar: 1 });
      expect(phrase.barStart).toBe(1);
      expect(phrase.barEnd).toBe(4);
      expect(phrase.chords).toHaveLength(4);
      expect(phrase.notes.length).toBeGreaterThanOrEqual(12);

      // Check smooth voice-leading across bar 1 -> bar 2 and bar 2 -> bar 3 boundaries
      const b1Notes = phrase.notes.filter((n) => n.bar === 1);
      const b2Notes = phrase.notes.filter((n) => n.bar === 2);
      const b3Notes = phrase.notes.filter((n) => n.bar === 3);
      expect(b1Notes.length).toBeGreaterThan(0);
      expect(b2Notes.length).toBeGreaterThan(0);
      expect(b3Notes.length).toBeGreaterThan(0);

      const jump12 = Math.abs(b2Notes[0].midi - b1Notes[b1Notes.length - 1].midi);
      const jump23 = Math.abs(b3Notes[0].midi - b2Notes[b2Notes.length - 1].midi);
      // Boundary transitions connect smoothly (never wild octave jumps)
      expect(jump12).toBeLessThanOrEqual(6);
      expect(jump23).toBeLessThanOrEqual(6);

      // Verifies 6-string bass TAB generation
      const tab6 = assignMonophonicTab(phrase.notes, "bass6");
      expect(tab6).toHaveLength(phrase.notes.length);
    }
  });
});
