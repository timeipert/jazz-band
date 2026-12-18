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
}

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
  const heard = notes.filter((n) => n.from >= 0 && n.from < timeline.length).sort((a, b) => a.from - b.from);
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
  /** True for the notes worth a look: off in time, an avoid note or outside the scale. */
  problem: boolean;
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
      const timing = ms === undefined || Math.abs(ms) < limit ? undefined : ms > 0 ? "late" : "early";
      const chord = timeline.chordAt(n.from);
      const kind = n.midi === undefined ? undefined : noteKind(chord, n.midi);
      return [{ ...n, ms, timing, kind, chord: chord.symbol, problem: !!timing || kind === "avoid" || kind === "outside" } as JudgedNote];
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
