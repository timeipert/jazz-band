// Tests of the analysis of a take with notes whose errors are known
// (docs/listening-band-plan.md, step 2).

import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import { analyseTake, noteKind } from "../src/engine/analysis";
import type { TakeNote } from "../src/engine/analysis";
import { parseChord } from "../src/engine/chords";
import { defaultArrangement, SCHEMES } from "../src/songs";
import { describeTake, historyLine } from "../src/ui/take";
import { addTake, checkTakes, MAX_PER_PIECE, MAX_TAKES, takesOf } from "../src/songs/takes";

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

describe("history of takes", () => {
  const summary = analyseTake([note(0, 65)], timeline, TEMPO, 0.5);
  const take = (piece: string, n: number) => ({ piece, date: `2026-12-18 21:${String(n).padStart(2, "0")}`, seed: n, tempo: 120, summary });

  it("keeps the newest takes per piece and in all", () => {
    let list: ReturnType<typeof take>[] = [];
    for (let i = 0; i < 20; i++) list = addTake(list, take("A", i));
    expect(takesOf(list, "A")).toHaveLength(MAX_PER_PIECE);
    expect(takesOf(list, "A")[0].seed).toBe(19);
    for (let i = 0; i < 70; i++) list = addTake(list, take(`P${i}`, i));
    expect(list.length).toBe(MAX_TAKES);
    expect(list[list.length - 1].piece).toBe("P69");
  });

  it("drops stored entries that are not takes", () => {
    const good = take("A", 1);
    expect(checkTakes([good, { piece: "A" }, null, "x", { ...good, summary: { notes: 1 } }])).toEqual([good]);
    expect(checkTakes("junk")).toEqual([]);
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
