import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import { BASS_HI, BASS_LO, DROP_HI } from "../src/engine/bass";
import { CHORD_TONES, parseChord } from "../src/engine/chords";
import { channelGain, defaultMix, readMix } from "../src/audio/mix";
import { DEFAULT_WEIGHTS, RULES, total } from "../src/engine/rules";
import { checkPiece, decodePiece, encodePiece, parseChart } from "../src/songs/piece";
import { cycleHit, spliceHits, strengthIn } from "../src/songs/hits";
import { defaultRhythm, FIGURES, library, readRhythm } from "../src/engine/figures";
import { unheard } from "../src/engine/plan";
import { meterOf, METERS } from "../src/engine/meter";
import { chartBars, parseAlts, parseMeters } from "../src/songs/piece";
import { keySignature, transposeMelody, transposeSymbol } from "../src/engine/transpose";
import { placeChords } from "../src/songs/place";
import { removeTag } from "../src/songs/library";
import { chordTones } from "../src/engine/chords";
import { spell } from "../src/engine/spelling";
import { readChart, readIreal, toSymbol, unscramble } from "../src/songs/ireal";
import { addPieces, chartToPiece, search } from "../src/songs/library";
import { figures, insert, melodyNotes, toEntries } from "../src/engine/score";
import { readMusicXml, readScoreFile } from "../src/songs/musicxml";
import { flatCurves, presetCurves, shiftTo, randomCurves } from "../src/engine/curves";
import { muddyIntervals, shapeCost } from "../src/engine/voicings";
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
    for (let seed = 0; seed < 40; seed++) {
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
    // Averaged over several seeds: one seed alone can draw an unusual register offset.
    const seeds = [1, 2, 3, 4, 5, 6];
    const [quiet, busy] = [seeds.flatMap((s) => chords(flat(calm, s))), seeds.flatMap((s) => chords(flat(wild, s)))];
    // Every new chord is heard even at the lowest density (and in half-time bars), so the floor is high.
    expect(busy.length).toBeGreaterThan(quiet.length * 1.6);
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
  it("arrive cleanly on the downbeat, after a break and a drum fill", () => {
    const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 1);
    expect(p.timeline.bars.slice(8, 14).map((b) => b.plan.bass)).toEqual(["halftime", "halftime", "halftime", "halftime", "swing", "swing"]);
    const brk = p.timeline.hits.find((h) => h.isBreak);
    expect(brk).toBeDefined();
    // The break is on beat 3 of the last bar of the first chorus and lasts two beats.
    expect(brk!.beat).toBe(F_BLUES.form.length * 4 - 2);
    expect(brk!.length).toBe(2);
    expect(p.events.some((e) => e.tag === "fill" && e.instrument === "drums" && e.beat - p.songStart > brk!.beat && e.beat - p.songStart < brk!.beat + 2)).toBe(true);
    // Only the drummer plays between the break chord and the downbeat.
    const quiet = p.events.filter((e) => e.instrument !== "drums" && e.beat - p.songStart > brk!.beat + 1e-6 && e.beat - p.songStart < brk!.beat + 2 - 1e-6);
    expect(quiet).toEqual([]);
  });

  it("can be switched off", () => {
    expect(perform(F_BLUES, { ...F_BLUES_ARRANGEMENT, breaks: false }, 1).timeline.hits.some((h) => h.isBreak)).toBe(false);
  });

  it("switch the eighths from swung to even on the downbeat of the new feel", () => {
    const arrangement = { ...F_BLUES_ARRANGEMENT, choruses: [{ bass: "swing", drums: "swing" }, { bass: "bossa", drums: "bossa" }, { bass: "swing", drums: "swing" }] as const };
    const p = perform(F_BLUES, { ...arrangement, choruses: [...arrangement.choruses] }, 1);
    const straight = [10, 11, 12, 22, 23, 24].map((i) => p.timeline.bars[i].straight);
    expect(straight).toEqual([0, 0, 1, 1, 1, 0]);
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
  it("never strikes two chords less than one beat apart", { timeout: 20000 }, () => {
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

describe("voicing shapes from the listening marks", () => {
  it("rates a close voicing as good and holes, doublings and a shrill top as bad", () => {
    expect(shapeCost([52, 58, 62, 69])).toBe(0); // E3 Bb3 D4 A4, marked good
    expect(shapeCost([54, 60, 71, 76, 78])).toBeGreaterThan(5); // Gb3 C4 B4 E5 Gb5, marked odd
  });

  it("are followed by nearly every chord", () => {
    let bad = 0;
    let all = 0;
    for (let seed = 0; seed < 30; seed++) {
      const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, seed);
      const at = new Map<number, number[]>();
      for (const e of p.events.filter((x) => x.instrument === "piano" && !x.tag)) at.set(e.beat, [...(at.get(e.beat) ?? []), e.midi!]);
      for (const notes of at.values()) {
        all++;
        if (shapeCost(notes.sort((a, b) => a - b)) > 3) bad++;
      }
    }
    expect(bad / all).toBeLessThan(0.03);
  });
});

describe("own pieces and hits", () => {
  const piece = {
    title: "Fünf Takte",
    chart: "Cm7 | F7 | Bbmaj9\nG7alt Cm7 | F13",
    ending: "Bb6",
    hits: [
      { bar: 2, beat: 1.5 },
      { bar: 2, beat: 2 },
      { bar: 2, beat: 2.5 },
      { bar: 5, beat: 3.5 },
    ],
    feels: ["swing", "bossa"] as ("swing" | "bossa")[],
  };

  it("reads a chart and names the bar of a mistake", () => {
    expect(parseChart(piece.chart)).toEqual([["Cm7"], ["F7"], ["Bbmaj9"], ["G7alt", "Cm7"], ["F13"]]);
    expect(() => parseChart("C7 | Xyz")).toThrow("Bar 2");
    expect(() => parseChart("C7 F7 G7 C7 F7")).toThrow("four chords");
  });

  it("survives a link and drops what is not usable", () => {
    const curves = presetCurves("build", 2, 5);
    const back = decodePiece(encodePiece({ ...piece, curves }));
    expect(back.title).toBe(piece.title);
    expect(back.hits).toEqual(piece.hits);
    expect(back.curves!.register).toHaveLength(10);
    const bad = checkPiece({ ...piece, hits: [{ bar: 99, beat: 0 }, { bar: 1, beat: 0.3 }], curves: { register: [2] } });
    expect(bad.hits).toEqual([]);
    expect(bad.curves).toBeUndefined();
  });

  it("are played by the whole band at every written position, also in a run", () => {
    const form = parseChart(piece.chart);
    const arrangement = {
      countInBars: 1,
      choruses: piece.feels.map((feel) => ({ bass: feel, drums: feel })),
      hits: piece.hits,
      curves: presetCurves("build", 2, form.length),
    };
    for (let seed = 0; seed < 20; seed++) {
      const p = perform({ title: piece.title, form, ending: piece.ending }, arrangement, seed);
      expect(p.timeline.hits).toHaveLength(8);
      for (const hit of p.timeline.hits) {
        for (const instrument of ["piano", "bass", "drums"]) {
          const found = p.events.some((e) => e.instrument === instrument && e.tag === "hit" && e.beat - p.songStart === hit.beat);
          expect(found, `seed ${seed}, ${instrument}, beat ${hit.beat}`).toBe(true);
        }
      }
      expect(p.timeline.hits.filter((h) => h.final)).toHaveLength(1);
    }
  });
});

describe("voicing rules that can be switched", () => {
  const run = (change: Partial<typeof DEFAULT_WEIGHTS>, seed = 3) =>
    perform(F_BLUES, F_BLUES_ARRANGEMENT, seed, { rules: { ...DEFAULT_WEIGHTS, ...change } });

  it("changes nothing at the built-in strength", () => {
    expect(run({}).events).toEqual(perform(F_BLUES, F_BLUES_ARRANGEMENT, 3).events);
  });

  it("leaves out a switched-off family, and falls back if all are off", () => {
    expect(run({ spread: 0, rich: 0 }).voicings.every((v) => v.family === "shell" || v.family === "rootless")).toBe(true);
    const none = run({ shell: 0, rootless: 0, rich: 0, spread: 0 });
    expect(none.voicings.every((v) => v.family === "rootless")).toBe(true);
  });

  it("stops following a switched-off rule and does not count it", () => {
    let doubled = 0;
    let usual = 0;
    for (let seed = 0; seed < 20; seed++) {
      const count = (p: ReturnType<typeof run>) => p.voicings.filter((v) => new Set(v.notes.map((n) => n % 12)).size < v.notes.length).length;
      const off = run({ doubled: 0 }, seed);
      doubled += count(off);
      usual += count(run({}, seed));
      expect(off.voicings.every((v) => !("doubled" in v.penalties))).toBe(true);
    }
    expect(doubled).toBeGreaterThan(usual);
  });

  it("keeps every other instrument as it was", () => {
    const others = (p: ReturnType<typeof run>) => p.events.filter((e) => e.instrument === "bass");
    expect(others(run({ stepTop: 0 }))).toEqual(others(run({})));
  });

  it("explains every chord and offers other choices", () => {
    const p = run({});
    expect(p.voicings.length).toBeGreaterThan(30);
    const v = p.voicings[5];
    expect(Object.keys(v.penalties).every((id) => RULES.some((r) => r.id === id))).toBe(true);
    expect(total(v.penalties)).toBeGreaterThanOrEqual(0);
    const others = v.alternatives();
    expect(others.length).toBeGreaterThan(0);
    for (const a of others) expect(a.notes.join()).not.toBe(v.notes.join());
  });
});

describe("hit strengths", () => {
  const form = parseChart("C7 | F7 | C7 | G7");
  const run = (strength: 1 | 2 | 3) =>
    perform(
      { title: "t", form, ending: "C6" },
      {
        countInBars: 1,
        choruses: [{ bass: "swing", drums: "swing" }],
        hits: [{ bar: 2, beat: 1, strength }],
        curves: presetCurves("steady", 1, 4),
      },
      1,
    );
  const at = (p: ReturnType<typeof run>) => p.events.filter((e) => e.tag === "hit" && e.beat - p.songStart === 5);
  const loudness = (p: ReturnType<typeof run>) => at(p).reduce((s, e) => s + e.velocity, 0) / at(p).length;

  it("grow in loudness, and only the big hit uses the crash cymbal", () => {
    expect(loudness(run(1))).toBeLessThan(loudness(run(2)));
    expect(loudness(run(2))).toBeLessThan(loudness(run(3)));
    expect([1, 2, 3].map((s) => at(run(s as 1 | 2 | 3)).some((e) => e.piece === "crash"))).toEqual([false, false, true]);
  });

  it("stop the time only from a normal hit on", () => {
    const walking = (p: ReturnType<typeof run>) => p.events.some((e) => e.instrument === "bass" && e.beat - p.songStart === 6);
    expect(run(1).timeline.hits[0].length).toBe(0.5);
    expect(run(2).timeline.hits[0].length).toBe(1);
    expect(walking(run(1))).toBe(true);
  });
});

describe("mixer", () => {
  it("silences muted channels and, with a solo, all others", () => {
    const mix = defaultMix();
    expect(channelGain(mix, "bass")).toBe(1);
    mix.channels.bass.mute = true;
    expect(channelGain(mix, "bass")).toBe(0);
    mix.channels.snare.solo = true;
    expect(["chords", "drums", "snare", "ride"].map((id) => channelGain(mix, id as "chords"))).toEqual([0, 1, 1, 0]);
    mix.channels.snare.solo = false;
    mix.channels.drums.solo = true;
    expect(["chords", "drums", "snare", "ride"].map((id) => channelGain(mix, id as "chords"))).toEqual([0, 1, 1, 1]);
  });

  it("keeps the default for stored values that make no sense", () => {
    const mix = readMix({ master: 900, channels: { bass: { volume: 40, pan: "left" }, nothing: {} } });
    expect([mix.master, mix.channels.bass.volume, mix.channels.bass.pan]).toEqual([100, 40, 0]);
  });
});

describe("style sliders", () => {
  it("moves a curve to a new mean and keeps the order of its values", () => {
    for (const target of [0, 0.2, 0.8, 1]) {
      const moved = shiftTo([0.1, 0.5, 0.9], target);
      expect(moved.reduce((a, b) => a + b) / 3).toBeCloseTo(target);
      expect(moved[0] <= moved[1] && moved[1] <= moved[2]).toBe(true);
    }
  });
});

describe("hits in chosen choruses", () => {
  const here = (hits: ReturnType<typeof cycleHit>) => [1, 2, 3].map((c) => strengthIn(hits, 4, 1.5, c));

  it("sets every chorus at once, or one alone", () => {
    let hits = cycleHit([], 4, 1.5, 0, 3);
    expect(hits).toEqual([{ bar: 4, beat: 1.5, strength: 1 }]);
    hits = cycleHit(hits, 4, 1.5, 2, 3);
    expect(here(hits)).toEqual([1, 2, 1]);
    hits = cycleHit(cycleHit(cycleHit(hits, 4, 1.5, 1, 3), 4, 1.5, 1, 3), 4, 1.5, 1, 3);
    expect(here(hits)).toEqual([0, 2, 1]);
    expect(here(cycleHit(hits, 4, 1.5, 0, 3))).toEqual([3, 3, 3]);
  });

  it("follows choruses that are copied or removed", () => {
    const hits = [{ bar: 1, beat: 0, choruses: [2] }, { bar: 1, beat: 2 }];
    expect(spliceHits(hits, 1, "copy")[0].choruses).toEqual([2, 3]);
    expect(spliceHits(hits, 0, "remove")[0].choruses).toEqual([1]);
    expect(spliceHits(hits, 1, "remove")).toEqual([{ bar: 1, beat: 2 }]);
  });

  it("sound only where they are meant to", () => {
    const beats = perform(F_BLUES, { ...F_BLUES_ARRANGEMENT, hits: [{ bar: 2, beat: 0, choruses: [2] }], breaks: false }, 1).timeline.hits;
    expect(beats.map((h) => h.beat)).toEqual([(F_BLUES.form.length + 1) * 4]);
  });
});

describe("note spelling", () => {
  const name = (midi: number, chord: string) => {
    const n = spell(midi, parseChord(chord));
    return `${n.letter}${["bb", "b", "", "#", "##"][n.alter + 2]}${n.octave}`;
  };

  it("writes chord tones and tensions by their place in the chord", () => {
    expect([60, 66].map((m) => name(m, "Ab7"))).toEqual(["C4", "Gb4"]);
    expect([61, 63].map((m) => name(m, "D7"))).toEqual(["C#4", "Eb4"]);
    expect(name(68, "C7")).toBe("Ab4");
    expect(name(63, "Cm7")).toBe("Eb4");
    expect(name(56, "Bdim7")).toBe("Ab3");
  });

  it("keeps the octave of the written note and avoids double accidentals", () => {
    expect(name(71, "Dbm7")).toBe("Cb5"); // sounds as B4
    expect(name(59, "Db7")).toBe("Cb4");
  });
});

describe("written notes", () => {
  const e = (tick: number, ticks: number, midis = [60]) => ({ tick, ticks, midis });

  it("replaces what a new note covers and shortens what it cuts", () => {
    expect(insert([e(0, 24), e(24, 24)], e(12, 24, [62]))).toEqual([e(0, 12), e(12, 24, [62])]);
  });

  it("keeps one grid per beat", () => {
    expect(insert([e(0, 6), e(6, 6)], e(4, 4, [62])).every((x) => x.tick % 4 === 0 && x.ticks % 4 === 0)).toBe(true);
  });

  it("splits bars into note values that fill them exactly", () => {
    for (const bar of [[], [e(6, 24)], [e(0, 4), e(4, 4), e(8, 4), e(21, 3)], [e(42, 6)]]) {
      const out = figures(bar);
      expect(out.reduce((sum, f) => sum + f.ticks, 0)).toBe(48);
      expect(out.every((f, i) => f.tick === out.slice(0, i).reduce((sum, x) => sum + x.ticks, 0))).toBe(true);
    }
    expect(figures([e(6, 24)]).map((f) => [f.value, f.midis.length, f.tie])).toEqual([
      ["8", 0, false], ["q", 1, true], ["8", 1, true], ["8", 1, false], ["8", 0, false], ["q", 0, false],
    ]);
  });

  it("writes what the band plays", () => {
    const events = perf.events.filter((x) => x.instrument === "bass");
    for (let bar = 0; bar < 12; bar++) {
      const written = toEntries(events, perf.songStart + bar * 4);
      expect(written.length).toBeGreaterThan(0);
      expect(written.every((x, i) => x.tick + x.ticks <= (written[i + 1]?.tick ?? 48))).toBe(true);
    }
  });
});

describe("melody and corrections", () => {
  const melody = { bars: { "0": [{ tick: 36, ticks: 12, midis: [67] }], "1": [{ tick: 24, ticks: 24, midis: [72], tie: true }], "2": [{ tick: 0, ticks: 12, midis: [72] }] }, choruses: [1, 3] };

  it("plays in the chosen choruses, joins ties and starts a pickup early", () => {
    const n = F_BLUES.form.length * 4;
    expect(melodyNotes(melody, F_BLUES.form.length, 3).map((x) => [x.beat, x.duration])).toEqual([
      [-1, 1], [2, 3], [2 * n - 1, 1], [2 * n + 2, 3],
    ]);
  });

  it("replaces only the corrected bar and leaves the rest of the band as it was", () => {
    const edits = { piano: {}, bass: { "2:3": [{ tick: 0, ticks: 48, midis: [41] }] } };
    const p = perform(F_BLUES, { ...F_BLUES_ARRANGEMENT, edits, melody }, 1);
    const bar = F_BLUES.form.length + 2;
    const bass = (x: typeof p) => x.events.filter((v) => v.instrument === "bass");
    expect(bass(p).filter((v) => v.bar === bar).map((v) => [v.midi, v.beat - p.songStart])).toEqual([[41, bar * 4]]);
    expect(bass(p).filter((v) => v.bar !== bar)).toEqual(bass(perf).filter((v) => v.bar !== bar));
    expect(p.events.filter((v) => v.instrument === "melody")).toHaveLength(4);
    expect(toMidi(p.events, { tempo: 120, swing: 0.66 })[11]).toBe(5);
  });

  it("is kept with a saved piece", () => {
    const piece = checkPiece({ title: "t", chart: "C7 | F7", melody: { bars: { "1": melody.bars["1"], "9": melody.bars["2"] }, choruses: [1, 99] }, edits: { bass: { end: [], "1:1": [{ tick: 40, ticks: 40, midis: [40] }] } } });
    expect(piece.melody).toEqual({ bars: { "1": melody.bars["1"] }, choruses: [1] });
    expect(piece.edits).toEqual({ piano: {}, bass: { end: [], "1:1": [] } });
    expect(decodePiece(encodePiece(piece))).toEqual(piece);
  });
});

describe("MusicXML", () => {
  const note = (step: string, duration: number, extra = "") => `<note>${extra}<pitch><step>${step}</step><octave>5</octave></pitch><duration>${duration}</duration></note>`;
  const harmony = (step: string, kind: string) => `<harmony><root><root-step>${step}</root-step></root><kind>${kind}</kind></harmony>`;
  const xml = `<?xml version="1.0"?><!DOCTYPE score-partwise PUBLIC "a" "b"><score-partwise><work><work-title>A &amp; B</work-title></work><part id="P1">
    <measure number="0" implicit="yes"><attributes><divisions>2</divisions></attributes>${note("G", 2)}</measure>
    <measure number="1">${harmony("C", "minor-seventh")}${note("C", 4)}${harmony("F", "dominant")}${note("E", 4, "<!-- held -->")}</measure>
    <measure number="2">${note("D", 8)}</measure></part></score-partwise>`;

  it("reads melody, chords and pickup", async () => {
    const score = await readScoreFile(new TextEncoder().encode(xml));
    expect([score.title, score.length, score.chart]).toEqual(["A & B", 2, [["Cm7", "F7"], ["F7"]]]);
    expect(score.bars["0"]).toEqual([{ tick: 36, ticks: 12, midis: [79] }]);
    expect(score.bars["1"].map((x) => [x.tick, x.ticks, x.midis[0]])).toEqual([[0, 24, 72], [24, 24, 76]]);
  });

  it("refuses other metres and other files", () => {
    expect(() => readMusicXml("<html></html>")).toThrow(/MusicXML/);
    expect(() => readMusicXml("<score-partwise><part><measure><attributes><time><beats>7</beats><beat-type>8</beat-type></time></attributes></measure></part></score-partwise>")).toThrow(/7\/8/);
  });
});

describe("iReal charts", () => {
  const link = (songs: string[], playlist = "") => `irealb://${encodeURIComponent([...songs, ...(playlist ? [playlist] : [])].join("==="))}`;
  const song = (title: string, music: string) => `${title}=Doe Jane==Medium Swing=C==1r34LbKcu7${unscramble(music)}==160=3`;

  it("undoes the shuffling, which is its own reverse", () => {
    const text = "abcdefghij".repeat(13);
    expect(unscramble(unscramble(text))).toBe(text);
    expect(unscramble(text.slice(0, 50))).toBe(text.slice(0, 50));
    expect(unscramble(text)).not.toBe(text);
  });

  it("writes out repeats, endings and repeated bars", () => {
    const { form } = readChart("*A{T44C^7 |A-7 |N1D-7 G7 }|N2D-7 |G7 |x |Kcl  |r|XyQ  |E-7 A7 Z");
    expect(form.map((b) => b.join(" "))).toEqual([
      "Cmaj7", "Am7", "Dm7 G7", "Cmaj7", "Am7", "Dm7", "G7", "G7", "G7", "G7", "G7", "Em7 A7",
    ]);
  });

  it("maps chord spellings to the ones the band knows", () => {
    expect(["Bb^7", "F#h7", "Ebo", "C-6", "G7sus", "D/F#", "A"].map((c) => toSymbol(c).symbol)).toEqual(
      ["Bbmaj7", "F#m7b5", "Ebdim7", "Cm6", "G7sus", "D6/F#", "A6"],
    );
    expect(toSymbol("D/F#")).toEqual({ symbol: "D6/F#", simplified: false });
  });

  it("reads several songs and the playlist name, and says why one is left out", () => {
    const text = `<a href="${link([song("First", "[T44C^7 |F7 Z"), song("Seven", "[T78C^7 |F7 Z")], "My list")}">x</a>`;
    const result = readIreal(text);
    expect(result.playlist).toBe("My list");
    expect(result.charts.map((c) => [c.title, c.composer, c.style, c.key, c.tempo, c.form.length])).toEqual([["First", "Doe Jane", "Medium Swing", "C", 160, 2]]);
    expect(result.skipped).toEqual([{ title: "Seven", reason: "7/8 time is not supported" }]);
    expect(() => readIreal("nothing here")).toThrow(/irealb/);
  });

  it("adds to the repertoire without overwriting, and finds pieces again", () => {
    const [chart] = readIreal(link([song("First", "[T44C^7 |F7 Z")])).charts;
    const piece = chartToPiece(chart, ["gig"]);
    const changed = { ...piece, chart: "G7" };
    const merged = addPieces([piece], [piece, changed]);
    expect([merged.added, merged.known, merged.library[1].title]).toEqual([1, 1, "First (2)"]);
    expect(search(merged.library, { set: ["First (2)", "First"] }, { text: "doe swing", tag: "gig", setlist: "set" }).map((p) => p.title)).toEqual(["First (2)", "First"]);
    expect(search(merged.library, {}, { text: "nobody", tag: "", setlist: "" })).toEqual([]);
  });
});

describe("rhythm figures", () => {
  it("leaves out switched-off figures, and keeps a style audible if all are off", () => {
    const settings = defaultRhythm();
    const swing = FIGURES.filter((f) => f.style === "swing");
    settings.weights[swing[0].id] = 0;
    expect(library(settings, "swing")).toHaveLength(swing.length - 1);
    for (const f of swing) settings.weights[f.id] = 0;
    expect(library(settings, "swing")).toHaveLength(swing.length);
  });

  it("plays only the figure that is left on", () => {
    const rhythm = defaultRhythm();
    for (const f of FIGURES) if (f.name !== "And of 4, both bars" && f.style === "swing") rhythm.weights[f.id] = 0;
    const p = perform(F_BLUES, F_BLUES_ARRANGEMENT, 3, { rhythm });
    for (const phrase of p.phrases.filter((x) => !x.twoFeel && !x.bossa)) expect(phrase.figure).toBe("swing: And of 4, both bars");
  });

  it("drops stored values that make no sense", () => {
    const read = readRhythm({ weights: { a: 9, b: 0 }, length: 7, vary: false, own: [{ id: "x", name: "x", style: "swing", stabs: [[99, 1]] }] });
    expect(read).toEqual({ weights: { b: 0 }, own: [], vary: false, length: 1 });
  });

  it("counts the chords of two-chord bars that a figure leaves out", () => {
    const bar = { slots: [{ beat: 0 }, { beat: 2 }], meter: meterOf("4/4") } as never;
    expect(unheard([[0, 2], [4, 2]], [bar])).toBe(0);
    expect(unheard([[0, 6]], [bar])).toBe(1);
  });
});

describe("time signatures", () => {
  const song = (meters: string[]) => ({ title: "t", form: meters.map(() => ["Cm7", "F7"]), meters, ending: "Bb6" });
  const arrangement = (bars: number) => ({
    countInBars: 1,
    choruses: [{ bass: "halftime" as const, drums: "halftime" as const }, { bass: "swing" as const, drums: "swing" as const }],
    hits: [{ bar: 1, beat: 2.5 }],
    curves: flatCurves({ register: 0.5, density: 0.7, color: 0.6, intensity: 0.6, kicks: 0.7, ornaments: 0.8, sustain: 0.5 }, bars * 2),
  });

  it("keeps every note inside bars of each length, for every metre", () => {
    for (const sig of Object.keys(METERS)) {
      const meters = Array<string>(8).fill(sig);
      const p = perform(song(meters), arrangement(8), 4);
      const { beats } = meterOf(sig);
      expect(p.timeline.length, sig).toBe(17 * beats);
      expect(p.songStart, sig).toBe(beats);
      for (const e of p.events) expect(e.beat, sig).toBeLessThan(p.totalBeats);
      for (const instrument of ["piano", "bass", "drums"]) expect(p.events.filter((e) => e.instrument === instrument).length, `${sig} ${instrument}`).toBeGreaterThan(8);
      // Walking or two-feel, the bass sounds in every bar.
      for (const bar of p.timeline.bars) {
        const from = p.songStart + bar.start;
        expect(p.events.some((e) => e.instrument === "bass" && e.beat >= from - 1 && e.beat < from + bar.beats), `${sig} bar ${bar.index}`).toBe(true);
      }
    }
  });

  it("walks three quarters in a waltz and plays waltz figures", () => {
    const p = perform(song(Array(8).fill("3/4")), arrangement(8), 2);
    const swing = p.timeline.bars[8];
    const walked = p.events.filter((e) => e.instrument === "bass" && !e.tag && e.beat >= p.songStart + swing.start && e.beat < p.songStart + swing.start + 12);
    expect(walked.length).toBeGreaterThanOrEqual(10);
    for (const phrase of p.phrases) expect(phrase.figure.startsWith("3/4: ")).toBe(true);
  });

  it("changes the time in the middle of a piece", () => {
    const p = perform(song(["4/4", "4/4", "3/4", "5/4"]), arrangement(4), 1);
    expect(p.timeline.bars.slice(0, 5).map((b) => [b.start, b.beats])).toEqual([[0, 4], [4, 4], [8, 3], [11, 5], [16, 4]]);
    expect(p.phrases.map((x) => x.bars.length).slice(0, 3)).toEqual([2, 1, 1]);
    expect(p.timeline.chordAt(11 + 3).symbol).toBe("F7");
  });

  it("reads and writes times in chart text", () => {
    const text = "Cm7 | 3/4 F7 | Bb6 | 4/4 G7";
    expect(parseMeters(text)).toEqual(["4/4", "3/4", "3/4", "4/4"]);
    expect(chartBars(parseChart(text), parseMeters(text)).join(" | ")).toBe(text);
    expect(() => parseChart("7/8 C6")).toThrow(/7\/8/);
  });
});

describe("transposing", () => {
  it("moves roots and keeps the chord kind", () => {
    expect(["Cmaj7", "F#m7b5", "Bb7", "A-"].map((s) => transposeSymbol(s, 2))).toEqual(["Dmaj7", "Abm7b5", "C7", "B-"]);
    expect(transposeSymbol("Cm7", -1)).toBe("Bm7");
    expect(transposeSymbol("Gbm7", 12)).toBe("Gbm7");
  });

  it("moves the melody with the chords", () => {
    const melody = { choruses: [1], bars: { "1": [{ tick: 0, ticks: 12, midis: [60] }] } };
    expect(transposeMelody(melody, -3).bars["1"][0].midis).toEqual([57]);
    expect(melody.bars["1"][0].midis).toEqual([60]);
  });
});

describe("chord kinds and bars with many chords", () => {
  const song = (form: string[][], meters?: string[]) => ({ title: "t", form, meters, ending: "Bb6" });
  const arrangement = (bars: number, feel: "swing" | "halftime" | "bossa") => ({
    countInBars: 1,
    choruses: [{ bass: feel, drums: feel }],
    hits: [],
    curves: flatCurves({ register: 0.5, density: 0.7, color: 0.6, intensity: 0.6, kicks: 0.5, ornaments: 0.3, sustain: 0.5 }, bars),
  });

  it("reads suspended, augmented, minor sixth, minor major and slash chords", () => {
    expect(["C7sus", "C7#5", "Cm6", "Cm^7"].map((s) => parseChord(s).quality)).toEqual(["sus7", "aug7", "min6", "minMaj7"]);
    expect(parseChord("F7/A")).toMatchObject({ root: 5, bass: 9, quality: "dom7" });
    expect(transposeSymbol("F7sus/A", 2)).toBe("G7sus/B");
    expect(toSymbol("Bb-7b5/E").symbol).toBe("Bbm7b5/E");
  });

  it("plays the written bass note and every chord of a full bar, in every feel", () => {
    const form = [["C7/E"], ["Dm7", "G7", "Cmaj7", "A7"], ["Dm7", "Dm7", "Dm7", "G7"], ["C7sus"], ["Fm6"], ["Cm^7"], ["G7#5"], ["C6/G"]];
    for (const feel of ["swing", "halftime", "bossa"] as const) {
      const p = perform(song(form), arrangement(8, feel), 3);
      const bass = (bar: number, beat: number) => p.events.find((e) => e.instrument === "bass" && e.beat === p.songStart + bar * 4 + beat);
      expect(bass(0, 0)!.midi! % 12, feel).toBe(4);
      expect(bass(7, 0)!.midi! % 12, feel).toBe(7);
      expect([0, 1, 2, 3].map((b) => bass(1, b)!.midi! % 12), feel).toEqual([2, 7, 0, 9]);
      for (const beat of [0, 1, 2, 3]) {
        const struck = p.events.some((e) => e.instrument === "piano" && Math.abs(e.beat - (p.songStart + 4 + beat)) <= 0.5);
        expect(struck, `${feel} beat ${beat + 1}`).toBe(true);
      }
    }
  });

  it("writes a held chord as a slash and reads it back", () => {
    const text = "Dm7 / / G7 | C6/E Am7 D7";
    expect(parseChart(text)).toEqual([["Dm7", "Dm7", "Dm7", "G7"], ["C6/E", "Am7", "D7"]]);
    expect(chartBars(parseChart(text)).join(" | ")).toBe(text);
    expect(() => parseChart("/ C7")).toThrow(/holds/);
    expect(() => parseChart("C7 D7 E7 F7 G7")).toThrow(/four/);
  });

  it("keeps the place of an imported chord", () => {
    const meter = meterOf("4/4");
    const place = (...beats: number[]) => placeChords(beats.map((beat, i) => ({ beat, symbol: `${"CDEF"[i]}7` })), meter, new Set());
    expect(place(0, 2)).toEqual(["C7", "D7"]);
    expect(place(0, 3)).toEqual(["C7", "C7", "C7", "D7"]);
    expect(place(0, 1, 2, 3)).toEqual(["C7", "D7", "E7", "F7"]);
    expect(place(0, 2, 3)).toEqual(["C7", "D7", "E7"]);
  });

  it("goes back for a second ending and into the coda", () => {
    const ending = readChart("{C^7 |N1G7 } |N2A7 |F7 <D.C. al 2nd ending>Z");
    expect(ending.form.map((b) => b[0])).toEqual(["Cmaj7", "G7", "Cmaj7", "A7", "F7", "Cmaj7", "A7", "F7"]);
    const coda = readChart("[C^7 |D-7 Q |G7 <D.C. al Coda>|QF7 |Bb7 Z");
    expect(coda.form.map((b) => b[0])).toEqual(["Cmaj7", "Dm7", "G7", "Cmaj7", "Dm7", "F7", "Bb7"]);
  });
});

describe("playlists", () => {
  const piece = (title: string, tags: string[]) => ({ title, chart: "C7", ending: "C7", feels: ["swing", "swing", "swing"] as ["swing", "swing", "swing"], hits: [], tags });

  it("keeps a song that two playlists share until both are deleted", () => {
    const first = addPieces([], [piece("A", ["one"]), piece("B", ["one"])]).library;
    const both = addPieces(first, [piece("B", ["two"])]).library;
    expect(both.map((p) => p.tags)).toEqual([["one"], ["one", "two"]]);
    const once = removeTag(both, "one");
    expect([once.deleted, once.library.map((p) => p.title)]).toEqual([1, ["B"]]);
    expect(removeTag(once.library, "two").library).toEqual([]);
  });
});

describe("written tensions", () => {
  const intervals = (symbol: string) => {
    const form = Array.from({ length: 8 }, () => [symbol]);
    const arrangement = {
      countInBars: 1,
      choruses: [{ bass: "swing" as const, drums: "swing" as const }, { bass: "halftime" as const, drums: "halftime" as const }],
      hits: [],
      curves: flatCurves({ register: 0.5, density: 0.8, color: 0.7, intensity: 0.6, kicks: 0.5, ornaments: 0.3, sustain: 0.5 }, 16),
    };
    const p = perform({ title: "t", form, ending: symbol }, arrangement, 5);
    const strokes = new Map<number, number[]>();
    for (const e of p.events.filter((x) => x.instrument === "piano" && !x.tag)) strokes.set(e.beat, [...(strokes.get(e.beat) ?? []), e.midi! % 12]);
    return [...strokes.values()];
  };

  it("plays what is written and leaves out what it rules out", () => {
    for (const [symbol, written, ruledOut] of [
      ["C7b9", [1], [2]],
      ["C7#9", [3], [2]],
      ["C7#11", [6], [5]],
      ["C13", [9], [8]],
      ["C9", [2], [1, 3]],
      ["C7b5", [6], [7]],
      ["C7alt", [1, 8], [2, 7, 9]],
      ["Cmaj7#11", [6], [5]],
      ["Cadd9", [2], [9]],
    ] as [string, number[], number[]][]) {
      const strokes = intervals(symbol);
      expect(strokes.flat().filter((i) => ruledOut.includes(i)), symbol).toEqual([]);
      const heard = strokes.filter((s) => written.some((i) => s.includes(i)));
      expect(heard.length / strokes.length, symbol).toBeGreaterThan(0.75);
    }
  });

  it("reads them from iReal and writes them for the page", () => {
    expect(["C13b9", "C^7#11", "C-b6", "C2", "C7b9sus"].map((c) => toSymbol(c))).toEqual(
      ["C13b9", "Cmaj7#11", "Cmb6", "Cadd9", "C7b9sus"].map((symbol) => ({ symbol, simplified: false })),
    );
    expect(chordTones(parseChord("C7b5"))).toEqual([0, 4, 6, 10]);
    expect(() => parseChord("Cconstructor")).toThrow(/quality/);
  });
});

describe("key signatures", () => {
  it("names the signature of a key, also after transposing", () => {
    expect([keySignature("Bb"), keySignature("G-"), keySignature("Bb-", 3), keySignature("C", 8), keySignature(undefined)]).toEqual(["Bb", "Gm", "C#m", "Ab", undefined]);
  });
});

describe("alternative chords", () => {
  const chart = "Dm7 G7 {Em7 A7} | Cmaj7 {Am7} | Cmaj7";

  it("are kept out of the main chords and read back", () => {
    expect(parseChart(chart)).toEqual([["Dm7", "G7"], ["Cmaj7"], ["Cmaj7"]]);
    expect(parseAlts(chart)).toEqual([["Em7", "A7"], ["Am7"], undefined]);
  });

  it("survive writing the chart out again", () => {
    const text = chartBars(parseChart(chart), [], parseAlts(chart)).join(" | ");
    expect(parseAlts(text)).toEqual(parseAlts(chart));
    expect(parseChart(text)).toEqual(parseChart(chart));
  });

  it("make the piece play other chords on request", () => {
    const scheme = { id: "t", title: "t", form: parseChart(chart), alts: parseAlts(chart), ending: "Cmaj7", feels: ["swing", "swing", "swing"] as ["swing", "swing", "swing"] };
    const plain = perform(scheme, defaultArrangement(scheme), 1);
    const other = perform(scheme, { ...defaultArrangement(scheme), alternatives: true }, 1);
    expect(plain.timeline.bars[0].slots[0].chord.symbol).toBe("Dm7");
    expect(other.timeline.bars[0].slots[0].chord.symbol).toBe("Em7");
    expect(other.timeline.bars[2].slots[0].chord.symbol).toBe("Cmaj7");
  });

  it("are read from an iReal chart", () => {
    const { form, alts } = readChart("T44*A[C^7 (E-7 A7) |D-7 G7 |C^7 ]");
    expect(form.length).toBe(3);
    expect(alts[0]).toEqual(["Em7", "A7"]);
    expect(alts[0]).toBeTruthy();
    expect(alts[1]).toBeUndefined();
  });
});
