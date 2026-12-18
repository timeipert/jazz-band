import { describe, expect, it } from "vitest";
import { BASS_SOUNDS, compSound, resolveBassSound, SOLOISTS } from "../src/audio/player";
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

  it("plays jazz-funk with straight eighths, snare backbeats, and syncopated kick/bass", () => {
    const funk = SCHEMES.find((s) => s.id === "funk")!;
    const p = perform(funk, defaultArrangement(funk), 3);
    const music = p.events.filter((e) => e.beat >= p.songStart);
    expect(music.every((e) => e.straight === 1)).toBe(true);
    expect(music.some((e) => e.instrument === "drums" && e.piece === "snare" && !e.tag)).toBe(true);
    expect(music.some((e) => e.instrument === "bass" && Math.abs((e.beat - p.songStart) % 4 - 2.5) < 1e-6)).toBe(true);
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

  it("picks electric bass automatically for funk and upright otherwise", () => {
    expect(resolveBassSound("auto", "funk")).toBe("electric");
    expect(resolveBassSound("auto", "swing")).toBe("upright");
    expect(resolveBassSound("auto", "samba")).toBe("upright");
    expect(resolveBassSound("fretless", "swing")).toBe("fretless");
    expect(Object.keys(BASS_SOUNDS)).toEqual(["upright", "arco", "electric", "fretless", "acoustic"]);
    expect(Object.keys(SOLOISTS)).toContain("alto_sax");
    expect(Object.keys(SOLOISTS)).toContain("muted_trumpet");
  });

  it("generates valid chord voicings for all new comping instruments", () => {
    const scheme = SCHEMES[0];
    for (const comp of ["cp80", "organ", "vibraphone", "acoustic-guitar"] as const) {
      const p = perform(scheme, defaultArrangement(scheme), 4, { comp });
      const chords = p.events.filter((e) => e.instrument === "piano");
      expect(chords.length).toBeGreaterThan(50);
      for (const e of chords) expect(e.midi! >= 46 && e.midi! <= 84).toBe(true);
    }
  });
});
