// Test material of the listening prototype: a jazz blues in F and its arrangement.
// A blues form is a common chord pattern, not a protected composition.

import type { Arrangement, Song } from "../engine/types";

export const F_BLUES: Song = {
  title: "Blues in F",
  form: [
    ["F7"], ["Bb7"], ["F7"], ["Cm7", "F7"],
    ["Bb7"], ["Bdim7"], ["F7"], ["Am7b5", "D7"],
    ["Gm7"], ["C7"], ["F7", "D7"], ["Gm7", "C7"],
  ],
  ending: "F6",
};

/**
 * Chorus 1 in half-time feel (bass and drums), choruses 2 and 3 in swing.
 * One hit on the "and" of beat 4 in bar 12 leads into each new chorus and into the ending.
 */
export const F_BLUES_ARRANGEMENT: Arrangement = {
  countInBars: 1,
  choruses: [
    { bass: "halftime", drums: "halftime", expression: { activity: 0.25, intensity: 0.3, kicks: 0.15, ornaments: 0.35, sustain: 0.75 } },
    { bass: "swing", drums: "swing", expression: { activity: 0.5, intensity: 0.55, kicks: 0.45, ornaments: 0.35, sustain: 0.5 } },
    { bass: "swing", drums: "swing", expression: { activity: 0.7, intensity: 0.75, kicks: 0.7, ornaments: 0.45, sustain: 0.45 } },
  ],
  hits: [{ bar: 12, beat: 3.5 }],
  autoArc: true,
};
