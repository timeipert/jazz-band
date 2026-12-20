import { describe, expect, it } from "vitest";
import { parseChord } from "../src/engine/chords";
import { chordScaleInfo, extractPieceScales, extractTransitions, guideTonePath } from "../src/engine/practice";

describe("practice library analysis", () => {
  it("computes idiomatic scale names, notes, and guide tones including altered & lydian colors", () => {
    const dm7 = chordScaleInfo(parseChord("Dm7"));
    expect(dm7.scaleName).toBe("Dorian");
    expect(dm7.guideTones).toEqual(["F", "C"]);
    expect(dm7.notes).toHaveLength(7);

    const g7alt = chordScaleInfo(parseChord("G7alt"));
    expect(g7alt.scaleName).toBe("Altered (Super Locrian)");

    const bmaj = chordScaleInfo(parseChord("Bmaj7#11"));
    expect(bmaj.scaleName).toBe("Lydian");
  });

  it("extracts ii-V-I cadences and ii-V pairs with exact 1-based bar ranges", () => {
    const form = [["Dm7"], ["G7"], ["Cmaj7"], ["Cmaj7"], ["Cm7"], ["F7"], ["Bbmaj7"], ["Bbmaj7"]];
    const transitions = extractTransitions(form);
    expect(transitions.some((t) => t.kind === "ii–V–I" && t.fromBar === 1 && t.toBar === 3)).toBe(true);
    expect(transitions.some((t) => t.kind === "ii–V–I" && t.fromBar === 5 && t.toBar === 7)).toBe(true);
    expect(guideTonePath(["Dm7", "G7", "Cmaj7"])).toBe("F/C → B/F → E/B");
  });

  it("deduplicates piece scales and orders them by frequency", () => {
    const form = [["Cm7"], ["Cm7"], ["Cm7"], ["Fm7"], ["G7"], ["Cm7"]];
    const scales = extractPieceScales(form);
    expect(scales[0].symbol).toBe("Cm7");
    expect(scales[0].count).toBe(4);
    expect(scales[0].firstBar).toBe(1);
    expect(scales.map((s) => s.symbol)).toContain("Fm7");
    expect(scales.map((s) => s.symbol)).toContain("G7");
  });
});
