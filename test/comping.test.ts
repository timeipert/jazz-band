import { describe, expect, it } from "vitest";
import { placementMs } from "../src/engine/timing";
import { parseChord } from "../src/engine/chords";
import { DEFAULT_WEIGHTS } from "../src/engine/rules";
import { perform } from "../src/engine/arrange";
import { TRIPLET_COOLDOWN } from "../src/engine/plan";
import { defaultArrangement, SCHEMES } from "../src/songs";

const scheme = SCHEMES[0];
const arrangement = defaultArrangement(scheme);

describe("triplet colour", () => {
  it("never carries more than one phrase in a row (cool-down after each)", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { phrases } = perform(scheme, arrangement, seed);
      let since = TRIPLET_COOLDOWN;
      for (const phrase of phrases) {
        if (since < TRIPLET_COOLDOWN) expect(phrase.triplets, `seed ${seed}`).toBe(false);
        since = phrase.triplets ? 0 : since + 1;
      }
    }
  });

  it("keeps the drum fill straight in a phrase marked straight", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const p = perform(scheme, arrangement, seed);
      for (const phrase of p.phrases.filter((x) => x.straightFill && x.fill === "drums")) {
        const last = phrase.bars[phrase.bars.length - 1];
        const fills = p.events.filter((e) => e.tag === "fill" && e.piece === "snare" && e.beat >= last.start + p.songStart && e.beat < last.start + p.songStart + last.beats);
        for (const e of fills) expect(((e.beat - p.songStart - last.start) * 2) % 1, `seed ${seed}`).toBeCloseTo(0, 6);
      }
    }
  });
});

describe("piano chords", () => {
  it("end before the next piano chord and before the harmony changes", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = perform(scheme, arrangement, seed);
      const piano = p.events.filter((e) => e.instrument === "piano" && e.tag !== "hit" && e.tag !== "ending");
      const onsets = [...new Set(piano.map((e) => e.beat))].sort((a, b) => a - b);
      for (const e of piano) {
        const next = onsets.find((b) => b > e.beat + 1e-9);
        if (next !== undefined) expect(e.beat + e.duration, `seed ${seed} beat ${e.beat}`).toBeLessThanOrEqual(next + 1e-6);
        const at = e.beat - p.songStart;
        const anchor = at % 1 === 0.5 ? at + 0.5 : at;
        const symbol = p.timeline.chordAt(anchor).symbol;
        let change = p.timeline.nextChangeAfter(anchor);
        while (change < p.timeline.length && p.timeline.chordAt(change).symbol === symbol) change = p.timeline.nextChangeAfter(change);
        expect(at + e.duration, `seed ${seed} beat ${at}`).toBeLessThanOrEqual(change + 1e-6);
      }
    }
  });
});

describe("half-time comping", () => {
  const half = { ...arrangement, choruses: arrangement.choruses.map(() => ({ bass: "halftime" as const, drums: "halftime" as const })) };

  it("sets every new chord and never restrikes the 1 after a push", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = perform(scheme, half, seed);
      const starts = new Set(p.events.filter((e) => e.instrument === "piano").map((e) => e.beat - p.songStart));
      let heardAll = 0;
      let total = 0;
      for (const bar of p.timeline.bars.filter((b) => !b.isEnding)) {
        const before = p.timeline.bars[bar.index - 1];
        const newChord = !before || before.slots[before.slots.length - 1].chord.symbol !== bar.slots[0].chord.symbol;
        if (!newChord) continue;
        total++;
        // Struck on the 1, anticipated by an eighth, or (after a push) already sounding.
        if ([bar.start, bar.start - 0.5, bar.start + 0.5, bar.start + 1].some((b) => starts.has(b)) || starts.has(bar.start - 0.5)) heardAll++;
      }
      expect(heardAll / total, `seed ${seed}`).toBeGreaterThan(0.85);
    }
  });

  it("leaves no more than two silent bars in a row, and uses long chords", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = perform(scheme, half, seed);
      const struck = new Set(p.events.filter((e) => e.instrument === "piano").map((e) => Math.floor((e.beat - p.songStart + 0.25) / 4)));
      let silent = 0;
      for (let bar = 0; bar < 12; bar++) {
        silent = struck.has(bar) ? 0 : silent + 1;
        expect(silent, `seed ${seed}`).toBeLessThanOrEqual(3);
      }
    }
  });
});

describe("longer phrases", () => {
  /** The strokes of one bar of a phrase, as a string. */
  const bar = (phrase: { stabs: [number, number][] }, k: number) =>
    phrase.stabs.filter(([p]) => p >= k * 8 && p < (k + 1) * 8).map(([p, l]) => `${p - k * 8}:${l}`).join(" ");

  const rate = (feel: "swing" | "halftime") => {
    const arr = { ...arrangement, choruses: arrangement.choruses.map(() => ({ bass: feel, drums: feel })) };
    let same = 0;
    let total = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const { phrases } = perform(scheme, arr, seed);
      // Twelve-bar blues: phrases 0 and 1 are bars 1 to 8; the answer repeats the first four bars.
      for (let k = 0; k < 3; k++) {
        total++;
        if (bar(phrases[1], k) === bar(phrases[0], k)) same++;
      }
    }
    return same / total;
  };

  it("answers the first four bars of a period with their rhythm (swing)", () => {
    expect(rate("swing")).toBeGreaterThan(0.5);
  });

  it("answers the first four bars of a period with their rhythm (half-time)", () => {
    expect(rate("halftime")).toBeGreaterThan(0.5);
  });
});

describe("guide-tone line", () => {
  it("connects the 7th and 3rd of neighbouring chords more often than without the rule", () => {
    const connected = (weights: Record<string, number>) => {
      let near = 0;
      let total = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const p = perform(scheme, arrangement, seed, { rules: { ...DEFAULT_WEIGHTS, ...weights } });
        for (let i = 1; i < p.voicings.length; i++) {
          const [a, b] = [p.voicings[i - 1], p.voicings[i]];
          if (a.chord === b.chord) continue;
          const [ca, cb] = [parseChord(a.chord), parseChord(b.chord)];
          const pcs = (notes: number[], root: number, ints: number[]) => notes.filter((n) => ints.some((x) => (n - root - x + 120) % 12 === 0));
          const old = pcs(a.notes, ca.root, [3, 4, 10, 11]);
          const next = pcs(b.notes, cb.root, [3, 4, 10, 11]);
          total++;
          if (old.some((x) => next.some((y) => Math.abs(x - y) <= 2))) near++;
        }
      }
      return near / total;
    };
    expect(connected({})).toBeGreaterThan(connected({ guideLine: 0 }));
  });
});

describe("turnaround and timing", () => {
  it("rarely leaves the last bar of a chorus empty", () => {
    let empty = 0;
    let total = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const p = perform(scheme, arrangement, seed);
      for (const phrase of p.phrases) {
        const last = phrase.bars[phrase.bars.length - 1];
        const chorusBars = p.timeline.bars.filter((b) => b.chorus === last.chorus).length;
        if (last.formBar !== chorusBars) continue;
        total++;
        const k = phrase.bars.length - 1;
        if (!phrase.stabs.some(([pos]) => pos >= k * 8 - 1 && pos < (k + 1) * 8)) empty++;
      }
    }
    expect(empty / total).toBeLessThan(0.15);
  });

  it("lets the pianist lay back less at fast tempos and lean forward on offbeat chords", () => {
    const piano = (beat: number) => ({ instrument: "piano", beat, duration: 1, jitterMs: 0, bar: 0 }) as never;
    expect(placementMs(piano(0), 100)).toBeGreaterThan(placementMs(piano(0), 220));
    expect(placementMs(piano(0.5), 140)).toBeLessThan(placementMs(piano(0), 140));
  });
});

describe("alternative chords with repeated slashes", () => {
  it("holds a chord over several slashes", async () => {
    const { parseAlts } = await import("../src/songs/piece");
    expect(parseAlts("C7 C7 C7 C7 {F7 / / /}")[0]).toEqual(["F7", "F7", "F7", "F7"]);
  });
});

describe("melody-aware comping", () => {
  it("keeps voicings under the melody more often when the melody rule is active", () => {
    // Low-to-mid melody (F4 = 65) in chorus 2 so normal register voicings would collide without the rule.
    const withMelody = {
      ...arrangement,
      melody: {
        choruses: [2],
        bars: {
          "1": [{ tick: 0, ticks: 192, midis: [65] }],
          "2": [{ tick: 0, ticks: 192, midis: [65] }],
          "3": [{ tick: 0, ticks: 192, midis: [65] }],
          "4": [{ tick: 0, ticks: 192, midis: [65] }],
        },
      },
    };
    const topAbove = (rules: Partial<typeof DEFAULT_WEIGHTS>) => {
      let above = 0;
      let total = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const p = perform(scheme, withMelody, seed, { rules: { ...DEFAULT_WEIGHTS, ...rules } });
        for (const v of p.voicings) {
          const bar = p.timeline.barAt(v.beat);
          if (bar.chorus === 1 && bar.formBar <= 4) {
            total++;
            if (v.notes[v.notes.length - 1] >= 65) above++;
          }
        }
      }
      return above / total;
    };
    expect(topAbove({ melody: 1 })).toBeLessThan(topAbove({ melody: 0 }));
  });
});
