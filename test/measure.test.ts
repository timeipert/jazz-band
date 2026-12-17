// Measures the comping rhythm over several pieces and seeds
// (docs/comping-rhythm-plan.md, step 1). With MEASURE=1 the numbers are printed:
//   MEASURE=1 npx vitest run test/measure.test.ts

import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import { measureComping } from "../src/engine/measure";
import type { CompingMeasure } from "../src/engine/measure";
import { defaultArrangement, SCHEMES } from "../src/songs";

const PIECES = ["f-blues", "bb-blues", "minor-blues", "rhythm-changes", "two-five-one"];
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

/** The mean of every number over all pieces and seeds; swing only (all choruses in swing). */
function measureAll(): CompingMeasure {
  const runs = PIECES.flatMap((id) => {
    const scheme = SCHEMES.find((s) => s.id === id)!;
    const arrangement = { ...defaultArrangement(scheme), choruses: scheme.feels.map(() => ({ bass: "swing" as const, drums: "swing" as const })) };
    return SEEDS.map((seed) => measureComping(perform(scheme, arrangement, seed).phrases));
  });
  const mean = (f: (m: CompingMeasure) => number) => runs.reduce((s, m) => s + f(m), 0) / runs.length;
  return {
    bars: runs.reduce((s, m) => s + m.bars, 0),
    strokesPerBar: mean((m) => m.strokesPerBar),
    onOne: mean((m) => m.onOne),
    onThree: mean((m) => m.onThree),
    offbeat: mean((m) => m.offbeat),
    phraseStartsSet: mean((m) => m.phraseStartsSet),
    changesUnstruck: mean((m) => m.changesUnstruck),
    longestSameRun: Math.max(...runs.map((m) => m.longestSameRun)),
    byPlace: Array.from({ length: 8 }, (_, i) => mean((m) => m.byPlace[i])),
  };
}

describe("comping measurement", () => {
  const m = measureAll();
  if ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.MEASURE) {
    const pct = (x: number) => `${Math.round(x * 100)} %`;
    console.log(
      [
        `bars ${m.bars}, strokes per bar ${m.strokesPerBar.toFixed(2)}`,
        `on beat 1 ${pct(m.onOne)}, on beat 3 ${pct(m.onThree)}, offbeat ${pct(m.offbeat)}`,
        `phrase starts set on 1 or anticipated ${pct(m.phraseStartsSet)}`,
        `chord changes unstruck ${pct(m.changesUnstruck)}`,
        `longest run of the same bar rhythm ${m.longestSameRun}`,
        `strokes per bar, bars 1-8 of the period: ${m.byPlace.map((x) => x.toFixed(2)).join(" ")}`,
      ].join("\n"),
    );
  }

  it("counts something", () => expect(m.bars).toBeGreaterThan(100));

  // Targets of docs/comping-rhythm-plan.md, step 2 (baseline before the cell model, commit 7d9817d:
  // phrase starts set 50 %, changes unstruck 25 %, longest same run 6).
  it("sets most new chords at phrase starts on the 1 or anticipated", () => {
    expect(m.phraseStartsSet).toBeGreaterThan(0.6);
    expect(m.phraseStartsSet).toBeLessThan(0.95);
  });
  it("leaves few chord changes unstruck", () => expect(m.changesUnstruck).toBeLessThan(0.12));
  it("does not repeat a bar rhythm more than four times", () => expect(m.longestSameRun).toBeLessThanOrEqual(4));
});
