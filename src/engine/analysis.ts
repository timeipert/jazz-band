// Analysis of a take: how the notes the player played sit against the band's grid and
// against its chords (docs/listening-band-plan.md, step 2). Pure functions: played notes
// (in beats from the start of the song) and the timeline in, numbers out.

import { CHORD_SCALES, chordTones, parseChord } from "./chords";
import type { Chord, ChordQuality } from "./types";

/** What the analysis needs of a timeline; a stored take offers it from its snapshot of the bars. */
export interface TimelineLike {
  length: number;
  barAt(beat: number): { start: number; beats: number; formBar: number; isEnding?: boolean; meter: { groups: number[] } };
  chordAt(beat: number): Chord;
}

/** A bar as kept with a stored take. */
export interface BarSnapshot {
  index: number;
  start: number;
  beats: number;
  formBar: number;
  /** Lengths of the pulse groups of the bar (3+2 for a bar of five); absent in older takes. */
  groups?: number[];
  /** Chords of the bar: the beat within the bar and the symbol. */
  slots: { beat: number; symbol: string }[];
}

/** A timeline built from stored bars, so a take can be judged again without the piece. */
export function snapshotTimeline(bars: BarSnapshot[]): TimelineLike {
  const length = bars.length ? bars[bars.length - 1].start + bars[bars.length - 1].beats : 0;
  const barAt = (beat: number) => {
    const bar = [...bars].reverse().find((b) => b.start <= beat) ?? bars[0];
    return { start: bar.start, beats: bar.beats, formBar: bar.formBar, isEnding: false, meter: { groups: bar.groups ?? [bar.beats] } };
  };
  const chordAt = (beat: number): Chord => {
    const bar = [...bars].reverse().find((b) => b.start <= beat) ?? bars[0];
    const slot = [...bar.slots].reverse().find((s) => bar.start + s.beat <= beat) ?? bar.slots[0];
    return parseChord(slot.symbol);
  };
  return { length, barAt, chordAt };
}

/** A note of the player; positions in beats from the start of the song (count-in excluded). */
export interface TakeNote {
  from: number;
  to: number;
  /** Absent for an unpitched hit. */
  midi?: number;
  velocity: number;
  /** How sure the analysis is about the note, 0 to 1; absent means sure (the live tracker gives no value). */
  sure?: number;
  /** How far the start may be off, in milliseconds. */
  timeSd?: number;
}

/** A note below this value is shown blurred and is not held against the player. */
export const SURE_LIMIT = 0.5;
export const isUncertain = (n: { sure?: number }) => (n.sure ?? 1) < SURE_LIMIT;

/**
 * How a note relates to the chord: a chord tone, a tension (9, 13 and the colours of the
 * kind), another tone of the scale, an avoid note (the fourth over a major or dominant
 * chord, which rubs against the third), or outside the scale.
 */
export type NoteKind = "chord" | "tension" | "scale" | "avoid" | "outside";

/** Intervals above the root (semitones) that sound as tensions over a kind of chord. */
const TENSIONS: Record<ChordQuality, number[]> = {
  dom7: [1, 2, 3, 6, 8, 9],
  maj7: [2, 6, 9],
  maj6: [2, 6],
  min7: [2, 5, 9],
  min6: [2, 5],
  minMaj7: [2, 5, 9],
  min7b5: [2, 5, 8],
  dim7: [2, 5, 8, 11],
  sus7: [2, 9],
  aug7: [2, 6],
};

export function noteKind(chord: Chord, midi: number): NoteKind {
  const interval = (((Math.round(midi) - chord.root) % 12) + 12) % 12;
  if (chordTones(chord).includes(interval)) return "chord";
  const q = chord.quality;
  if (interval === 5 && (q === "dom7" || q === "maj7" || q === "maj6" || q === "aug7")) return "avoid";
  if (TENSIONS[q].includes(interval)) return "tension";
  return CHORD_SCALES[q].includes(interval) ? "scale" : "outside";
}

export interface BarStat {
  /** Bar of the form, 1-based; the choruses are added up. */
  formBar: number;
  notes: number;
  pitched: number;
  chord: number;
  tension: number;
  avoid: number;
  outside: number;
  /** Notes with a time against the grid, and their mean deviation in ms (positive: late). */
  timed: number;
  meanMs?: number;
}

export interface PositionStat {
  /** "1", "1&", "2", … */
  label: string;
  n: number;
  meanMs: number;
}

export interface TakeSummary {
  notes: number;
  pitched: number;
  /** Notes too far from the grid to be timed (more than a quarter of a beat). */
  offGrid: number;
  /** Mean and spread of the deviation from the grid in ms; positive means late. */
  meanMs?: number;
  sdMs?: number;
  /** Where the player puts the offbeat eighth within the beat (0.5 straight, 0.67 triplet swing). */
  swing?: number;
  /** Shares of the pitched notes, 0 to 1. */
  chord?: number;
  tension?: number;
  scale?: number;
  avoid?: number;
  outside?: number;
  /** Share of chord tones among the notes that start on a strong beat. */
  strong?: number;
  /** Share of the played time (first note to last) without a sounding note. */
  restShare: number;
  /** Groups of notes separated by a rest of at least a beat. */
  phrases: number;
  meanPhrase?: number;
  low?: number;
  high?: number;
  bars: BarStat[];
  positions: PositionStat[];
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * @param tempo quarter notes per minute, to turn beats into milliseconds
 * @param swing where the offbeat eighth of the band falls within the beat (see timing.ts)
 */
export function analyseTake(notes: TakeNote[], timeline: TimelineLike, tempo: number, swing: number): TakeSummary {
  const heard = notes.filter((n) => n.from >= 0 && n.from < timeline.length && !isUncertain(n)).sort((a, b) => a.from - b.from);
  const ms = (beats: number) => (beats * 60000) / tempo;
  const bars = new Map<number, BarStat & { devs: number[] }>();
  const barOf = (formBar: number) => {
    if (!bars.has(formBar)) bars.set(formBar, { formBar, notes: 0, pitched: 0, chord: 0, tension: 0, avoid: 0, outside: 0, timed: 0, devs: [] });
    return bars.get(formBar)!;
  };
  const positions = new Map<string, number[]>();
  const kinds: Record<NoteKind, number> = { chord: 0, tension: 0, scale: 0, avoid: 0, outside: 0 };
  const devs: number[] = [];
  const offbeats: number[] = [];
  let offGrid = 0;
  let strong = 0;
  let strongChord = 0;

  for (const n of heard) {
    const bar = timeline.barAt(n.from);
    if (bar.isEnding) continue;
    const pos = n.from - bar.start;
    // The grid: the beats and the swung offbeat eighth between them.
    const k = Math.floor(pos);
    const candidates = [k, k + swing, k + 1];
    const grid = candidates.reduce((best, c) => (Math.abs(c - pos) < Math.abs(best - pos) ? c : best));
    const deviation = pos - grid;
    const gridBar = timeline.barAt(Math.min(timeline.length - 1, bar.start + grid));
    const stat = barOf(gridBar.isEnding ? bar.formBar : gridBar.formBar);
    stat.notes++;

    if (Math.abs(deviation) > 0.25) {
      offGrid++;
    } else {
      const onOffbeat = grid === candidates[1];
      const label = `${((onOffbeat ? k : Math.round(grid)) % gridBar.beats) + 1}${onOffbeat ? "&" : ""}`;
      positions.set(label, [...(positions.get(label) ?? []), ms(deviation)]);
      devs.push(ms(deviation));
      stat.devs.push(ms(deviation));
      stat.timed++;
      // Where the player put the offbeat eighth, not where the grid has it.
      if (onOffbeat) offbeats.push(pos - k);
    }

    if (n.midi === undefined) continue;
    stat.pitched++;
    const kind = noteKind(timeline.chordAt(n.from), n.midi);
    kinds[kind]++;
    if (kind === "chord") stat.chord++;
    if (kind === "tension") stat.tension++;
    if (kind === "avoid") stat.avoid++;
    if (kind === "outside") stat.outside++;
    // Strong beats: the start of each pulse group of the bar.
    let start = 0;
    const onStrong = gridBar.meter.groups.some((g) => {
      const hit = Math.abs(pos - start) < 0.25;
      start += g;
      return hit;
    });
    if (onStrong) {
      strong++;
      if (kind === "chord") strongChord++;
    }
  }

  const pitched = heard.filter((n) => n.midi !== undefined);
  const share = (n: number) => (pitched.length ? n / pitched.length : undefined);

  // Rests and phrases: a gap of a beat or more between the end of the sounding notes and the next note.
  let covered = 0;
  let phrases = 0;
  let phraseStart = 0;
  let reach = -Infinity;
  const lengths: number[] = [];
  for (const n of heard) {
    if (n.from - reach >= 1) {
      if (phrases) lengths.push(reach - phraseStart);
      phrases++;
      phraseStart = n.from;
    }
    covered += Math.max(0, n.to - Math.max(n.from, reach));
    reach = Math.max(reach, n.to);
  }
  if (phrases) lengths.push(reach - phraseStart);
  const span = heard.length ? reach - heard[0].from : 0;

  return {
    notes: heard.length,
    pitched: pitched.length,
    offGrid,
    meanMs: devs.length ? mean(devs) : undefined,
    sdMs: devs.length ? Math.sqrt(mean(devs.map((d) => (d - mean(devs)) ** 2))) : undefined,
    swing: offbeats.length >= 4 ? median(offbeats) : undefined,
    chord: share(kinds.chord),
    tension: share(kinds.tension),
    scale: share(kinds.scale),
    avoid: share(kinds.avoid),
    outside: share(kinds.outside),
    strong: strong ? strongChord / strong : undefined,
    restShare: span > 0 ? Math.max(0, 1 - covered / span) : 0,
    phrases,
    meanPhrase: lengths.length ? mean(lengths) : undefined,
    low: pitched.length ? Math.min(...pitched.map((n) => n.midi!)) : undefined,
    high: pitched.length ? Math.max(...pitched.map((n) => n.midi!)) : undefined,
    bars: [...bars.values()]
      .sort((a, b) => a.formBar - b.formBar)
      .map(({ devs: d, ...rest }) => ({ ...rest, meanMs: d.length ? mean(d) : undefined })),
    positions: [...positions]
      .map(([label, d]) => ({ label, n: d.length, meanMs: mean(d) }))
      .sort((a, b) => parseFloat(a.label) + (a.label.endsWith("&") ? 0.5 : 0) - (parseFloat(b.label) + (b.label.endsWith("&") ? 0.5 : 0))),
  };
}

/** A note of the take with the verdict on it, for the review of a solo. */
export interface JudgedNote extends TakeNote {
  /** Deviation from the grid in ms (positive: late); absent for a note too far from the grid. */
  ms?: number;
  /** "late", "early" or absent when the note sits in time. */
  timing?: "late" | "early";
  kind?: NoteKind;
  /** The chord that sounds at the start of the note. */
  chord?: string;
  /** True for the notes worth a look: off in time, an avoid note or outside the scale; never for an uncertain note. */
  problem: boolean;
  /** True where the analysis is not sure of the note (noise, a harmonic, a very short sound). */
  uncertain?: boolean;
}

/** A note is called early or late from this deviation on: a tenth of a beat, at least 35 ms. */
export const timingLimitMs = (tempo: number) => Math.max(35, (0.1 * 60000) / tempo);

/** The same grid and chord rules as `analyseTake`, per note, in time order. */
export function judgeNotes(notes: TakeNote[], timeline: TimelineLike, tempo: number, swing: number): JudgedNote[] {
  const limit = timingLimitMs(tempo);
  return notes
    .filter((n) => n.from >= 0 && n.from < timeline.length)
    .sort((a, b) => a.from - b.from)
    .flatMap((n) => {
      const bar = timeline.barAt(n.from);
      if (bar.isEnding) return [];
      const pos = n.from - bar.start;
      const k = Math.floor(pos);
      const grid = [k, k + swing, k + 1].reduce((best, c) => (Math.abs(c - pos) < Math.abs(best - pos) ? c : best));
      const beats = pos - grid;
      const ms = Math.abs(beats) <= 0.25 ? (beats * 60000) / tempo : undefined;
      // The start of a note found without a sharp attack may be off by some tens of milliseconds: that is not held against the player.
      const room = limit + 0.5 * (n.timeSd ?? 0);
      const uncertain = isUncertain(n);
      const timing = uncertain || ms === undefined || Math.abs(ms) < room ? undefined : ms > 0 ? "late" : "early";
      const chord = timeline.chordAt(n.from);
      const kind = n.midi === undefined ? undefined : noteKind(chord, n.midi);
      const bad = !uncertain && (kind === "avoid" || kind === "outside");
      return [{ ...n, ms, timing, kind, chord: chord.symbol, uncertain: uncertain || undefined, problem: !!timing || bad } as JudgedNote];
    });
}

/** How a bar went, for colouring it: 0 means fine, 1 means clearly off. */
export interface BarVerdict {
  index: number;
  notes: number;
  /** Share of the timed notes that were early or late, doubled (a bar with every second note off is at 1). */
  rhythm: number;
  /** Share of the pitched notes that were avoid notes or outside the scale, tripled (one in three is at 1). */
  harmony: number;
}

/** The verdicts of the bars that have notes; `bars` are `{ index, start, beats }` as in the timeline. */
export function barVerdicts(notes: JudgedNote[], bars: { index: number; start: number; beats: number }[]): BarVerdict[] {
  const out = new Map<number, { notes: number; timed: number; late: number; pitched: number; bad: number }>();
  for (const n of notes) {
    if (n.uncertain) continue;
    const bar = bars.find((b) => n.from >= b.start && n.from < b.start + b.beats);
    if (!bar) continue;
    const s = out.get(bar.index) ?? { notes: 0, timed: 0, late: 0, pitched: 0, bad: 0 };
    s.notes++;
    if (n.ms !== undefined) s.timed++;
    if (n.timing) s.late++;
    if (n.kind !== undefined) s.pitched++;
    if (n.kind === "avoid" || n.kind === "outside") s.bad++;
    out.set(bar.index, s);
  }
  return [...out]
    .sort(([a], [b]) => a - b)
    .map(([index, s]) => ({
      index,
      notes: s.notes,
      rhythm: s.timed ? Math.min(1, (s.late / s.timed) * 2) : 0,
      harmony: s.pitched ? Math.min(1, (s.bad / s.pitched) * 3) : 0,
    }));
}

/**
 * How late the whole take sat against the band, in milliseconds (negative: early), found from the
 * notes themselves: the shift that brings most notes onto the grid of beats and swung offbeats.
 * With headphones the player hears the band late and so plays late; a Bluetooth headset adds
 * 150 to 250 ms. The shift also contains the player's own habit (laid back or pushing); that
 * cannot be told apart without a click that is heard at the same time. Returns undefined for too
 * few notes or no clear peak.
 * @param prior a shift to prefer when several are equally good, in ms
 */
export function estimateOffset(
  notes: TakeNote[],
  timeline: TimelineLike,
  tempo: number,
  swing: number,
  prior = 0,
  range?: number,
): { ms: number; strength: number; notes: number } | undefined {
  const usable = notes.filter((n) => !isUncertain(n) && n.from >= 0 && n.from < timeline.length);
  if (usable.length < 16) return undefined;
  const beatMs = 60000 / tempo;
  // Position in the bar of every note, in beats.
  const spots = usable.map((n) => {
    const bar = timeline.barAt(n.from);
    return { pos: n.from - bar.start, weight: (n.timeSd ?? 12) <= 12 ? 1 : 0.6 };
  });
  // A line of mostly quarter notes only has the beat itself to align to: the offbeats of a swung grid
  // would explain a note played 0.35 beats early just as well as the beat does, so the grid is the beat
  // alone and the shift may be up to half a beat.
  const sorted = [...usable].sort((a, b) => a.from - b.from);
  const gaps = sorted.slice(1).map((n, i) => n.from - sorted[i].from).filter((g) => g < 2.5);
  const quarters = gaps.length >= 12 && gaps.filter((g) => g > 0.82 && g < 1.18).length / gaps.length >= 0.45;
  // Shifts further apart than half the shortest gap of the grid cannot be told apart.
  const limit = range ?? (quarters ? 0.5 * beatMs : Math.min(320, 0.48 * Math.min(swing, 1 - swing) * beatMs));
  const sigma = 22;
  const scores: { ms: number; score: number }[] = [];
  let total = 0;
  for (let ms = Math.round(prior - limit); ms <= prior + limit; ms += 4) {
    let score = 0;
    for (const { pos, weight } of spots) {
      const shifted = pos - ms / beatMs;
      const k = Math.floor(shifted);
      const dev = Math.min(...(quarters ? [k, k + 1] : [k, k + swing, k + 1]).map((g) => Math.abs(shifted - g))) * beatMs;
      score += weight * Math.exp(-0.5 * (dev / sigma) ** 2);
    }
    scores.push({ ms, score });
    total += score;
  }
  const mean = total / scores.length;
  const best = scores.reduce((a, b) => (b.score - 0.0001 * Math.abs(b.ms - prior) * spots.length > a.score - 0.0001 * Math.abs(a.ms - prior) * spots.length ? b : a));
  const weights = spots.reduce((a, s) => a + s.weight, 0);
  // Strength: how far the peak stands over the average shift, as a share of the notes.
  return { ms: best.ms, strength: (best.score - mean) / weights, notes: usable.length };
}

/** A bar of a stored take with what the feedback needs. */
export interface FeedbackBar extends BarSnapshot {
  chorus?: number;
}

/** More feedback than the summary: drift, landing on chord changes, space and phrases. In English, one line each. */
export function moreFeedback(notes: JudgedNote[], bars: FeedbackBar[], tempo: number): string[] {
  const sure = notes.filter((n) => !n.uncertain);
  const out: string[] = [];
  if (sure.length < 8) return out;
  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };

  // Where the time sat, and whether it moved from chorus to chorus.
  const timed = sure.filter((n) => n.ms !== undefined);
  if (timed.length >= 12) {
    const all = median(timed.map((n) => n.ms!));
    if (Math.abs(all) >= 12) out.push(`The notes sat ${Math.round(Math.abs(all))} ms ${all > 0 ? "behind" : "ahead of"} the band on average (${all > 0 ? "laid back" : "pushing"}).`);
    const byChorus = new Map<number, number[]>();
    for (const n of timed) {
      const bar = bars.find((b) => n.from >= b.start && n.from < b.start + b.beats);
      if (bar?.chorus === undefined) continue;
      byChorus.set(bar.chorus, [...(byChorus.get(bar.chorus) ?? []), n.ms!]);
    }
    const medians = [...byChorus].filter(([, v]) => v.length >= 8).map(([c, v]) => ({ chorus: c + 1, ms: median(v) }));
    if (medians.length >= 2) {
      const first = medians[0];
      const last = medians[medians.length - 1];
      if (Math.abs(last.ms - first.ms) >= 15) out.push(`The time moved: chorus ${last.chorus} sat ${Math.round(Math.abs(last.ms - first.ms))} ms ${last.ms < first.ms ? "earlier" : "later"} than chorus ${first.chorus} (${last.ms < first.ms ? "rushing" : "dragging"}).`);
    }
  }

  // Landing on the chord changes: the first note near a change should be a chord tone.
  let changes = 0;
  let landed = 0;
  let prev = "";
  for (const bar of bars) {
    for (const slot of bar.slots) {
      const at = bar.start + slot.beat;
      if (slot.symbol === prev) continue;
      prev = slot.symbol;
      const first = sure.find((n) => n.midi !== undefined && n.from >= at - 0.25 && n.from < at + 0.5);
      if (!first) continue;
      changes++;
      if (first.kind === "chord") landed++;
    }
  }
  if (changes >= 4) out.push(`${landed} of ${changes} chord changes were met with a chord tone (${Math.round((100 * landed) / changes)} %).`);

  // Space and phrases.
  const played = new Set(sure.map((n) => bars.find((b) => n.from >= b.start && n.from < b.start + b.beats)?.index));
  // Bars between the first and the last note only: a take may stop before the end of the chart.
  const indices = [...played].filter((i): i is number => i !== undefined);
  const inTake = bars.filter((b) => b.index >= Math.min(...indices) && b.index <= Math.max(...indices));
  const rests = inTake.filter((b) => !played.has(b.index)).length;
  const perBar = median(
    bars
      .map((b) => sure.filter((n) => n.from >= b.start && n.from < b.start + b.beats).length)
      .filter((c) => c > 0),
  );
  if (inTake.length) out.push(`${Math.round(perBar)} notes per bar in the bars that were played; ${rests} of ${inTake.length} bars between the first and the last note were left empty.`);
  const phrases: number[] = [];
  let begin = sure[0].from;
  let end = sure[0].to;
  for (const n of sure.slice(1)) {
    if (n.from - end >= 1) {
      phrases.push(end - begin);
      begin = n.from;
    }
    end = Math.max(end, n.to);
  }
  phrases.push(end - begin);
  if (phrases.length >= 2) {
    const longest = Math.max(...phrases);
    out.push(`Phrases last ${median(phrases).toFixed(1)} beats (${Math.round((median(phrases) * 60) / tempo * 10) / 10} s) in the middle; the longest ${Math.round(longest)} beats${longest > 24 ? " without a breath" : ""}.`);
  }

  return out;
}

