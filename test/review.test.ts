import { describe, expect, it } from "vitest";
import type { JudgedNote } from "../src/engine/analysis";
import { describeProblems, spotsOf } from "../src/ui/review";

const bars = [
  { index: 0, start: 0, beats: 4, chorus: 0, formBar: 1, groups: [4], slots: [{ beat: 0, symbol: "F7" }] },
  { index: 1, start: 4, beats: 4, chorus: 0, formBar: 2, groups: [4], slots: [{ beat: 0, symbol: "Bb7" }] },
];
const note = (from: number, extra: Partial<JudgedNote>): JudgedNote => ({ from, to: from + 0.4, midi: 65, velocity: 80, problem: false, ...extra });

describe("the list of spots", () => {
  it("lists a bar once, with all reasons, and leaves out uncertain notes", () => {
    const notes = [
      note(0.5, { problem: true, timing: "late", ms: 70, chord: "F7" }),
      note(1, { problem: true, kind: "avoid", chord: "F7", midi: 70 }),
      note(5, { problem: false, uncertain: true, sure: 0.2, kind: "outside", chord: "Bb7" }),
    ];
    const spots = spotsOf(notes, bars);
    expect(spots).toHaveLength(1);
    expect(spots[0].bar).toBe(1);
    expect(spots[0].reasons).toHaveLength(2);
  });

  it("counts blurred notes separately in the legend", () => {
    const text = describeProblems([note(0, { problem: true, timing: "late", ms: 80 }), note(1, { uncertain: true, sure: 0.2 })]);
    expect(text).toContain("1 late");
    expect(text).toContain("1 blurred note was not clear");
  });
});
