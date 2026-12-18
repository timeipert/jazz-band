import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import { chordTones, parseChord, pitchClassesOf } from "../src/engine/chords";
import { flatCurves } from "../src/engine/curves";
import { BASS_HI, BASS_LO } from "../src/engine/bass";
import { OPEN_STRINGS, solveWalkingPhrase } from "../src/engine/bassHmm";
import type { WalkBeatSpec } from "../src/engine/bassHmm";
import { createRng } from "../src/engine/rng";
import { defaultArrangement, SCHEMES } from "../src/songs";

function iiVI(): WalkBeatSpec[] {
  const chords = [parseChord("Dm7"), parseChord("G7"), parseChord("Cmaj7"), parseChord("Cmaj7")];
  const specs: WalkBeatSpec[] = [];
  for (let bar = 0; bar < 4; bar++) {
    const chord = chords[bar];
    const nextChord = chords[Math.min(3, bar + 1)];
    const chordChangesNextBar = bar < 2;
    for (let b = 0; b < 4; b++) {
      specs.push({
        beat: bar * 4 + b,
        barIndex: bar,
        beatInBar: b,
        barSplit: 2,
        chord,
        nextChord,
        isNewChord: b === 0 && bar !== 3,
        isBusy: false,
        isApproach: b === 3 && chordChangesNextBar,
      });
    }
  }
  return specs;
}

describe("bassHmm", () => {
  it("is deterministic for a seed and varies across seeds", () => {
    const specs = iiVI();
    const opts = { lo: BASS_LO, hi: BASS_HI, center: 38, prevMidi: 41 };
    const a1 = solveWalkingPhrase(specs, createRng(42), opts);
    const a2 = solveWalkingPhrase(specs, createRng(42), opts);
    const b = solveWalkingPhrase(specs, createRng(99), opts);
    expect(a1).toEqual(a2);
    expect(a1).not.toEqual(b);
  });

  it("stays in upright bass range and avoids repeated consecutive notes", () => {
    const specs = iiVI();
    for (let seed = 1; seed <= 30; seed++) {
      const notes = solveWalkingPhrase(specs, createRng(seed), { lo: BASS_LO, hi: BASS_HI, center: 38, prevMidi: 41 });
      expect(notes).toHaveLength(16);
      for (let i = 0; i < notes.length; i++) {
        expect(notes[i]).toBeGreaterThanOrEqual(BASS_LO);
        expect(notes[i]).toBeLessThanOrEqual(BASS_HI);
        if (i > 0) expect(notes[i]).not.toBe(notes[i - 1]);
      }
    }
  });

  it("favors stepwise motion and resolves approaches smoothly into new roots", () => {
    const specs = iiVI();
    let totalMoves = 0;
    let stepwise = 0;
    let smoothApproaches = 0;
    let approachCount = 0;

    for (let seed = 1; seed <= 40; seed++) {
      const notes = solveWalkingPhrase(specs, createRng(seed), { lo: BASS_LO, hi: BASS_HI, center: 38, prevMidi: 41 });
      for (let i = 1; i < notes.length; i++) {
        totalMoves++;
        const d = Math.abs(notes[i] - notes[i - 1]);
        if (d <= 2) stepwise++;
        if (specs[i - 1].isApproach && notes[i] % 12 === specs[i].chord.root) {
          approachCount++;
          if ([1, 2, 5, 7].includes(d)) smoothApproaches++;
        }
      }
    }

    expect(stepwise / totalMoves).toBeGreaterThan(0.35);
    expect(approachCount).toBeGreaterThan(40);
    expect(smoothApproaches / approachCount).toBeGreaterThan(0.8);
  });

  it("locks to slash bass notes and busy-bar roots", () => {
    const busy = [parseChord("Dm7"), parseChord("G7"), parseChord("Cmaj7"), parseChord("A7")];
    const specs: WalkBeatSpec[] = busy.map((chord, b) => ({
      beat: b,
      barIndex: 0,
      beatInBar: b,
      barSplit: 2,
      chord,
      nextChord: busy[(b + 1) % 4],
      isNewChord: true,
      isBusy: true,
      isApproach: false,
    }));
    const notes = solveWalkingPhrase(specs, createRng(7), { lo: BASS_LO, hi: BASS_HI, center: 38, prevMidi: 41 });
    expect(notes.map((n) => n % 12)).toEqual([2, 7, 0, 9]);
  });

  it("anchors strong beats with chord tones and keeps harmony clear", () => {
    const specs = iiVI();
    let strongTotal = 0;
    let strongChordTones = 0;
    let allTotal = 0;
    let allChordTones = 0;

    for (let seed = 1; seed <= 30; seed++) {
      const notes = solveWalkingPhrase(specs, createRng(seed), { lo: BASS_LO, hi: BASS_HI, center: 38, prevMidi: 41 });
      for (let i = 0; i < notes.length; i++) {
        const tones = pitchClassesOf(specs[i].chord, chordTones(specs[i].chord));
        const isChord = tones.has(notes[i] % 12);
        allTotal++;
        if (isChord) allChordTones++;
        if (specs[i].beatInBar === 0 || specs[i].beatInBar === 2) {
          strongTotal++;
          if (isChord) strongChordTones++;
        }
      }
    }

    expect(strongChordTones / strongTotal).toBeGreaterThan(0.9);
    expect(allChordTones / allTotal).toBeGreaterThan(0.65);
  });

  it("explores the upper register and occasionally drops onto resonant open strings", () => {
    const specs = iiVI().map((s) => ({ ...s, registerBias: 4 }));
    let reachedUpper = false;
    let openDropCount = 0;

    for (let seed = 1; seed <= 50; seed++) {
      const notes = solveWalkingPhrase(specs, createRng(seed), { lo: BASS_LO, hi: BASS_HI, center: 38, prevMidi: 46 });
      for (let i = 0; i < notes.length; i++) {
        if (notes[i] >= 46) reachedUpper = true;
        if (i > 0 && notes[i - 1] >= 44 && OPEN_STRINGS.has(notes[i]) && notes[i] - notes[i - 1] <= -7) {
          openDropCount++;
        }
      }
    }

    expect(reachedUpper).toBe(true);
    expect(openDropCount).toBeGreaterThan(0);
  });

  it("includes occasional breathing half-notes in swing without losing the walking pulse", () => {
    const scheme = SCHEMES[0];
    const arr = defaultArrangement(scheme);
    const swing = { ...arr, choruses: arr.choruses.map(() => ({ bass: "swing" as const, drums: "swing" as const })) };
    let breaths = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const p = perform(scheme, swing, seed);
      breaths += p.events.filter((e) => e.instrument === "bass" && !e.tag && e.duration >= 1.7).length;
    }
    expect(breaths).toBeGreaterThan(0);
  });

  it("avoids A-B-A ping-ponging and bar-to-bar repeats on static chords", () => {
    const f7 = parseChord("F7");
    const specs: WalkBeatSpec[] = Array.from({ length: 16 }, (_, t) => ({
      beat: t,
      barIndex: Math.floor(t / 4),
      beatInBar: t % 4,
      barSplit: 2,
      chord: f7,
      nextChord: f7,
      isNewChord: t === 0,
      isBusy: false,
      isApproach: false,
    }));

    let pingPongs = 0;
    let totalChecks = 0;
    let exactBarRepeats = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const notes = solveWalkingPhrase(specs, createRng(seed), { lo: BASS_LO, hi: BASS_HI, center: 38, prevMidi: 41 });
      for (let t = 2; t < notes.length; t++) {
        totalChecks++;
        if (notes[t] === notes[t - 2]) pingPongs++;
      }
      for (let bar = 1; bar < 4; bar++) {
        const prevBar = notes.slice((bar - 1) * 4, bar * 4).join(",");
        const currBar = notes.slice(bar * 4, (bar + 1) * 4).join(",");
        if (prevBar === currBar) exactBarRepeats++;
      }
    }
    expect(pingPongs / totalChecks).toBeLessThan(0.05);
    expect(exactBarRepeats).toBe(0);
  });

  it("responds to Style bassMotion and bassSpace parameters", () => {
    const scheme = SCHEMES[0];
    const base = defaultArrangement(scheme);
    const swingOnly = base.choruses.map(() => ({ bass: "swing" as const, drums: "swing" as const }));
    const bars = base.curves.register.length;

    const run = (bassMotion: number, bassSpace: number) =>
      perform(scheme, { ...base, choruses: swingOnly, curves: flatCurves({ bassMotion, bassSpace }, bars) }, 5);

    const tight = run(0, 0);
    const wide = run(1, 0.9);
    const avgLeap = (p: ReturnType<typeof perform>) => {
      const notes = p.events.filter((e) => e.instrument === "bass" && !e.tag).map((e) => e.midi!);
      let sum = 0;
      for (let i = 1; i < notes.length; i++) sum += Math.abs(notes[i] - notes[i - 1]);
      return sum / (notes.length - 1);
    };
    const breaths = (p: ReturnType<typeof perform>) =>
      p.events.filter((e) => e.instrument === "bass" && !e.tag && e.duration >= 1.7).length;

    expect(avgLeap(wide)).toBeGreaterThan(avgLeap(tight));
    expect(breaths(tight)).toBe(0);
    expect(breaths(wide)).toBeGreaterThan(0);
  });
});
