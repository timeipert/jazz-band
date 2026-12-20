import { describe, expect, it } from "vitest";
import { buildSessionPlan, formatDueLabel, formatTimer, rateReview } from "../src/engine/sessionPlan";
import { DEMO_TRANSCRIPTIONS } from "../src/engine/transcriptions";

describe("session planner & spaced repetition", () => {
  it("advances SM-2-lite review intervals based on rating", () => {
    const now = 1_000_000;
    const again = rateReview(undefined, "again", now);
    expect(again.reps).toBe(0);
    expect(again.intervalDays).toBe(0);

    const g1 = rateReview(undefined, "good", now);
    const g2 = rateReview(g1, "good", now);
    expect(g1.intervalDays).toBe(1);
    expect(g2.intervalDays).toBe(3);

    const e1 = rateReview(undefined, "easy", now);
    expect(e1.intervalDays).toBe(3);
    expect(formatDueLabel(e1, now)).toBe("In 3d");
    expect(formatTimer(125)).toBe("2:05");
  });

  it("builds a balanced 20-minute session prioritizing due items", () => {
    const now = Date.now();
    const blocks = buildSessionPlan({
      minutes: 20,
      scales: [
        { id: "s1", title: "Bb7 Mixolydian", detail: "Bb C D...", pieceId: "p1", bar: 1 },
        { id: "s2", title: "Cm7 Dorian", detail: "C D Eb...", pieceId: "p1", bar: 9 },
      ],
      transitions: [
        { id: "t1", title: "Cm7 → F7 → Bbmaj7", detail: "3/7", pieceId: "p1", fromBar: 9, toBar: 11 },
      ],
      solos: DEMO_TRANSCRIPTIONS,
      reviews: {
        s1: { intervalDays: 7, reps: 3, nextReview: now + 7 * 86_400_000 },
      },
      now,
    });
    expect(blocks.length).toBeGreaterThanOrEqual(4);
    expect(blocks[0].id).toBe("s2"); // Due now comes before future s1
    expect(blocks[blocks.length - 1].kind).toBe("play");
  });
});
