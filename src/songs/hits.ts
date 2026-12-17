// Which hits sound in which chorus, and how a click in the lead sheet changes
// them. A hit without `choruses` plays in every chorus. Pure functions.

import type { Hit, HitStrength } from "../engine/types";

/** Strength of the hit at a position in one chorus (1-based), 0 if there is none. */
export function strengthIn(hits: Hit[], bar: number, beat: number, chorus: number): number {
  const hit = hits.find((h) => h.bar === bar && h.beat === beat && (!h.choruses || h.choruses.includes(chorus)));
  return hit ? (hit.strength ?? 2) : 0;
}

/**
 * The next step of a position: off → light accent → hit → big hit → off.
 * `chorus` 0 sets every chorus alike; otherwise only that chorus changes.
 */
export function cycleHit(hits: Hit[], bar: number, beat: number, chorus: number, total: number): Hit[] {
  const all = Array.from({ length: total }, (_, i) => strengthIn(hits, bar, beat, i + 1));
  const next = ((chorus ? all[chorus - 1] : Math.max(...all)) + 1) % 4;
  const wanted = chorus ? all.map((s, i) => (i === chorus - 1 ? next : s)) : all.map(() => next);

  const rest = hits.filter((h) => h.bar !== bar || h.beat !== beat);
  for (const strength of [1, 2, 3] as HitStrength[]) {
    const choruses = wanted.flatMap((s, i) => (s === strength ? [i + 1] : []));
    if (choruses.length === 0) continue;
    rest.push({ bar, beat, strength, ...(choruses.length < total ? { choruses } : {}) });
  }
  return rest;
}

/**
 * Keeps hits with their choruses when chorus number `index` (0-based) is
 * copied behind itself or removed.
 */
export function spliceHits(hits: Hit[], index: number, action: "copy" | "remove"): Hit[] {
  const at = index + 1;
  return hits.flatMap((hit) => {
    if (!hit.choruses) return [hit];
    const choruses =
      action === "copy"
        ? hit.choruses.flatMap((c) => (c < at ? [c] : c === at ? [c, c + 1] : [c + 1]))
        : hit.choruses.filter((c) => c !== at).map((c) => (c > at ? c - 1 : c));
    return choruses.length > 0 ? [{ ...hit, choruses }] : [];
  });
}
