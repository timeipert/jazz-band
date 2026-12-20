import { describe, expect, it } from "vitest";
import { parseLickText } from "../src/engine/lickText";

describe("quick lick text parser", () => {
  it("parses notes, flats/sharps, durations, and rests across bars", () => {
    const res = parseLickText("F3:0.5 Ab3:0.5 Bb3:1 r:0.5 C4:1.5 Eb4:1", "F minor lick", 120);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.title).toBe("F minor lick");
      expect(res.data.bpm).toBe(120);
      expect(res.data.phrases[0].notes.map((n) => n.midi)).toEqual([53, 56, 58, 60, 63]);
      expect(res.data.phrases[0].notes[4].bar).toBe(2);
    }
  });

  it("handles invalid input gracefully", () => {
    expect(parseLickText("   ").ok).toBe(false);
    expect(parseLickText("r:2 r:2").ok).toBe(false);
    expect(parseLickText("Z9:1").ok).toBe(false);
  });
});
