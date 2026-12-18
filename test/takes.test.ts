// Tests of the rules for saved takes.

import { describe, expect, it } from "vitest";
import { checkMeta, KEEP_SOUND, MAX_PER_PIECE, MAX_TAKES, planPruning, takesOf } from "../src/songs/takes";

const entry = (id: number, piece = "A", hasSound = true) => ({ id, piece, hasSound });

describe("pruning of takes", () => {
  it("keeps the newest takes of a piece, and the sound of the newest few", () => {
    const list = Array.from({ length: 20 }, (_, i) => entry(i + 1));
    const { dropTakes, dropSounds } = planPruning(list);
    expect(dropTakes.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    expect(list.length - dropTakes.length).toBe(MAX_PER_PIECE);
    // Of the 15 that stay, only the newest KEEP_SOUND keep their sound.
    expect(dropSounds).toHaveLength(MAX_PER_PIECE - KEEP_SOUND);
    expect(Math.max(...dropSounds)).toBe(12);
  });

  it("caps the total and does not touch a small collection", () => {
    const many = Array.from({ length: 80 }, (_, i) => entry(i + 1, `P${i}`, false));
    expect(planPruning(many).dropTakes).toHaveLength(80 - MAX_TAKES);
    expect(planPruning([entry(1), entry(2, "B")])).toEqual({ dropTakes: [], dropSounds: [] });
  });

  it("lists the takes of a piece newest first", () => {
    expect(takesOf([entry(1), entry(3), entry(2, "B")], "A").map((t) => t.id)).toEqual([3, 1]);
  });
});

describe("reading stored takes", () => {
  const good = {
    id: 1, piece: "A", date: "2026-12-18 21:05", seed: 1, tempo: 120, swing: 0.6, songStart: 4, length: 48, hasSound: false,
    summary: { notes: 1, restShare: 0, bars: [], positions: [] }, notes: [], bars: [],
  };
  it("accepts a take and drops junk", () => {
    expect(checkMeta(good)).toEqual(good);
    expect(checkMeta({ ...good, notes: "x" })).toBeUndefined();
    expect(checkMeta(null)).toBeUndefined();
    expect(checkMeta({ piece: "A" })).toBeUndefined();
  });
});
