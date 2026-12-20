import { describe, expect, it } from "vitest";
import { BASS_SOUNDS, compSound, inferFeelFromStyle, resolveBassSound, resolveCompInstrument, SOLOISTS } from "../src/audio/player";
import { perform } from "../src/engine/arrange";
import { BASS_HI, BASS_LO, DROP_HI } from "../src/engine/bass";
import { readIreal } from "../src/songs/ireal";
import { defaultArrangement, SCHEMES } from "../src/songs";

describe("new jazz and latin styles", () => {
  it("plays samba in straight eighths with partido-alto rim, surdo kick, and 16th bass pickups", () => {
    const samba = SCHEMES.find((s) => s.id === "samba")!;
    const p = perform(samba, defaultArrangement(samba), 3);
    const music = p.events.filter((e) => e.beat >= p.songStart);
    expect(music.every((e) => e.straight === 1)).toBe(true);
    expect(music.some((e) => e.instrument === "drums" && e.piece === "crossStick")).toBe(true);
    expect(music.some((e) => e.instrument === "drums" && e.piece === "hihat")).toBe(true);
    // Samba hi-hat stays in brisk 8ths (no 16th-note machine-gun across every beat at 172 BPM).
    const sambaHats = music.filter((e) => e.instrument === "drums" && e.piece === "hihat");
    expect(sambaHats.length).toBeLessThanOrEqual(p.timeline.bars.length * 9.5);
    expect(music.some((e) => e.instrument === "bass" && e.tag === "pickup" && Math.abs((e.beat - p.songStart) % 1 - 0.75) < 1e-6)).toBe(true);
  });

  it("plays afro-cuban with straight eighths, mambo bell, son clave, and tumbao bass", () => {
    const afro = SCHEMES.find((s) => s.id === "afro")!;
    const p = perform(afro, defaultArrangement(afro), 3);
    const music = p.events.filter((e) => e.beat >= p.songStart);
    expect(music.every((e) => e.straight === 1)).toBe(true);
    expect(music.some((e) => e.instrument === "drums" && e.piece === "rideBell")).toBe(true);
    expect(music.some((e) => e.instrument === "drums" && e.piece === "crossStick")).toBe(true);
    expect(music.some((e) => e.instrument === "bass" && Math.abs((e.beat - p.songStart) % 4 - 1.5) < 1e-6)).toBe(true);
  });

  it("plays jazz-funk with straight 16th comping, Bootsy/Joe Dart bass, compact voicings, and locked drums", () => {
    for (const id of ["funk", "vulf-funk"]) {
      const funk = SCHEMES.find((s) => s.id === id)!;
      expect(funk, id).toBeDefined();
      expect(funk.tempo!).toBeLessThanOrEqual(112);
      const p = perform(funk, defaultArrangement(funk), 3, { comp: "epiano" });
      const music = p.events.filter((e) => e.beat >= p.songStart);
      expect(music.every((e) => e.straight === 1)).toBe(true);
      expect(music.some((e) => e.instrument === "drums" && e.piece === "snare" && !e.tag)).toBe(true);
      // Zero bebop bomb kicks on locked straight-style funk drums.
      expect(music.filter((e) => e.instrument === "drums" && e.tag === "bomb")).toEqual([]);
      expect(music.some((e) => e.instrument === "bass" && Math.abs((e.beat - p.songStart) % 4 - 2.5) < 1e-6)).toBe(true);

      // True 16th-note comping stabs (off the 8th-note grid) and compact voicings (<= 4 notes on non-hit chords).
      const compNotes = music.filter((e) => e.instrument === "piano" && e.tag !== "hit" && e.tag !== "ending");
      expect(compNotes.some((e) => Math.abs(((e.beat - p.songStart) * 2) % 1) > 1e-6)).toBe(true);
      const byStroke = new Map<number, number[]>();
      for (const e of compNotes) byStroke.set(e.beat, [...(byStroke.get(e.beat) ?? []), e.midi!]);
      expect([...byStroke.values()].every((notes) => notes.length <= 4)).toBe(true);

      // Bass uses melodic pitch variety (>= 6 distinct pitch classes), zero overlaps, and leaves Beat 2 mostly open for snare.
      const bass = music.filter((e) => e.instrument === "bass").sort((a, b) => a.beat - b.beat);
      const pitchClasses = new Set(bass.map((e) => e.midi! % 12));
      expect(pitchClasses.size).toBeGreaterThanOrEqual(6);
      for (let i = 1; i < bass.length; i++) {
        expect(bass[i - 1].beat + bass[i - 1].duration).toBeLessThanOrEqual(bass[i].beat + 1e-6);
      }
      const onBeatTwo = bass.filter((e) => Math.abs((e.beat - p.songStart) % 4 - 1.0) < 1e-6);
      expect(onBeatTwo.length).toBeLessThanOrEqual(Math.ceil(p.timeline.bars.length * 0.25));

      // Drums include 16th-note funk subdivisions.
      expect(music.some((e) => e.instrument === "drums" && Math.abs(((e.beat - p.songStart) * 4) % 1) < 1e-6 && ((e.beat - p.songStart) * 2) % 1 !== 0)).toBe(true);
    }
  });

  it("defines idiomatic starting tempos on all built-in schemes", () => {
    for (const s of SCHEMES) expect(s.tempo!, s.id).toBeGreaterThanOrEqual(60);
    expect(SCHEMES.find((s) => s.id === "funk")!.tempo!).toBeLessThanOrEqual(112);
    expect(SCHEMES.find((s) => s.id === "ballad")!.tempo!).toBeLessThanOrEqual(80);
    expect(SCHEMES.find((s) => s.id === "samba")!.tempo!).toBeGreaterThanOrEqual(160);
  });

  it("plays ballad softly with swung timing, brush swishes, and spacious sustained bass", () => {
    const ballad = SCHEMES.find((s) => s.id === "ballad")!;
    const p = perform(ballad, defaultArrangement(ballad), 3);
    const music = p.events.filter((e) => e.beat >= p.songStart);
    expect(music.every((e) => !e.straight)).toBe(true);
    expect(music.some((e) => e.instrument === "drums" && e.piece === "snareGhost")).toBe(true);
    const bass = music.filter((e) => e.instrument === "bass" && !e.tag);
    expect(bass.some((e) => e.duration >= 1.8)).toBe(true);
    for (const e of music.filter((x) => x.instrument === "bass")) {
      expect(e.midi! >= BASS_LO && e.midi! <= DROP_HI).toBe(true);
      expect(e.midi!).toBeLessThanOrEqual(e.tag === "drop" ? DROP_HI : BASS_HI);
    }
  });

  it("maps iReal style names to samba, afro, funk, ballad, and bossa", () => {
    const makeLink = (style: string) => `irealb://Test=Comp=${style}=C=n=1r34LbKcu7C7`;
    const styles = ["Samba", "Afro Cuban", "Funk", "Ballad", "Bossa Nova"].map((s) => readIreal(makeLink(s)).charts[0].feel);
    expect(styles).toEqual(["samba", "afro", "funk", "ballad", "bossa"]);
  });
});

describe("sound options and comping instruments", () => {
  it("maps comping instruments cleanly to sample presets", () => {
    expect(compSound("piano", false)).toBe("piano");
    expect(compSound("epiano", false)).toBe("epiano");
    expect(compSound("cp80", true)).toBe("cp80");
    expect(compSound("organ", false)).toBe("organ");
    expect(compSound("vibraphone", false)).toBe("vibraphone");
    expect(compSound("acoustic-guitar", false)).toBe("acoustic-guitar");
    expect(compSound("guitar", false)).toBe("guitar");
    expect(compSound("guitar", true)).toBe("nylon");
    expect(compSound("guitar-four", true)).toBe("nylon");
  });

  it("picks electric bass and idiomatic chord instruments automatically by style", () => {
    expect(resolveBassSound("auto", "funk")).toBe("electric");
    expect(resolveBassSound("auto", "swing")).toBe("upright");
    expect(resolveBassSound("auto", "samba")).toBe("upright");
    expect(resolveBassSound("fretless", "swing")).toBe("fretless");
    expect(resolveCompInstrument("auto", "funk")).toBe("epiano");
    expect(resolveCompInstrument("auto", "bossa")).toBe("guitar");
    expect(resolveCompInstrument("auto", "samba")).toBe("guitar");
    expect(resolveCompInstrument("auto", "swing")).toBe("piano");
    expect(resolveCompInstrument("organ", "funk")).toBe("organ");
    expect(Object.keys(BASS_SOUNDS)).toEqual(["upright", "arco", "electric", "pick", "slap", "fretless", "acoustic"]);
    expect(Object.keys(SOLOISTS)).toContain("alto_sax");
    expect(Object.keys(SOLOISTS)).toContain("muted_trumpet");
    expect(Object.keys(SOLOISTS)).toContain("electric_bass_finger");
    expect(Object.keys(SOLOISTS)).toContain("fretless_bass");

    // Style-hint auto selection & feel inference for Library pieces and Practice drills
    expect(inferFeelFromStyle("Neo-Soul")).toBe("funk");
    expect(inferFeelFromStyle("Bossa Nova")).toBe("bossa");
    expect(inferFeelFromStyle("Medium Up Swing")).toBe("swing");
    expect(resolveCompInstrument("auto", "funk", "Neo-Soul")).toBe("rhodes");
    expect(resolveCompInstrument("auto", "swing", "Hammond Organ Trio")).toBe("organ");
    expect(resolveBassSound("auto", "swing", "Fusion")).toBe("electric");
    expect(resolveBassSound("auto", "blues", "Jazz Blues")).toBe("upright");
    expect(resolveBassSound("auto", "blues", "Chicago Shuffle")).toBe("electric");
  });

  it("generates valid chord voicings for all new comping instruments", () => {
    const scheme = SCHEMES[0];
    for (const comp of ["rhodes", "clavinet", "funk-guitar", "cp80", "organ", "vibraphone", "acoustic-guitar"] as const) {
      const p = perform(scheme, defaultArrangement(scheme), 4, { comp });
      const chords = p.events.filter((e) => e.instrument === "piano");
      expect(chords.length, comp).toBeGreaterThan(50);
      for (const e of chords) expect(e.midi! >= 46 && e.midi! <= 84, comp).toBe(true);
    }
    expect(compSound("rhodes", false)).toBe("rhodes");
    expect(compSound("clavinet", false)).toBe("clavinet");
    expect(compSound("funk-guitar", false)).toBe("funk-guitar");

    // Funk guitar generates a 16th-note dead-string "chuck" motor between chord stabs.
    const funk = SCHEMES.find((s) => s.id === "funk")!;
    const fg = perform(funk, defaultArrangement(funk), 3, { comp: "funk-guitar" });
    const chucks = fg.events.filter((e) => e.instrument === "piano" && e.tag === "chuck");
    expect(chucks.length).toBeGreaterThan(20);
    expect(chucks.every((e) => e.duration <= 0.16 && e.midi! >= 46 && e.midi! <= 84)).toBe(true);
  });
});
