// How a curve value (0–1) turns into how often something happens.
//
// The curves are read on a logarithmic scale: each equal step up the lane
// multiplies the rate by the same factor, as loudness and tempo are heard.
// Rare colours (approach chords, triplet drops) therefore stay rare over most
// of the lane and only become frequent near the top; below a threshold they
// do not happen at all.

/** Rate between `lo` (value 0) and `hi` (value 1), equal ratios per equal step. */
export function logScale(value: number, lo: number, hi: number): number {
  const v = Math.min(1, Math.max(0, value));
  return lo * (hi / lo) ** v;
}

/** Like logScale, but zero below `from`; the scale starts at `from`. */
export function gated(value: number, from: number, lo: number, hi: number): number {
  if (value < from) return 0;
  return logScale((value - from) / (1 - from), lo, hi);
}

/** All mappings in one place, so they can be tuned by ear. */
export const RESPONSE = {
  /** Chord strokes per two-bar figure in swing: 0.8 (one chord in two bars) to 7. */
  strokesSwing: (density: number) => logScale(density, 0.8, 7),
  /** In a two-feel: 0.8 to 5. */
  strokesTwoFeel: (density: number) => logScale(density, 0.8, 5),
  /** In a bossa nova: 2 to 6.5. */
  strokesBossa: (density: number) => logScale(density, 2, 6.5),
  /** In a jazz samba: 2.5 to 8.5. */
  strokesSamba: (density: number) => logScale(density, 2.5, 8.5),
  /** In a ballad: 0.7 to 3.5. */
  strokesBallad: (density: number) => logScale(density, 0.7, 3.5),
  /** In Afro-Cuban montuno comping: 2.5 to 8. */
  strokesAfro: (density: number) => logScale(density, 2.5, 8),
  /** In jazz-funk: 2 to 7.5. */
  strokesFunk: (density: number) => logScale(density, 2, 7.5),
  /** Chance per opportunity of a chromatic approach chord; at most one per phrase. */
  approach: (color: number) => gated(color, 0.4, 0.1, 0.9),
  /** Chance per opportunity of a scale-step passing chord; at most one per phrase. */
  passing: (color: number) => gated(color, 0.45, 0.08, 0.6),
  /** Chance that the drummer doubles one of the pianist's offbeats. */
  kickDouble: (kicks: number) => gated(kicks, 0.05, 0.05, 0.9),
  /** Chance of a drum answer in a gap of the figure. */
  kickAnswer: (kicks: number) => gated(kicks, 0.05, 0.03, 0.75),
  /** Chance that a phrase-end fill goes to the bass (triplet drop). */
  bassFill: (ornaments: number) => gated(ornaments, 0.05, 0.2, 0.88),
  /** Chance of a skip note within a walking bar. */
  bassSkip: (ornaments: number) => gated(ornaments, 0.22, 0.003, 0.065),
  /** Chance of a snare ghost note on a planned spot. */
  ghost: (density: number) => logScale(density, 0.15, 1),
};
