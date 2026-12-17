// Notes as written in a score: bar by bar, on a grid of ticks. Used for the
// melody, for corrections of the generated chord and bass parts, and to turn
// bars into note values for notation. Pure functions.

import { BEATS_PER_BAR } from "./types";
import type { NoteEvent } from "./types";

/** Ticks per quarter note: sixteenths are 3, eighths 6, triplet eighths 4. */
export const TICKS = 12;
export const BAR_TICKS = TICKS * BEATS_PER_BAR;

/** Notes that start together in one bar. Entries of a bar do not overlap. */
export interface BarEntry {
  tick: number;
  ticks: number;
  /** MIDI numbers, lowest first; one number for melody and bass. */
  midis: number[];
  /** Tied into the first note of the next bar. */
  tie?: boolean;
}

export type Bars = Record<string, BarEntry[]>;

/** The parts that can be written by hand. */
export type Part = "melody" | "piano" | "bass";

export interface Melody {
  /** Keyed by bar number in the form; "0" is a pickup bar before bar 1. */
  bars: Bars;
  /** 1-based numbers of the choruses that play the melody. */
  choruses: number[];
}

/** Corrected bars of the generated parts, keyed by `barKey`. */
export interface Edits {
  piano: Bars;
  bass: Bars;
}

export const emptyEdits = (): Edits => ({ piano: {}, bass: {} });

/** "chorus:bar" (both from 1), or "end" for the closing bar. */
export const barKey = (chorus: number, formBar: number) => (formBar === 0 ? "end" : `${chorus}:${formBar}`);

// --- grid -------------------------------------------------------------------

/**
 * Snaps entries to the grid. Within one beat either sixteenths or triplet
 * eighths are used, whichever fits the positions better (`prefer` decides for
 * the beats it names). Overlaps are cut off, empty entries dropped.
 */
export function normalize(entries: BarEntry[], prefer: Map<number, number> = new Map()): BarEntry[] {
  const positions = entries.flatMap((e) => [e.tick, e.tick + e.ticks]);
  const error = (beat: number, grid: number) =>
    positions.filter((p) => Math.floor(p / TICKS) === beat).reduce((sum, p) => sum + Math.abs(p - Math.round(p / grid) * grid), 0);
  const snap = (p: number) => {
    const beat = Math.floor(p / TICKS);
    const grid = prefer.get(beat) ?? (error(beat, 4) < error(beat, 3) ? 4 : 3);
    return Math.min(BAR_TICKS, Math.max(0, Math.round(p / grid) * grid));
  };
  const sorted = entries
    .map((e) => ({ ...e, tick: snap(e.tick), end: snap(e.tick + e.ticks) }))
    .filter((e) => e.midis.length > 0 && e.tick < BAR_TICKS)
    .sort((a, b) => a.tick - b.tick);
  const out: BarEntry[] = [];
  for (const [i, e] of sorted.entries()) {
    const next = sorted[i + 1]?.tick ?? BAR_TICKS;
    const ticks = Math.min(e.end, next) - e.tick;
    if (ticks <= 0) continue;
    const midis = [...new Set(e.midis)].sort((a, b) => a - b);
    out.push({ tick: e.tick, ticks, midis, ...(e.tie && e.tick + ticks === BAR_TICKS ? { tie: true } : {}) });
  }
  return out;
}

/** Puts an entry into a bar; what it covers gives way. */
export function insert(entries: BarEntry[], entry: BarEntry): BarEntry[] {
  const end = Math.min(BAR_TICKS, entry.tick + entry.ticks);
  const rest = entries.flatMap((e) => {
    if (e.tick >= entry.tick && e.tick < end) return [];
    if (e.tick < entry.tick && e.tick + e.ticks > entry.tick) return [{ ...e, ticks: entry.tick - e.tick, tie: false }];
    return [e];
  });
  // The beats of the new entry take its grid: triplets if it is a triplet value.
  const grid = entry.tick % 3 === 0 && entry.ticks % 3 === 0 ? 3 : 4;
  const prefer = new Map<number, number>();
  for (let beat = Math.floor(entry.tick / TICKS); beat * TICKS < end; beat++) prefer.set(beat, grid);
  return normalize([...rest, { ...entry, ticks: end - entry.tick }], prefer);
}

/** The entry that sounds at a tick. */
export const entryAt = (entries: BarEntry[], tick: number) => entries.find((e) => tick >= e.tick && tick < e.tick + e.ticks);

// --- between notes to play and notes to write -------------------------------

/** The notes of one instrument in one bar, as they would be written. */
export function toEntries(events: NoteEvent[], barStart: number): BarEntry[] {
  const onsets = new Map<number, { midis: number[]; ticks: number }>();
  for (const e of events) {
    const at = (e.beat - barStart) * TICKS;
    if (at < -1e-6 || at >= BAR_TICKS - 1e-6 || e.midi === undefined) continue;
    const tick = Math.round(at);
    const onset = onsets.get(tick) ?? { midis: [], ticks: 0 };
    onset.midis.push(e.midi);
    onset.ticks = Math.max(onset.ticks, e.duration * TICKS);
    onsets.set(tick, onset);
  }
  const ticks = [...onsets.keys()].sort((a, b) => a - b);
  return normalize(
    ticks.map((tick, i) => {
      const { midis, ticks: sounding } = onsets.get(tick)!;
      const room = (ticks[i + 1] ?? BAR_TICKS) - tick;
      const triplet = tick % 3 !== 0 || room % 3 !== 0;
      const grid = triplet ? 4 : 6;
      // A short stab is written as an eighth; a tiny gap before the next note is not written.
      let length = Math.max(grid, Math.round(sounding / grid) * grid);
      if (room - length < grid) length = room;
      return { tick, ticks: Math.min(length, room), midis };
    }),
  );
}

export interface PlayedNote {
  /** Beats from the start of the song (count-in excluded). */
  beat: number;
  duration: number;
  midi: number;
}

/** The melody over all choruses that play it, ties joined. */
export function melodyNotes(melody: Melody, formBars: number, choruses: number): PlayedNote[] {
  const notes: PlayedNote[] = [];
  for (const chorus of melody.choruses) {
    if (chorus > choruses) continue;
    /** Notes waiting for the other end of their tie, by pitch. */
    let open = new Map<number, PlayedNote>();
    for (let bar = 0; bar <= formBars; bar++) {
      const start = ((chorus - 1) * formBars + bar - 1) * BEATS_PER_BAR;
      const next = new Map<number, PlayedNote>();
      for (const e of melody.bars[bar] ?? []) {
        for (const midi of e.midis) {
          let note = e.tick === 0 ? open.get(midi) : undefined;
          if (note) note.duration += e.ticks / TICKS;
          else notes.push((note = { beat: start + e.tick / TICKS, duration: e.ticks / TICKS, midi }));
          if (e.tie) next.set(midi, note);
        }
      }
      open = next;
    }
  }
  return notes.sort((a, b) => a.beat - b.beat);
}

/** Replaces the generated notes of corrected bars. */
export function applyEdits(
  events: NoteEvent[],
  edits: Bars,
  instrument: "piano" | "bass",
  bars: { index: number; chorus: number; formBar: number }[],
): NoteEvent[] {
  let out = events;
  for (const bar of bars) {
    const written = edits[barKey(bar.chorus + 1, bar.formBar)];
    if (!written) continue;
    const start = bar.index * BEATS_PER_BAR;
    const inBar = (e: NoteEvent) => e.beat >= start - 1e-6 && e.beat < start + BEATS_PER_BAR - 1e-6;
    const old = out.filter(inBar);
    // Loudness stays that of the bar as generated.
    const velocity = old.length ? Math.round(old.reduce((sum, e) => sum + e.velocity, 0) / old.length) : 76;
    out = out.filter((e) => !inBar(e));
    for (const e of written) {
      for (const midi of e.midis) {
        out.push({ instrument, beat: start + e.tick / TICKS, duration: (e.ticks / TICKS) * 0.95, midi, velocity, jitterMs: 0, bar: bar.index, tag: "edit" });
      }
    }
  }
  return out;
}

// --- note values ------------------------------------------------------------

export interface Figure {
  tick: number;
  ticks: number;
  value: "w" | "h" | "q" | "8" | "16";
  dots: 0 | 1;
  triplet: boolean;
  /** Empty for a rest. */
  midis: number[];
  /** Tied to the following figure (or into the next bar). */
  tie: boolean;
}

/** Note values from long to short, each with the positions in the bar where it may start. */
const VALUES: { ticks: number; value: Figure["value"]; dots: 0 | 1; fits: (tick: number) => boolean }[] = [
  { ticks: 48, value: "w", dots: 0, fits: (t) => t === 0 },
  { ticks: 36, value: "h", dots: 1, fits: (t) => t === 0 || t === 12 },
  { ticks: 24, value: "h", dots: 0, fits: (t) => t % 12 === 0 },
  { ticks: 18, value: "q", dots: 1, fits: (t) => t % 12 === 0 },
  // A quarter off the beat is usual syncopation, but the middle of the bar stays visible.
  { ticks: 12, value: "q", dots: 0, fits: (t) => t % 12 === 0 || (t % 12 === 6 && t !== 18) },
  { ticks: 9, value: "8", dots: 1, fits: (t) => t % 12 === 0 },
  { ticks: 6, value: "8", dots: 0, fits: (t) => t % 6 === 0 },
  { ticks: 3, value: "16", dots: 0, fits: (t) => t % 3 === 0 },
];

/** Splits a normalized bar into note values and rests, with ties where one value is not enough. */
export function figures(entries: BarEntry[]): Figure[] {
  const triplet = new Set(entries.flatMap((e) => [e.tick, e.tick + e.ticks]).filter((p) => p % 3 !== 0).map((p) => Math.floor(p / TICKS)));
  const out: Figure[] = [];
  const add = (from: number, to: number, midis: number[], tieOn: boolean) => {
    let at = from;
    while (at < to) {
      const beat = Math.floor(at / TICKS);
      let figure: Figure | undefined;
      if (triplet.has(beat)) {
        const ticks = Math.min(to, (beat + 1) * TICKS) - at;
        if (ticks < TICKS) figure = { tick: at, ticks, value: ticks === 8 ? "q" : "8", dots: 0, triplet: true, midis, tie: false };
      }
      if (!figure) {
        let limit = to;
        for (let b = beat; b * TICKS < to; b++) if (triplet.has(b) && b * TICKS > at) limit = Math.min(limit, b * TICKS);
        // Rests are not dotted across beats; they stay easy to count.
        // A rest is neither dotted nor syncopated.
        const v = VALUES.find((v) => v.ticks <= limit - at && v.fits(at) && (midis.length > 0 || (v.dots === 0 && at % Math.min(v.ticks, 24) === 0)))!;
        figure = { tick: at, ticks: v.ticks, value: v.value, dots: v.dots, triplet: false, midis, tie: false };
      }
      at += figure.ticks;
      figure.tie = midis.length > 0 && (at < to || tieOn);
      out.push(figure);
    }
  };
  let at = 0;
  for (const e of entries) {
    add(at, e.tick, [], false);
    add(e.tick, e.tick + e.ticks, e.midis, !!e.tie);
    at = e.tick + e.ticks;
  }
  add(at, BAR_TICKS, [], false);
  return out;
}
