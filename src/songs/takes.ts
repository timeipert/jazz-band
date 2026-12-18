// Saved takes: for each take the notes with their verdicts, the numbers of its analysis and
// a snapshot of the chart's bars (so the picture can be drawn without the piece), and apart
// from that, if the sound was kept, the band and the recorded sound (`TakeBody`). The
// browser database (src/audio/takedb.ts) stores them; this file holds the shapes and the rules.

import type { JudgedNote, TakeSummary } from "../engine/analysis";
import type { Timeline } from "../engine/timeline";
import type { NoteEvent } from "../engine/types";
import type { StoredAudio } from "../audio/recorder";

/** A bar of the chart as drawn in the review. */
export interface SnapshotBar {
  index: number;
  start: number;
  beats: number;
  chorus: number;
  formBar: number;
  /** Lengths of the pulse groups of the bar, for the strong beats. */
  groups: number[];
  slots: { beat: number; symbol: string }[];
}

export const snapshotBars = (timeline: Timeline): SnapshotBar[] =>
  timeline.bars
    .filter((b) => !b.isEnding)
    .map((b) => ({ index: b.index, start: b.start, beats: b.beats, chorus: b.chorus, formBar: b.formBar, groups: b.meter.groups, slots: b.slots.map((s) => ({ beat: s.beat, symbol: s.chord.symbol })) }));

export interface TakeMeta {
  /** Milliseconds since 1970 at the end of the take; also the order. */
  id: number;
  /** Title of the piece. */
  piece: string;
  /** "2026-12-18 21:05". */
  date: string;
  seed: number;
  tempo: number;
  swing: number;
  /** Beats of the count-in, to turn song beats into player beats. */
  songStart: number;
  /** Length of the piece in beats. */
  length: number;
  summary: TakeSummary;
  notes: JudgedNote[];
  bars: SnapshotBar[];
  /** Which analysis made `notes`: the live tracker, or the precise pass over the recording. */
  analysis?: "live" | "precise";
  /** Milliseconds the notes (and the recorded sound on replay) were moved earlier, because the take sat late against the band (output delay). */
  shiftMs?: number;
  /** The latency in ms that was taken off while recording. */
  latencyMs?: number;
  /** Whether the body with the band and the sound is stored. */
  hasSound: boolean;
}

/** What is needed to play the take again: the band as it was, and the recorded sound. */
export interface TakeBody {
  id: number;
  events: NoteEvent[];
  audio: StoredAudio;
}

/** The takes of a piece kept, in all, and the takes that keep their sound. */
export const MAX_PER_PIECE = 15;
export const MAX_TAKES = 60;
export const KEEP_SOUND = 8;

/**
 * Which takes to drop after a new one was added: the oldest of a piece beyond `MAX_PER_PIECE`,
 * the oldest beyond `MAX_TAKES`, and the sound of all but the newest `KEEP_SOUND` takes.
 */
export function planPruning(list: Pick<TakeMeta, "id" | "piece" | "hasSound">[]): { dropTakes: number[]; dropSounds: number[] } {
  const newest = [...list].sort((a, b) => b.id - a.id);
  const perPiece = new Map<string, number>();
  const kept = newest.filter((t) => {
    const n = (perPiece.get(t.piece) ?? 0) + 1;
    perPiece.set(t.piece, n);
    return n <= MAX_PER_PIECE;
  });
  const survivors = kept.slice(0, MAX_TAKES);
  const gone = new Set(survivors.map((t) => t.id));
  const dropTakes = newest.filter((t) => !gone.has(t.id)).map((t) => t.id);
  const dropSounds = survivors.filter((t) => t.hasSound).slice(KEEP_SOUND).map((t) => t.id);
  return { dropTakes, dropSounds };
}

const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A stored entry if it looks like a take, otherwise undefined. */
export function checkMeta(data: unknown): TakeMeta | undefined {
  const t = (data ?? {}) as Partial<TakeMeta>;
  const s = t.summary as Partial<TakeSummary> | undefined;
  const ok =
    isNumber(t.id) &&
    typeof t.piece === "string" &&
    typeof t.date === "string" &&
    isNumber(t.seed) &&
    isNumber(t.tempo) &&
    isNumber(t.swing) &&
    isNumber(t.songStart) &&
    isNumber(t.length) &&
    typeof t.hasSound === "boolean" &&
    Array.isArray(t.notes) &&
    Array.isArray(t.bars) &&
    !!s &&
    isNumber(s.notes) &&
    isNumber(s.restShare);
  return ok ? (t as TakeMeta) : undefined;
}

/** The takes of one piece, newest first. */
export const takesOf = <T extends { piece: string; id: number }>(list: T[], piece: string): T[] =>
  list.filter((t) => t.piece === piece).sort((a, b) => b.id - a.id);
