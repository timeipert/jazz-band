// Tests of the analysis of a take with notes whose errors are known
// (docs/listening-band-plan.md, step 2).

import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import { analyseTake, noteKind } from "../src/engine/analysis";
import type { TakeNote } from "../src/engine/analysis";
import { parseChord } from "../src/engine/chords";
import { defaultArrangement, SCHEMES } from "../src/songs";
import { barVerdicts, estimateOffset, judgeNotes, moreFeedback, snapshotTimeline } from "../src/engine/analysis";
import { snapshotBars } from "../src/songs/takes";
import { describeTake, historyLine } from "../src/ui/take";

const scheme = SCHEMES.find((s) => s.id === "f-blues")!;
const { timeline } = perform(scheme, defaultArrangement(scheme), 1);
const TEMPO = 120;
const note = (from: number, midi: number | undefined, length = 0.5): TakeNote => ({ from, to: from + length, midi, velocity: 80 });
/** Milliseconds to beats at the tempo of the tests. */
const late = (ms: number) => (ms * TEMPO) / 60000;

describe("notes against the chord", () => {
  const f7 = parseChord("F7");
  it("sorts the notes of F7", () => {
    expect(noteKind(f7, 65)).toBe("chord"); // F
    expect(noteKind(f7, 69)).toBe("chord"); // A, the third
    expect(noteKind(f7, 63)).toBe("chord"); // E♭, the seventh
    expect(noteKind(f7, 67)).toBe("tension"); // G, the ninth
    expect(noteKind(f7, 70)).toBe("avoid"); // B♭, the fourth
    expect(noteKind(f7, 66)).toBe("tension"); // G♭, the flat ninth
    expect(noteKind(f7, 68)).toBe("tension"); // A♭ (sharp nine)
    expect(noteKind(f7, 71)).toBe("tension"); // B, the sharp eleventh
    expect(noteKind(f7, 64)).toBe("outside"); // E, the major seventh
  });
  it("hears the fourth over a minor seventh chord as a tension, not an avoid note", () => {
    expect(noteKind(parseChord("Dm7"), 67)).toBe("tension");
  });
});

describe("timing against the grid", () => {
  // Bars 1 to 4 of the blues: F7, B♭7, F7, Cm7 F7; one note on every beat.
  const beats = Array.from({ length: 16 }, (_, i) => i);

  it("measures a player who is 30 ms late", () => {
    const s = analyseTake(beats.map((b) => note(b + late(30), 65)), timeline, TEMPO, 0.5);
    expect(s.meanMs).toBeCloseTo(30, 0);
    expect(s.sdMs!).toBeLessThan(1);
    expect(s.offGrid).toBe(0);
  });

  it("measures a player who rushes after a rest, by beat", () => {
    const played = beats.filter((b) => b % 4 !== 3).map((b) => note(b + late(b % 4 === 0 ? -40 : 10), 65));
    const s = analyseTake(played, timeline, TEMPO, 0.5);
    const one = s.positions.find((p) => p.label === "1")!;
    const two = s.positions.find((p) => p.label === "2")!;
    expect(one.meanMs).toBeCloseTo(-40, 0);
    expect(two.meanMs).toBeCloseTo(10, 0);
    expect(s.positions.find((p) => p.label === "4")).toBeUndefined();
  });

  it("finds the swing the player plays", () => {
    const eighths = (ratio: number) => beats.flatMap((b) => [note(b, 65, 0.3), note(b + ratio, 67, 0.3)]);
    expect(analyseTake(eighths(0.667), timeline, TEMPO, 0.667).swing).toBeCloseTo(0.667, 2);
    expect(analyseTake(eighths(0.5), timeline, TEMPO, 0.667).swing).toBeCloseTo(0.5, 2);
  });

  it("does not count a note far from any beat as timed", () => {
    const s = analyseTake([note(0.5 + 0.18, 65)], timeline, TEMPO, 0.5);
    // Nearest grid point is the offbeat at 0.5; 0.18 beats away is still a timing error.
    expect(s.offGrid).toBe(0);
    expect(analyseTake([note(0.3, 65)], timeline, TEMPO, 0.8).offGrid).toBe(1);
  });
});

describe("harmony of a take", () => {
  it("counts chord tones on strong beats and finds the avoid note", () => {
    // Bar 1 (F7): F on beat 1, A on beat 3, B♭ (avoid) on the and of 4. Bar 2 (B♭7): B♭ on beat 1, G (outside? 13th) on beat 3.
    const played = [note(0, 65), note(2, 69), note(3.5, 70, 0.4), note(4, 70), note(6, 74)];
    const s = analyseTake(played, timeline, TEMPO, 0.5);
    expect(s.pitched).toBe(5);
    expect(s.avoid).toBeCloseTo(1 / 5, 6);
    // Strong beats: F, A, B♭, D (the third of B♭7 is D): all four are chord tones.
    expect(s.strong).toBeCloseTo(1, 6);
    expect(s.bars[0].chord).toBe(2);
    expect(s.bars[0].avoid).toBe(1);
    expect(s.low).toBe(65);
    expect(s.high).toBe(74);
  });

  it("assigns notes to the bar of the form and adds the choruses", () => {
    const length = timeline.bars.filter((b) => b.chorus === 0 && !b.isEnding).reduce((s, b) => s + b.beats, 0);
    const s = analyseTake([note(0, 65), note(length, 65)], timeline, TEMPO, 0.5);
    expect(s.bars).toHaveLength(1);
    expect(s.bars[0]).toMatchObject({ formBar: 1, notes: 2, chord: 2 });
  });
});

describe("rests and phrases", () => {
  it("finds phrases and the share of rest", () => {
    // Two phrases of four beats of notes, three beats of rest between them.
    const first = [0, 1, 2, 3].map((b) => note(b, 65, 1));
    const second = [7, 8, 9, 10].map((b) => note(b, 69, 1));
    const s = analyseTake([...first, ...second], timeline, TEMPO, 0.5);
    expect(s.phrases).toBe(2);
    expect(s.meanPhrase).toBeCloseTo(4, 6);
    expect(s.restShare).toBeCloseTo(3 / 11, 6);
  });

  it("returns empty numbers for an empty take", () => {
    const s = analyseTake([], timeline, TEMPO, 0.5);
    expect(s).toMatchObject({ notes: 0, phrases: 0, restShare: 0 });
    expect(s.meanMs).toBeUndefined();
  });
});

describe("words for a take", () => {
  it("says late, ahead and the swing in plain words", () => {
    const beats = Array.from({ length: 16 }, (_, i) => i);
    const s = analyseTake(beats.map((b) => note(b + late(b % 4 === 1 ? 40 : 30), 65)), timeline, TEMPO, 0.5);
    const lines = describeTake(s, 0.67);
    expect(lines[0]).toMatch(/^16 notes, 1 phrase, \d+ % rests\.$/);
    expect(lines.join(" ")).toContain("ms behind the beat on average");
    expect(lines.join(" ")).toMatch(/most behind on 2 \(\+40 ms\)/);
    expect(historyLine("2026-12-18 21:05", s)).toMatch(/^2026-12-18 21:05 · 16 notes · timing \+3\d ms/);
  });
});

describe("verdict per note", () => {
  it("marks late and early notes, avoid notes and notes outside the scale", () => {
    const judged = judgeNotes(
      [note(0, 65), note(1 + late(80), 65), note(2 - late(80), 69), note(3, 64)],
      timeline,
      TEMPO,
      0.5,
    );
    expect(judged.map((n) => n.timing)).toEqual([undefined, "late", "early", undefined]);
    expect(judged[1].ms).toBeCloseTo(80, 0);
    expect(judged[3].kind).toBe("outside");
    expect(judged[3].problem).toBe(true);
    expect(judged[0].problem).toBe(false);
  });

  it("leaves unpitched hits without a kind and does not call them problems", () => {
    const judged = judgeNotes([{ from: 1, to: 1.2, velocity: 80 }], timeline, TEMPO, 0.5);
    expect(judged[0].kind).toBeUndefined();
    expect(judged[0].problem).toBe(false);
  });
});

describe("verdict per bar", () => {
  it("rates the rhythm and the tones of each bar", () => {
    const notes = judgeNotes(
      [note(0, 65), note(1 + late(90), 65), note(2, 69), note(3, 72), note(4, 65), note(5, 67), note(6, 69), note(7, 70)],
      timeline,
      TEMPO,
      0.5,
    );
    const verdicts = barVerdicts(notes, timeline.bars);
    expect(verdicts.map((v) => v.index)).toEqual([0, 1]);
    expect(verdicts[0].rhythm).toBeCloseTo(0.5, 5);
    expect(verdicts[1].rhythm).toBe(0);
    expect(verdicts[0].harmony).toBe(0);
  });

  it("marks a bar with notes outside the scale", () => {
    const notes = judgeNotes([note(0, 64), note(1, 64), note(2, 65), note(3, 65)], timeline, TEMPO, 0.5);
    expect(barVerdicts(notes, timeline.bars)[0].harmony).toBeCloseTo(1, 5);
  });
});

describe("a timeline rebuilt from the stored bars", () => {
  it("judges and summarises like the real timeline", () => {
    const notes = Array.from({ length: 40 }, (_, i) => note(i * 0.75 + (i % 3) * 0.1, 60 + ((i * 5) % 12)));
    const stored = snapshotTimeline(snapshotBars(timeline));
    expect(judgeNotes(notes, stored, TEMPO, 0.6)).toEqual(judgeNotes(notes, timeline, TEMPO, 0.6));
    expect(analyseTake(notes, stored, TEMPO, 0.6)).toEqual(analyseTake(notes, timeline, TEMPO, 0.6));
  });
});

describe("uncertain notes", () => {
  it("are not held against the player", () => {
    // A note 90 ms late and one outside the scale, both with a low sure value.
    const doubtful: TakeNote[] = [
      { from: 0 + late(90), to: 0.5, midi: 65, velocity: 80, sure: 0.3 },
      { from: 1, to: 1.5, midi: 64, velocity: 80, sure: 0.2 },
    ];
    const judged = judgeNotes(doubtful, timeline, TEMPO, 0.5);
    expect(judged.every((n) => !n.problem && n.uncertain)).toBe(true);
    expect(barVerdicts(judged, snapshotBars(timeline))).toEqual([]);
    expect(analyseTake(doubtful, timeline, TEMPO, 0.5).notes).toBe(0);
  });

  it("do not make a note late that has no sharp attack within the room it needs", () => {
    const soft = judgeNotes([{ from: late(57), to: 0.5, midi: 65, velocity: 80, sure: 0.9, timeSd: 22 }], timeline, TEMPO, 0.5);
    expect(soft[0].timing).toBeUndefined();
    const sharp = judgeNotes([{ from: late(57), to: 0.5, midi: 65, velocity: 80, sure: 0.9, timeSd: 8 }], timeline, TEMPO, 0.5);
    expect(sharp[0].timing).toBe("late");
  });
});

describe("estimateOffset", () => {
  const eighths = Array.from({ length: 64 }, (_, i) => i * 0.5 + (i % 2 ? 0 : 0));
  it("finds how late a whole take sat", () => {
    for (const delay of [0, 90, -60, 110]) {
      const notes = eighths.map((b, i) => note(b + late(delay) + late((i % 5) - 2), 65 + (i % 4)));
      const found = estimateOffset(notes, timeline, TEMPO, 0.5);
      expect(found).toBeDefined();
      expect(Math.abs(found!.ms - delay)).toBeLessThanOrEqual(12);
    }
  });
  it("returns nothing for a few notes", () => {
    expect(estimateOffset(eighths.slice(0, 5).map((b) => note(b, 65)), timeline, TEMPO, 0.5)).toBeUndefined();
  });
});

describe("moreFeedback", () => {
  it("reports where the time sat, landings, space and phrases", () => {
    const notes = Array.from({ length: 48 }, (_, i) => note(i * 0.75 + Math.floor(i / 6) * 2, 65 + (i % 5), 0.4));
    const lines = moreFeedback(judgeNotes(notes, timeline, TEMPO, 0.5), snapshotBars(timeline), TEMPO);
    expect(lines.some((l) => l.includes("chord changes"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Phrases"))).toBe(true);
  });
});
