import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import {
  BASS_PATTERNS,
  defaultBassPatternSettings,
  patternsOfStyle,
  readBassPatterns,
  resolveDegreeMidi,
} from "../src/engine/bassPatterns";
import { parseChord } from "../src/engine/chords";
import { defaultArrangement, SCHEMES } from "../src/songs";

describe("bass patterns", () => {
  it("provides built-in patterns for every non-walking style including Chameleon", () => {
    for (const style of ["funk", "bossa", "samba", "afro", "halftime", "ballad"] as const) {
      expect(patternsOfStyle(undefined, style).length).toBeGreaterThan(0);
    }
    const chameleon = BASS_PATTERNS.find((p) => p.id === "funk-chameleon");
    expect(chameleon).toBeDefined();
    expect(chameleon?.bars).toBe(2);
    expect(chameleon?.stepsPerBar).toBe(16);
  });

  it("resolves chord degrees cleanly across different chords in bass range", () => {
    const bbm7 = parseChord("Bbm7");
    const eb7 = parseChord("Eb7");
    const rootBb = resolveDegreeMidi("1", bbm7, 0, 28, 60, 38);
    const sixthBb = resolveDegreeMidi("6", bbm7, -1, 28, 60, 38);
    const rootEb = resolveDegreeMidi("1", eb7, 0, 28, 60, 38);
    expect(rootBb % 12).toBe(10); // Bb
    expect(sixthBb % 12).toBe(7); // G
    expect(rootEb % 12).toBe(3); // Eb
  });

  it("plays Chameleon faithfully in Chorus 1 and varies/fills in later choruses", () => {
    const scheme = SCHEMES.find((s) => s.title === "Chameleon") ?? SCHEMES[0];
    const base = defaultArrangement(scheme);
    const arrangement = {
      ...base,
      choruses: [
        { ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const },
        { ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const, intensity: "high" as const, ornaments: "lots" as const },
      ],
    };
    const settings = defaultBassPatternSettings();
    for (const p of patternsOfStyle(settings, "funk")) {
      settings.weights[p.id] = p.id === "funk-chameleon" ? 1 : 0;
    }
    settings.evolution = "exact-then-vary";

    const perf = perform(scheme, arrangement, 42, { bassPatterns: settings });
    const bassNotes = perf.events.filter((e) => e.instrument === "bass");
    expect(bassNotes.length).toBeGreaterThan(20);

    // Chorus 1 (first 2 bars after countIn) should have no fill/skip variations.
    const c1End = perf.songStart + scheme.form.length * 4;
    const c1Notes = bassNotes.filter((e) => e.beat >= perf.songStart && e.beat < c1End);
    expect(c1Notes.some((e) => e.tag === "fill" || e.tag === "skip")).toBe(false);

    // Chorus 2 with high ornaments should introduce variations/fills.
    const c2Notes = bassNotes.filter((e) => e.beat >= c1End);
    expect(c2Notes.some((e) => e.tag === "fill" || e.tag === "skip")).toBe(true);
  });

  it("round-trips custom bass patterns through readBassPatterns", () => {
    const settings = defaultBassPatternSettings();
    settings.own.push({
      id: "custom-1",
      name: "My Groove",
      style: "funk",
      bars: 1,
      stepsPerBar: 16,
      notes: [
        { step: 0, len: 2, degree: "1" },
        { step: 6, len: 2, degree: "b7", octave: -1 },
      ],
    });
    const parsed = readBassPatterns(JSON.stringify(settings));
    expect(parsed.own).toHaveLength(1);
    expect(parsed.own[0].name).toBe("My Groove");
  });
});
