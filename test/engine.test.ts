import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import { BASS_HI, BASS_LO, DROP_HI } from "../src/engine/bass";
import { CHORD_TONES, parseChord } from "../src/engine/chords";
import { flatCurves, randomCurves } from "../src/engine/curves";
import { muddyIntervals } from "../src/engine/voicings";
import { toMidi } from "../src/engine/midi";
import { swingBeat } from "../src/engine/timing";
import { defaultArrangement, randomScheme, SCHEMES } from "../src/songs";

const F_BLUES = SCHEMES[0];
const F_BLUES_ARRANGEMENT = defaultArrangement(F_BLUES);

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

for (const style of ["piano", "guitar", "guitar-four"] as const) {
  describe(`comping (${style})`, () => {
    const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 3, { comp: style });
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

describe("piano comping", () => {
  const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 3);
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
    expect([...sizes.values()].some((n) => n >= 5)).toBe(true);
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
  it("keep 3rd and 7th in every voicing and every note in range (100 seeds, piano and guitar)", () => {
    for (let seed = 0; seed < 100; seed++) {
      for (const comp of ["piano", "guitar"] as const) {
        const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed, { comp });
        const stabs = new Map<number, number[]>();
        for (const e of p.events.filter((x) => x.instrument === "piano" && x.tag !== "approach")) {
          stabs.set(e.beat, [...(stabs.get(e.beat) ?? []), e.midi!]);
        }
        for (const [beat, notes] of stabs) {
          const sb = beat - p.songStart;
          const chord = p.timeline.chordAt(sb % 1 === 0.5 ? sb + 0.5 : sb);
          const pcs = new Set(notes.map((n) => (n - chord.root + 120) % 12));
          const [, third, , seventh] = CHORD_TONES[chord.quality];
          expect(pcs.has(third) && pcs.has(seventh), `seed ${seed}, ${comp}, ${chord.symbol} at ${sb}`).toBe(true);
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

describe("curves", () => {
  const calm = { register: 0, density: 0, color: 0, intensity: 0.2, kicks: 0, ornaments: 0, sustain: 1 };
  const wild = { register: 1, density: 1, color: 1, intensity: 1, kicks: 1, ornaments: 1, sustain: 0 };
  const flat = (values: typeof calm, seed = 5) =>
    perform(F_BLUES, { ...F_BLUES_ARRANGEMENT, curves: flatCurves(values, 36) }, seed);
  const chords = (p: ReturnType<typeof perform>) => {
    const at = new Map<number, number[]>();
    for (const e of p.events.filter((x) => x.instrument === "piano" && !x.tag)) at.set(e.beat, [...(at.get(e.beat) ?? []), e.midi!].sort((a, b) => a - b));
    return [...at].sort((a, b) => a[0] - b[0]).map(([, notes]) => notes);
  };
  const average = (list: number[]) => list.reduce((s, x) => s + x, 0) / list.length;

  it("leaves earlier bars as they were when a later part is redrawn", () => {
    const curves = structuredClone(F_BLUES_ARRANGEMENT.curves);
    for (const key of Object.keys(curves) as (keyof typeof curves)[]) curves[key].fill(1, 24);
    const early = (p: ReturnType<typeof perform>) => p.events.filter((e) => e.beat - p.songStart < 16 * 4 && e.instrument !== "piano");
    expect(early(perform(F_BLUES, { ...F_BLUES_ARRANGEMENT, curves }, 5))).toEqual(early(perform(F_BLUES, F_BLUES_ARRANGEMENT, 5)));
  });

  it("goes from few, lean, low chords to many, rich, high ones", () => {
    const [quiet, busy] = [chords(flat(calm)), chords(flat(wild))];
    expect(busy.length).toBeGreaterThan(quiet.length * 2);
    expect(average(busy.map((c) => c.length))).toBeGreaterThan(average(quiet.map((c) => c.length)) + 1.5);
    expect(average(busy.map((c) => c[c.length - 1]))).toBeGreaterThan(average(quiet.map((c) => c[c.length - 1])) + 12);
  });

  it("adds drum kicks and passing chords only when turned up", () => {
    const count = (p: ReturnType<typeof perform>, ...tags: string[]) => p.events.filter((e) => tags.includes(e.tag ?? "")).length;
    expect(count(flat(calm), "kick", "bomb", "approach", "drop")).toBe(0);
    expect(count(flat(wild), "kick", "bomb")).toBeGreaterThan(20);
    expect(count(flat(wild), "approach")).toBeGreaterThan(5);
  });

  it("rarely strikes the identical voicing twice in a row", () => {
    let repeats = 0;
    let all = 0;
    for (let seed = 0; seed < 50; seed++) {
      const list = chords(perform(F_BLUES, F_BLUES_ARRANGEMENT, seed));
      all += list.length;
      repeats += list.filter((c, i) => i > 0 && c.join() === list[i - 1].join()).length;
    }
    expect(repeats / all).toBeLessThan(0.05);
  });
});

describe("changes of feel", () => {
  it("are prepared: the bass walks two bars early and the drummer plays a fill", () => {
    const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 1);
    expect(p.timeline.bars.slice(8, 12).map((b) => b.plan.bass)).toEqual(["halftime", "halftime", "swing", "swing"]);
    expect(p.events.some((e) => e.tag === "fill" && e.bar === 11)).toBe(p.timeline.hits.every((h) => Math.floor(h.beat / 4) !== 11));
  });

  it("straighten and swing the eighths step by step", () => {
    const arrangement = { ...F_BLUES_ARRANGEMENT, choruses: [{ bass: "swing", drums: "swing" }, { bass: "bossa", drums: "bossa" }, { bass: "swing", drums: "swing" }] as const };
    const p = perform(F_BLUES, { ...arrangement, choruses: [...arrangement.choruses] }, 1);
    const straight = [9, 10, 11, 12, 22, 23, 24].map((i) => p.timeline.bars[i].straight);
    expect(straight[0]).toBe(0);
    expect(straight[1]).toBeCloseTo(1 / 3);
    expect(straight[2]).toBeCloseTo(2 / 3);
    expect(straight[3]).toBe(1);
    expect(straight[4]).toBeCloseTo(2 / 3);
    expect(straight[5]).toBeCloseTo(1 / 3);
    expect(straight[6]).toBe(0);
  });
});

describe("harmony and phrases", () => {
  const symbolAt = (p: ReturnType<typeof perform>, beat: number) => p.timeline.chordAt(beat).symbol;

  it("never lets a piano chord sound into a different harmony", () => {
    for (let seed = 0; seed < 100; seed++) {
      for (const comp of ["piano", "guitar"] as const) {
        const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed, { comp });
        for (const e of p.events.filter((x) => x.instrument === "piano" && x.tag !== "hit" && x.tag !== "ending")) {
          const beat = e.beat - p.songStart;
          const chordBeat = beat % 1 === 0.5 ? beat + 0.5 : beat;
          for (let t = chordBeat; t < beat + e.duration; t += 0.25) {
            expect(symbolAt(p, t), `seed ${seed}, ${comp}, beat ${beat}`).toBe(symbolAt(p, chordBeat));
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

describe("piano spacing", () => {
  it("never strikes two chords less than one beat apart", () => {
    for (let seed = 0; seed < 200; seed++) {
      const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed);
      const beats = [...new Set(p.events.filter((e) => e.instrument === "piano").map((e) => e.beat))].sort((a, b) => a - b);
      for (let i = 1; i < beats.length; i++) expect(beats[i] - beats[i - 1], `seed ${seed}, beat ${beats[i]}`).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("chord schemes", () => {
  const all = [...SCHEMES, randomScheme(1), randomScheme(2)];

  it("all play with every chord instrument, with forms of a multiple of four bars", () => {
    for (const scheme of all) {
      expect(scheme.form.length % 4, scheme.id).toBe(0);
      for (const comp of ["piano", "epiano", "guitar", "guitar-four"] as const) {
        const p = perform(scheme, defaultArrangement(scheme), 4, { comp });
        for (const instrument of ["piano", "bass", "drums"]) {
          expect(p.events.filter((e) => e.instrument === instrument).length, `${scheme.id} ${comp} ${instrument}`).toBeGreaterThan(50);
        }
        for (const e of p.events.filter((x) => x.instrument === "bass")) {
          expect(e.midi! >= BASS_LO && e.midi! <= DROP_HI, `${scheme.id} bass ${e.midi}`).toBe(true);
        }
        for (const e of p.events.filter((x) => x.instrument === "piano")) {
          expect(e.midi! >= 46 && e.midi! <= 84, `${scheme.id} ${comp} chord note ${e.midi}`).toBe(true);
        }
      }
    }
  });

  it("plays a bossa nova in even eighths with a rim figure and no ride", () => {
    const bossa = SCHEMES.find((s) => s.id === "bossa")!;
    const p = perform(bossa, defaultArrangement(bossa), 2);
    const music = p.events.filter((e) => e.beat >= p.songStart && p.timeline.barAt(e.beat - p.songStart).plan.bass === "bossa");
    expect(music.every((e) => e.straight)).toBe(true);
    expect(music.filter((e) => e.piece === "ride")).toEqual([]);
    expect(music.filter((e) => e.piece === "crossStick").length).toBeGreaterThan(40);
  });

});

describe("colour and literature rules", () => {
  const withColor = (color: number, seed: number) => {
    const curves = structuredClone(F_BLUES_ARRANGEMENT.curves);
    curves.color.fill(color);
    return perform(F_BLUES, { ...F_BLUES_ARRANGEMENT, curves }, seed);
  };
  const onsets = (p: ReturnType<typeof perform>) => [...new Set(p.events.filter((e) => e.instrument === "piano").map((e) => e.beat))];

  it("changes the harmony of strokes, never the rhythm", () => {
    for (let seed = 0; seed < 20; seed++) expect(onsets(withColor(1, seed)), `seed ${seed}`).toEqual(onsets(withColor(0, seed)));
  });

  it("keeps approach and passing chords rare at medium colour (at most one each per phrase)", () => {
    let colour = 0;
    let phrases = 0;
    for (let seed = 0; seed < 50; seed++) {
      const p = withColor(0.6, seed);
      phrases += p.phrases.length;
      colour += new Set(p.events.filter((e) => e.tag === "approach").map((e) => e.beat)).size;
    }
    expect(colour / phrases).toBeLessThan(0.2);
  });

  it("respects the low interval limits in almost every voicing", () => {
    let muddy = 0;
    let all = 0;
    for (let seed = 0; seed < 50; seed++) {
      const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed);
      const at = new Map<number, number[]>();
      for (const e of p.events.filter((x) => x.instrument === "piano")) at.set(e.beat, [...(at.get(e.beat) ?? []), e.midi!]);
      for (const notes of at.values()) {
        all++;
        if (muddyIntervals(notes.sort((a, b) => a - b)) > 0) muddy++;
      }
    }
    expect(muddy / all).toBeLessThan(0.02);
  });
});

describe("random shapes", () => {
  it("are repeatable, differ between seeds, stay in range and change at phrase level", () => {
    expect(randomCurves(3, 3, 12)).toEqual(randomCurves(3, 3, 12));
    expect(randomCurves(3, 3, 12)).not.toEqual(randomCurves(4, 3, 12));
    for (let seed = 0; seed < 50; seed++) {
      const c = randomCurves(seed, 3, 12);
      for (const values of Object.values(c)) {
        expect(values).toHaveLength(36);
        for (const v of values) expect(v >= 0 && v <= 1).toBe(true);
      }
      // Loud and busy move together more often than not.
      const up = c.intensity.filter((v, i) => i > 0 && Math.sign(v - c.intensity[i - 1]) === Math.sign(c.density[i] - c.density[i - 1])).length;
      expect(up).toBeGreaterThan(10);
    }
  });
});
