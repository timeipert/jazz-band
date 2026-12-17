import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import { BASS_HI, BASS_LO, DROP_HI } from "../src/engine/bass";
import { CHORD_TONES, parseChord } from "../src/engine/chords";
import { toMidi } from "../src/engine/midi";
import { swingBeat } from "../src/engine/timing";
import { F_BLUES, F_BLUES_ARRANGEMENT } from "../src/songs/f-blues";

const perf = perform(F_BLUES, F_BLUES_ARRANGEMENT, 1);
const of = (instrument: string) => perf.events.filter((e) => e.instrument === instrument);
const songBeat = (beat: number) => beat - perf.songStart;

describe("chord symbols", () => {
  it("parses root and quality", () => {
    expect(parseChord("Bb7")).toMatchObject({ root: 10, quality: "dom7" });
    expect(parseChord("Am7b5")).toMatchObject({ root: 9, quality: "min7b5" });
    expect(parseChord("Bdim7")).toMatchObject({ root: 11, quality: "dim7" });
    expect(parseChord("F6")).toMatchObject({ root: 5, quality: "maj6" });
  });
});

describe("seed", () => {
  it("gives the same performance for the same seed", () => {
    expect(perform(F_BLUES, F_BLUES_ARRANGEMENT, 7).events).toEqual(perform(F_BLUES, F_BLUES_ARRANGEMENT, 7).events);
  });
  it("gives a different performance for another seed", () => {
    expect(perform(F_BLUES, F_BLUES_ARRANGEMENT, 8).events).not.toEqual(perform(F_BLUES, F_BLUES_ARRANGEMENT, 7).events);
  });
});

describe("bass", () => {
  it("stays in the range of an upright bass", () => {
    for (const e of of("bass")) {
      expect(e.midi).toBeGreaterThanOrEqual(BASS_LO);
      expect(e.midi).toBeLessThanOrEqual(e.tag === "drop" ? DROP_HI : BASS_HI);
    }
  });

  it("walks quarter notes in the swing choruses and plays few notes in half-time", () => {
    const perBar = (chorus: number) => {
      const bars = perf.timeline.bars.filter((b) => b.chorus === chorus && b.formBar < 12);
      const counts = bars.map((b) => of("bass").filter((e) => Math.floor(songBeat(e.beat) / 4) === b.index && e.tag !== "skip" && e.tag !== "drop").length);
      return counts.reduce((s, n) => s + n, 0) / counts.length;
    };
    expect(perBar(0)).toBeLessThanOrEqual(3);
    expect(perBar(1)).toBeGreaterThan(3.5);
  });

  it("plays the root on the first beat of most bars that start a new chord in swing", () => {
    const bars = perf.timeline.bars.filter((b) => b.chorus >= 1 && !b.isEnding && b.formBar !== 1);
    let roots = 0;
    for (const bar of bars) {
      const note = of("bass").find((e) => songBeat(e.beat) === bar.index * 4);
      if (note && note.midi! % 12 === bar.slots[0].chord.root) roots++;
    }
    expect(roots / bars.length).toBeGreaterThan(0.6);
  });
});

for (const style of ["cells", "phrases"] as const) {
  describe(`piano (${style})`, () => {
    const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 3, { piano: style });
    const stabs = new Map<number, number[]>();
    for (const e of p.events.filter((x) => x.instrument === "piano" && x.tag !== "approach")) {
      stabs.set(e.beat, [...(stabs.get(e.beat) ?? []), e.midi!]);
    }

    it("voices every chord with its 3rd and 7th (or 6th)", () => {
      for (const [beat, notes] of stabs) {
        const sb = beat - p.songStart;
        const chord = p.timeline.chordAt(sb % 1 === 0.5 ? sb + 0.5 : sb);
        const pcs = new Set(notes.map((n) => (n - chord.root + 120) % 12));
        const [, third, , seventh] = CHORD_TONES[chord.quality];
        expect(pcs.has(third), `3rd of ${chord.symbol} at beat ${sb}`).toBe(true);
        expect(pcs.has(seventh), `7th of ${chord.symbol} at beat ${sb}`).toBe(true);
      }
    });

    it("stays between Bb2 and C6", () => {
      for (const notes of stabs.values()) for (const n of notes) expect(n).toBeGreaterThanOrEqual(46), expect(n).toBeLessThanOrEqual(84);
    });
  });
}

describe("piano comping v2 (phrases)", () => {
  const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 3, { piano: "phrases" });
  const piano = p.events.filter((e) => e.instrument === "piano");

  it("releases each chord before the next one starts", () => {
    const onsets = [...new Set(piano.map((e) => e.beat))].sort((a, b) => a - b);
    for (const e of piano) {
      const next = onsets.find((b) => b > e.beat);
      if (next !== undefined) expect(e.beat + e.duration).toBeLessThanOrEqual(next);
    }
  });

  it("repeats rhythmic motifs: neighbouring phrases share most of their stab positions", () => {
    const rhythm = (phrase: number) =>
      new Set(piano.filter((e) => e.tag === undefined && Math.floor((e.beat - p.songStart) / 8) === phrase).map((e) => (e.beat - p.songStart) % 8));
    let similar = 0;
    for (let phrase = 1; phrase < 18; phrase++) {
      const a = rhythm(phrase - 1);
      const b = rhythm(phrase);
      const shared = [...b].filter((x) => a.has(x)).length;
      if (b.size >= 2 && shared >= 2) similar++;
    }
    expect(similar).toBeGreaterThanOrEqual(2);
  });

  it("uses two-handed spread voicings for some chords", () => {
    const sizes = new Map<number, number>();
    for (const e of piano) sizes.set(e.beat, (sizes.get(e.beat) ?? 0) + 1);
    expect([...sizes.values()].some((n) => n === 5)).toBe(true);
  });

  it("is played louder in the last chorus than in the first", () => {
    const mean = (chorus: number) => {
      const v = piano.filter((e) => e.tag === undefined && p.timeline.barAt(e.beat - p.songStart).chorus === chorus).map((e) => e.velocity);
      return v.reduce((s, x) => s + x, 0) / v.length;
    };
    expect(mean(2)).toBeGreaterThan(mean(0));
  });
});

describe("hits", () => {
  it("are played by all three musicians in every chorus", () => {
    for (const hit of perf.timeline.hits) {
      for (const instrument of ["piano", "bass", "drums"]) {
        const found = of(instrument).some((e) => e.tag === "hit" && songBeat(e.beat) === hit.beat);
        expect(found, `${instrument} at song beat ${hit.beat}`).toBe(true);
      }
    }
  });

  it("silence the band while the hit is held", () => {
    for (const hit of perf.timeline.hits) {
      const inside = perf.events.filter((e) => songBeat(e.beat) > hit.beat && songBeat(e.beat) < hit.beat + 1);
      expect(inside.filter((e) => e.instrument !== "drums" || e.piece === "ride")).toEqual([]);
    }
  });
});

describe("timing", () => {
  it("swings offbeat eighths and keeps triplets in place", () => {
    expect(swingBeat(1.5, 0.66)).toBeCloseTo(1.66);
    expect(swingBeat(2, 0.66)).toBe(2);
    expect(swingBeat(1 + 2 / 3, 0.6)).toBeCloseTo(1 + 2 / 3);
  });
});

describe("MIDI export", () => {
  it("writes a type-1 file with a tempo track and three instrument tracks", () => {
    const bytes = toMidi(perf.events, { tempo: 140, swing: 0.62 });
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("MThd");
    expect(bytes[9]).toBe(1); // format 1
    expect(bytes[11]).toBe(4); // tracks
  });
});

describe("many seeds", () => {
  it("keep 3rd and 7th in every voicing and every note in range (100 seeds, both comping versions)", () => {
    for (let seed = 0; seed < 100; seed++) {
      for (const piano of ["cells", "phrases"] as const) {
        const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed, { piano });
        const stabs = new Map<number, number[]>();
        for (const e of p.events.filter((x) => x.instrument === "piano" && x.tag !== "approach")) {
          stabs.set(e.beat, [...(stabs.get(e.beat) ?? []), e.midi!]);
        }
        for (const [beat, notes] of stabs) {
          const sb = beat - p.songStart;
          const chord = p.timeline.chordAt(sb % 1 === 0.5 ? sb + 0.5 : sb);
          const pcs = new Set(notes.map((n) => (n - chord.root + 120) % 12));
          const [, third, , seventh] = CHORD_TONES[chord.quality];
          expect(pcs.has(third) && pcs.has(seventh), `seed ${seed}, ${piano}, ${chord.symbol} at ${sb}`).toBe(true);
          for (const n of notes) expect(n >= 46 && n <= 84, `seed ${seed}, note ${n}`).toBe(true);
        }
        for (const e of p.events.filter((x) => x.instrument === "bass")) {
          expect(e.midi! >= BASS_LO && e.midi! <= (e.tag === "drop" ? DROP_HI : BASS_HI), `seed ${seed}, bass ${e.midi}`).toBe(true);
        }
      }
    }
  });
});

describe("triplet drops", () => {
  it("roll down in triplets and land on the root of the next chord", () => {
    let drops = 0;
    for (let seed = 0; seed < 20; seed++) {
      const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed);
      const bass = p.events.filter((e) => e.instrument === "bass");
      bass.forEach((e, i) => {
        if (e.tag !== "drop" || bass[i - 1]?.tag === "drop") return;
        const [a, b, c, landing] = bass.slice(i, i + 4);
        drops++;
        expect(a.midi!).toBeGreaterThan(b.midi!);
        expect(b.midi!).toBeGreaterThan(c.midi!);
        expect(c.midi!).toBeGreaterThan(landing.midi!);
        expect(landing.beat).toBeCloseTo(a.beat + 1);
        expect(landing.midi! % 12).toBe(p.timeline.chordAt(landing.beat - p.songStart).root);
      });
    }
    expect(drops).toBeGreaterThan(12);
  });
});

describe("expression", () => {
  const calm = { activity: 0.1, intensity: 0.2, kicks: 0, ornaments: 0, sustain: 1 };
  const wild = { activity: 1, intensity: 1, kicks: 1, ornaments: 1, sustain: 0 };
  const withOverride = (expression: typeof calm, fromBar: number) =>
    perform(F_BLUES, { ...F_BLUES_ARRANGEMENT, overrides: [{ fromBar, expression }] }, 5);

  it("changes live from the given bar on and leaves earlier bars as they were", () => {
    const before = (events: ReturnType<typeof perform>) =>
      events.events.filter((e) => e.beat - events.songStart < 16 * 4 - 8 && e.instrument !== "piano");
    expect(before(withOverride(wild, 16))).toEqual(before(perform(F_BLUES, F_BLUES_ARRANGEMENT, 5)));
  });

  it("adds drum kicks and piano chords when turned up", () => {
    const count = (p: ReturnType<typeof perform>, test: (e: ReturnType<typeof perform>["events"][number]) => boolean) =>
      p.events.filter(test).length;
    const quiet = withOverride(calm, 0);
    const busy = withOverride(wild, 0);
    const kicks = (e: { tag?: string }) => e.tag === "kick" || e.tag === "bomb";
    expect(count(quiet, kicks)).toBe(0);
    expect(count(busy, kicks)).toBeGreaterThan(20);
    expect(count(busy, (e) => e.instrument === "piano")).toBeGreaterThan(count(quiet, (e) => e.instrument === "piano"));
    expect(count(quiet, (e) => e.tag === "drop")).toBe(0);
  });
});

describe("harmony and phrases", () => {
  const symbolAt = (p: ReturnType<typeof perform>, beat: number) => p.timeline.chordAt(beat).symbol;

  it("never lets a piano chord sound into a different harmony", () => {
    for (let seed = 0; seed < 100; seed++) {
      for (const piano of ["cells", "phrases"] as const) {
        const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed, { piano });
        for (const e of p.events.filter((x) => x.instrument === "piano" && x.tag !== "hit" && x.tag !== "ending")) {
          const beat = e.beat - p.songStart;
          const chordBeat = beat % 1 === 0.5 ? beat + 0.5 : beat;
          for (let t = chordBeat; t < beat + e.duration; t += 0.25) {
            expect(symbolAt(p, t), `seed ${seed}, ${piano}, beat ${beat}`).toBe(symbolAt(p, chordBeat));
          }
        }
      }
    }
  });

  it("plays at most one triplet drop in any eight bars", () => {
    for (let seed = 0; seed < 100; seed++) {
      const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed);
      const bars = [...new Set(p.events.filter((e) => e.tag === "drop").map((e) => e.bar))];
      for (let i = 1; i < bars.length; i++) expect(bars[i] - bars[i - 1], `seed ${seed}`).toBeGreaterThanOrEqual(8);
    }
  });

  it("uses only chord tones on beats 1 and 3 of the two-feel", () => {
    for (let seed = 0; seed < 100; seed++) {
      const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed);
      for (const e of p.events.filter((x) => x.instrument === "bass" && !x.tag)) {
        const beat = e.beat - p.songStart;
        if (!p.timeline.barAt(beat).plan.bass.startsWith("half")) continue;
        const chord = p.timeline.chordAt(beat);
        expect(CHORD_TONES[chord.quality], `seed ${seed}, beat ${beat}`).toContain((e.midi! - chord.root + 120) % 12);
      }
    }
  });

  it("divides each chorus into phrases that state, repeat and build", () => {
    const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 1);
    expect(p.phrases.map((x) => x.role).slice(0, 3)).toEqual(["statement", "repeat", "build"]);
    expect(p.phrases).toHaveLength(9);
  });
});
