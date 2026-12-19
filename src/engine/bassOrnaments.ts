// How a bass riff grows, as a tree of levels (after the idea of a Schenkerian reduction: a few
// structural notes carry the line, and each further level elaborates the one above it).
//
//   level 0  skeleton   the anchors of the riff: downbeats, accents and the long root. Always kept.
//   level 1  riff       the other notes of the pattern, as written.
//   level 2  variation  a note changes: an octave higher, shorter, dropped, or a ghost note before it.
//   level 3  ornament   a note is added to a parent note: a neighbour, an approach, a passing note,
//                       a repeat. At the end of a phrase also the turnaround fill.
//
// `deriveRun` plays one run through a pattern down to the chosen level and records every step it took
// as an `OrnamentNode`, so the same derivation that makes the notes can be drawn as a tree
// (`buildVariationTree`). Nothing here knows about chords: a note is a degree and, for ornaments, a
// shift in semitones from the pitch that degree has over the chord.

import type { BassDegree, CycleNote } from "./bassPatterns";
import type { Rng } from "./rng";

export type OrnamentKind = "octave" | "short" | "gap" | "ghost" | "neighbour" | "approach" | "passing" | "repeat" | "fill";

export const ORNAMENT_KINDS: OrnamentKind[] = ["octave", "short", "gap", "ghost", "neighbour", "approach", "passing", "repeat", "fill"];

export interface OrnamentInfo {
  level: 2 | 3;
  label: string;
  /** One sentence for a tooltip: what the ornament does. */
  text: string;
}

export const ORNAMENT_INFO: Record<OrnamentKind, OrnamentInfo> = {
  octave: { level: 2, label: "Octave up", text: "A note of the riff jumps an octave higher." },
  short: { level: 2, label: "Shorter", text: "A note is cut to about half its length." },
  gap: { level: 2, label: "Gap", text: "A short note is left out; the riff breathes." },
  ghost: { level: 2, label: "Ghost note", text: "A muted, pitchless note on the free step before a note." },
  neighbour: { level: 3, label: "Neighbour", text: "The last step of a long note moves a step above or below it and falls back." },
  approach: { level: 3, label: "Approach", text: "A note one semitone below or above leads into a note from the step before." },
  passing: { level: 3, label: "Passing note", text: "A note a whole tone toward the next note fills the space between two notes." },
  repeat: { level: 3, label: "Repeat", text: "A note is struck again on the free step after it." },
  fill: { level: 3, label: "Turnaround fill", text: "On the last beat of a phrase the bass leads into the next chord with a short run." },
};

/** 0 plays the skeleton only; 3 plays everything down to the ornaments. */
export type OrnamentDetail = 0 | 1 | 2 | 3;

export const DETAIL_LABELS: Record<OrnamentDetail, { label: string; text: string }> = {
  0: { label: "Skeleton", text: "Only the anchors of the riff: downbeats, accents and the long root." },
  1: { label: "Riff", text: "The riff exactly as written, no variation." },
  2: { label: "Varied", text: "The riff with octaves, shorter notes, gaps and ghost notes." },
  3: { label: "Ornamented", text: "Everything, including neighbour, approach and passing notes, repeats and fills." },
};

export interface OrnamentSettings {
  /** The deepest level that is played. */
  detail: OrnamentDetail;
  /** How often the second run (and every other one after it) is the plain riff again, 0 to 1. */
  plainAnswer: number;
  /** How often each ornament happens compared with the style's usual amount: 0 never, 1 usual, 2 twice as often. */
  amounts: Record<OrnamentKind, number>;
}

export const defaultOrnamentSettings = (): OrnamentSettings => ({
  detail: 3,
  plainAnswer: 0.4,
  amounts: Object.fromEntries(ORNAMENT_KINDS.map((k) => [k, 1])) as Record<OrnamentKind, number>,
});

export function readOrnamentSettings(raw: unknown): OrnamentSettings {
  const settings = defaultOrnamentSettings();
  if (!raw || typeof raw !== "object") return settings;
  const stored = raw as Partial<OrnamentSettings>;
  if (stored.detail === 0 || stored.detail === 1 || stored.detail === 2 || stored.detail === 3) settings.detail = stored.detail;
  if (typeof stored.plainAnswer === "number" && stored.plainAnswer >= 0 && stored.plainAnswer <= 1) settings.plainAnswer = stored.plainAnswer;
  for (const kind of ORNAMENT_KINDS) {
    const value = stored.amounts?.[kind];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 2) settings.amounts[kind] = value;
  }
  return settings;
}

/** The notes a riff has on the grid, in semitones above the root (the thirds and sevenths are guessed: this is only for the direction of a passing note). */
const APPROX_SEMITONES: Record<BassDegree, number> = {
  "1": 0, b2: 1, "2": 2, b3: 3, "3": 4, M3: 4, "4": 5, "#4": 6, "5": 7, b6: 8, "6": 9, b7: 10, "7": 11, "8": 12, x: 0,
};

/** The chance that the bass fills the last beat of a phrase. */
export const fillChance = (varyAmount: number, settings: OrnamentSettings): number =>
  settings.detail < 3 ? 0 : Math.min(1, (0.35 + varyAmount * 0.45) * settings.amounts.fill);

/** What a run is for: the riff stated, answered plainly, varied, or the run that leads into the end of the phrase. */
export type RunRole = "statement" | "answer" | "variation" | "cadence";

/** One step of the derivation: an ornament and the note of the riff it belongs to. */
export interface OrnamentNode {
  kind: OrnamentKind;
  level: 2 | 3;
  /** Position (cycle step) and degree of the parent note in the riff as written. */
  parentPos: number;
  parentDegree: BassDegree;
  /** Where the added note stands; absent where the ornament only changes the parent. */
  at?: number;
  /** What happened, in a few words. */
  text: string;
}

export interface DerivedRun {
  role: RunRole;
  notes: CycleNote[];
  ornaments: OrnamentNode[];
  /** Notes of the riff left out because the detail is "skeleton". */
  omitted: CycleNote[];
}

export interface RunShape {
  /** The notes of the pattern on the cycle (`cycleNotes`). */
  notes: CycleNote[];
  /** Steps per bar and in the cycle. */
  perBar: number;
  length: number;
}

/** True for the notes that carry the riff: downbeats, accents and a long root. */
export const isAnchor = (n: CycleNote, perBar: number): boolean =>
  n.pos % perBar === 0 || !!n.accent || (n.degree === "1" && n.len >= perBar / 2);

/** "bar 2, beat 3&": the place of a cycle step, counted in sixteenths ("1 e & a") or eighths ("1 &"). */
export function describeStep(pos: number, perBar: number): string {
  const bar = Math.floor(pos / perBar) + 1;
  const local = pos % perBar;
  const perBeat = perBar / 4;
  const sub = local % perBeat;
  const names = perBar === 16 ? ["", "e", "&", "a"] : ["", "&"];
  return `bar ${bar}, beat ${Math.floor(local / perBeat) + 1}${names[sub] ?? ""}`;
}

const ADDING: OrnamentKind[] = ["neighbour", "approach", "passing", "repeat"];

/**
 * One run through the riff, taken down to `settings.detail`.
 * @param amount 0 (the plain riff) to 1 (as much as the style asks for), set by the arrangement
 * @param runCount how many runs the phrase holds, where known: the last one is the cadence
 */
export function deriveRun(
  shape: RunShape,
  runIndex: number,
  runCount: number | undefined,
  amount: number,
  rng: Rng,
  settings: OrnamentSettings,
): DerivedRun {
  const { perBar, length } = shape;
  const detail = settings.detail;
  const mult = settings.amounts;
  const anchor = (n: CycleNote) => isAnchor(n, perBar);

  const omitted = detail === 0 ? shape.notes.filter((n) => !anchor(n)) : [];
  const base = detail === 0 ? shape.notes.filter(anchor) : shape.notes;
  const last = runCount !== undefined && runCount > 1 && runIndex === runCount - 1;

  const plain = (role: RunRole): DerivedRun => ({ role, notes: base.map((n) => ({ ...n })), ornaments: [], omitted });
  if (runIndex === 0 || amount <= 0 || detail < 2 || base.length < 3) return plain(runIndex === 0 ? "statement" : "answer");
  // The answer to a varied run is the plain riff again; the run before the end of the phrase is never plain.
  if (!last && runIndex % 2 === 0 && rng.chance(settings.plainAnswer)) return plain("answer");

  const a = Math.min(1, amount * (last ? 1.25 : 1));
  const taken = new Set<number>();
  for (const n of shape.notes) for (let k = 0; k < n.len; k++) taken.add((n.pos + k) % length);
  const wrap = (pos: number) => ((pos % length) + length) % length;
  const free = (pos: number) => !taken.has(wrap(pos));
  const claim = (pos: number) => taken.add(wrap(pos));

  const ornaments: OrnamentNode[] = [];
  const out: CycleNote[] = [];
  const spread = Math.min(2, Math.max(0.5, ...ORNAMENT_KINDS.filter((k) => k !== "fill" && ORNAMENT_INFO[k].level <= detail).map((k) => mult[k])));
  let budget = Math.max(1, Math.round(base.length * 0.34 * Math.min(1, a + 0.25) * spread));

  const sorted = [...base].sort((x, y) => x.pos - y.pos);
  sorted.forEach((n, index) => {
    const isFixed = anchor(n);
    const note = { ...n };
    // Head-anchor, tail-vary: keep the opening hook recognizable and concentrate variations in the back half.
    const posRatio = n.pos / Math.max(1, length);
    const placeWeight = posRatio < 0.25 ? 0.45 : posRatio >= 0.5 ? 1.4 : 0.9;
    const gate = (isFixed ? Math.min(0.32, a * 0.28) : Math.min(0.82, a * 0.65)) * placeWeight;
    if (budget > 0 && n.degree !== "x" && rng.chance(gate)) {
      const next = sorted[index + 1];
      const options: { kind: OrnamentKind; weight: number }[] = [];
      const offer = (kind: OrnamentKind, weight: number, possible: boolean) => {
        if (possible && mult[kind] > 0 && ORNAMENT_INFO[kind].level <= detail) options.push({ kind, weight: weight * mult[kind] });
      };
      offer("octave", 1.35, !isFixed && (n.octave ?? 0) < 1 && n.degree !== "8");
      offer("short", 1.6, !isFixed && n.len > 1);
      offer("gap", 0.9, !isFixed && n.len <= Math.max(1, perBar / 8) && !n.pickup);
      offer("neighbour", 0.8, !isFixed && n.len >= 3);
      offer("approach", 1.4, free(n.pos - 1));
      offer("passing", 0.9, !!next && next.degree !== "x" && free(n.pos + n.len) && next.pos > n.pos + n.len && interval(n, next) >= 3);
      offer("repeat", 0.85, n.len <= 2 && free(n.pos + n.len));
      const kind = options.length ? rng.weighted(options, (o) => o.weight).kind : undefined;
      const parent = { parentPos: n.pos, parentDegree: n.degree };
      if (kind === "octave") {
        note.octave = ((n.octave ?? 0) + 1) as -1 | 0 | 1;
        ornaments.push({ kind, level: 2, ...parent, text: "an octave higher" });
        budget--;
      } else if (kind === "short") {
        note.len = Math.max(1, Math.ceil(n.len / 2));
        ornaments.push({ kind, level: 2, ...parent, text: `${n.len} steps cut to ${note.len}` });
        budget--;
      } else if (kind === "gap") {
        ornaments.push({ kind, level: 2, ...parent, text: "left out" });
        budget--;
        return;
      } else if (kind === "neighbour") {
        const upper = rng.chance(0.6);
        const at = n.pos + n.len - 1;
        note.len = n.len - 1;
        out.push(added(n, "neighbour", at, 1, upper ? 2 : -1));
        ornaments.push({ kind, level: 3, ...parent, at: wrap(at), text: `${upper ? "a tone above" : "a semitone below"}, on the last step` });
        budget--;
      } else if (kind === "approach") {
        const above = rng.chance(0.3);
        out.push(added(n, "approach", n.pos - 1, 1, above ? 1 : -1));
        claim(n.pos - 1);
        ornaments.push({ kind, level: 3, ...parent, at: wrap(n.pos - 1), text: `a semitone ${above ? "above" : "below"}, one step ahead` });
        budget--;
      } else if (kind === "passing" && next) {
        const up = APPROX_SEMITONES[next.degree] + 12 * (next.octave ?? 0) > APPROX_SEMITONES[n.degree] + 12 * (n.octave ?? 0);
        out.push(added(n, "passing", n.pos + n.len, 1, up ? 2 : -2));
        claim(n.pos + n.len);
        ornaments.push({ kind, level: 3, ...parent, at: wrap(n.pos + n.len), text: `a tone ${up ? "up" : "down"} toward the next note` });
        budget--;
      } else if (kind === "repeat") {
        out.push(added(n, "repeat", n.pos + n.len, 1, 0));
        claim(n.pos + n.len);
        ornaments.push({ kind, level: 3, ...parent, at: wrap(n.pos + n.len), text: "struck again" });
        budget--;
      }
    }
    out.push(note);
  });

  // A ghost note on the free step before a note that is not on a downbeat.
  if (detail >= 2 && mult.ghost > 0) {
    let ghosts = Math.max(1, Math.round((a > 0.55 ? 2 : 1) * mult.ghost));
    for (const n of sorted) {
      if (ghosts === 0) break;
      const before = wrap(n.pos - 1);
      if (n.degree === "x" || n.pos % perBar === 0 || n.pos === 0 || !free(before) || !rng.chance(Math.min(0.9, a * 0.4 * mult.ghost))) continue;
      out.push({ step: before, pos: before, len: 1, degree: "x", pickup: false, origin: "ghost" });
      claim(before);
      ornaments.push({ kind: "ghost", level: 2, parentPos: n.pos, parentDegree: n.degree, at: before, text: "a muted note on the step before" });
      ghosts--;
    }
  }
  return { role: last ? "cadence" : "variation", notes: out.sort((x, y) => x.pos - y.pos), ornaments, omitted };
}

function interval(from: CycleNote, to: CycleNote): number {
  return Math.abs(APPROX_SEMITONES[to.degree] + 12 * (to.octave ?? 0) - APPROX_SEMITONES[from.degree] - 12 * (from.octave ?? 0));
}

/** A note added next to `parent`: the same degree and octave, moved by `shift` semitones. */
function added(parent: CycleNote, origin: OrnamentKind, pos: number, len: number, shift: number): CycleNote {
  const at = Math.max(0, pos);
  return {
    step: at,
    pos: at,
    len,
    degree: parent.degree,
    ...(parent.octave ? { octave: parent.octave } : {}),
    ...(shift ? { shift } : {}),
    pickup: false,
    origin,
  };
}

// --- The tree ----------------------------------------------------------------------------------

/** What an ornament did in a run, summed up per kind. */
export interface TreeTag {
  kind: OrnamentKind;
  count: number;
  /** Every single case: which note, where, what happened. */
  texts: string[];
}

export interface TreeNode {
  /** The pattern; one run through it; a level of ornaments applied to the run; the notes that come out. */
  kind: "phrase" | "run" | "level" | "result";
  /** 0 skeleton, 1 riff, 2 variation, 3 ornament. */
  level: 0 | 1 | 2 | 3;
  label: string;
  /** What the node stands for, in a few words. */
  detail?: string;
  /** On a level: the ornaments of that level. */
  tags?: TreeTag[];
  /** On a run and its result: the notes the run plays, so that it can be shown and heard. */
  notes?: CycleNote[];
  children: TreeNode[];
}

export const ROLE_LABELS: Record<RunRole, string> = {
  statement: "statement: the riff as written",
  answer: "answer: the plain riff again",
  variation: "variation: some notes changed",
  cadence: "cadence: leads into the end of the phrase",
};

export const LEVEL_TITLES: Record<2 | 3, string> = { 2: "Variation", 3: "Ornament" };

const degreeName = (degree: BassDegree) => (degree === "x" ? "ghost note" : `the ${degree}`);

/**
 * The derivation of `runCount` runs as a tree that grows from the pattern to the notes played: the
 * pattern, its runs, for each run the levels of ornaments applied to it, and at the end the notes that
 * result (a run that is played plainly goes straight to its notes).
 * @param label name of the pattern
 */
export function buildVariationTree(
  label: string,
  shape: RunShape,
  runCount: number,
  amount: number,
  rng: Rng,
  settings: OrnamentSettings,
): TreeNode {
  const root: TreeNode = {
    kind: "phrase",
    level: 1,
    label,
    detail: `${runCount} run${runCount === 1 ? "" : "s"} · detail “${DETAIL_LABELS[settings.detail].label}”`,
    children: [],
  };
  for (let run = 0; run < runCount; run++) {
    const derived = deriveRun(shape, run, runCount, amount, rng, settings);
    const node: TreeNode = { kind: "run", level: 1, label: `Run ${run + 1}`, detail: ROLE_LABELS[derived.role], notes: derived.notes, children: [] };
    // The ornaments of each level, summed up per kind.
    const levels = ([2, 3] as const).map((level): TreeNode | undefined => {
      const tags = new Map<OrnamentKind, TreeTag>();
      for (const o of derived.ornaments.filter((x) => x.level === level)) {
        const tag = tags.get(o.kind) ?? { kind: o.kind, count: 0, texts: [] };
        tag.count++;
        const where = describeStep(o.at ?? o.parentPos, shape.perBar);
        tag.texts.push(`${degreeName(o.parentDegree)} at ${describeStep(o.parentPos, shape.perBar)}: ${o.text}${o.at === undefined ? "" : ` (${where})`}`);
        tags.set(o.kind, tag);
      }
      if (level === 3 && run === runCount - 1 && fillChance(Math.min(1, amount), settings) > 0) {
        tags.set("fill", { kind: "fill", count: 1, texts: [`last bar, beat 4: ${Math.round(fillChance(Math.min(1, amount), settings) * 100)}% chance`] });
      }
      return tags.size ? { kind: "level", level, label: LEVEL_TITLES[level], tags: [...tags.values()], children: [] } : undefined;
    });
    let tail = node;
    for (const level of levels) {
      if (!level) continue;
      tail.children.push(level);
      tail = level;
    }
    tail.children.push({
      kind: "result",
      level: derived.ornaments.some((o) => o.level === 3) ? 3 : derived.ornaments.length ? 2 : 1,
      label: "Notes",
      notes: derived.notes,
      children: [],
    });
    root.children.push(node);
  }
  return root;
}
