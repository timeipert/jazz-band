// Pure timed practice session planner with SM-2-lite spaced repetition.
// Builds balanced 10 / 20 / 30 min sessions from scales, chord transitions,
// solo transcription chunks, and full-form play-alongs.

import type { SoloPhrase, SoloTranscription } from "./transcriptions";

export type ReviewRating = "again" | "good" | "easy";

export interface ReviewState {
  intervalDays: number;
  reps: number;
  nextReview: number;
  lastRating?: ReviewRating;
}

export type SessionBlockKind = "scale" | "transition" | "solo" | "play";

export interface SessionBlock {
  id: string;
  kind: SessionBlockKind;
  title: string;
  detail: string;
  durationSec: number;
  dueLabel: string;
  /** Optional solo chunk link so the UI can jump straight into the TAB view. */
  soloId?: string;
  phraseId?: string;
  /** Optional piece loop link for transitions/scales/full form. */
  pieceId?: string;
  fromBar?: number;
  toBar?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Updates an item's review interval using a compact SM-2-inspired schedule. */
export function rateReview(prev: ReviewState | undefined, rating: ReviewRating, now = Date.now()): ReviewState {
  if (rating === "again") {
    return { intervalDays: 0, reps: 0, nextReview: now + 10 * 60 * 1000, lastRating: "again" };
  }
  const prevReps = prev?.reps ?? 0;
  const prevDays = prev?.intervalDays ?? 0;
  if (rating === "good") {
    const days = prevReps === 0 ? 1 : prevReps === 1 ? 3 : Math.max(4, Math.round(prevDays * 2.1));
    return { intervalDays: Math.min(60, days), reps: prevReps + 1, nextReview: now + Math.min(60, days) * DAY_MS, lastRating: "good" };
  }
  // "easy"
  const days = prevReps === 0 ? 3 : prevReps === 1 ? 7 : Math.max(7, Math.round(prevDays * 2.6));
  return { intervalDays: Math.min(90, days), reps: prevReps + 1, nextReview: now + Math.min(90, days) * DAY_MS, lastRating: "easy" };
}

/** Formats a due timestamp into a compact human label. */
export function formatDueLabel(state: ReviewState | undefined, now = Date.now()): string {
  if (!state || state.nextReview <= now) return "Due now";
  const diffDays = Math.ceil((state.nextReview - now) / DAY_MS);
  if (diffDays <= 0) return "Later today";
  if (diffDays === 1) return "In 1d";
  if (diffDays < 14) return `In ${diffDays}d`;
  return `In ${Math.round(diffDays / 7)}w`;
}

export interface SessionPlanInput {
  minutes: number;
  scales: { id: string; title: string; detail: string; pieceId?: string; bar?: number }[];
  transitions: { id: string; title: string; detail: string; pieceId?: string; fromBar?: number; toBar?: number }[];
  solos: SoloTranscription[];
  reviews: Record<string, ReviewState>;
  now?: number;
}

function sortByDue<T extends { id: string }>(items: T[], reviews: Record<string, ReviewState>, now: number): T[] {
  return [...items].sort((a, b) => {
    const ra = reviews[a.id]?.nextReview ?? 0;
    const rb = reviews[b.id]?.nextReview ?? 0;
    const dueA = ra <= now ? 0 : 1;
    const dueB = rb <= now ? 0 : 1;
    return dueA - dueB || ra - rb;
  });
}

/** Builds a balanced timed practice session prioritizing items due for review. */
export function buildSessionPlan(input: SessionPlanInput): SessionBlock[] {
  const now = input.now ?? Date.now();
  const totalSec = Math.max(300, Math.round(input.minutes * 60));
  const blocks: SessionBlock[] = [];

  const scaleBudget = Math.round(totalSec * 0.2);
  const transBudget = Math.round(totalSec * 0.25);
  const soloBudget = Math.round(totalSec * 0.4);
  const playBudget = Math.max(60, totalSec - scaleBudget - transBudget - soloBudget);

  // 1. Scales warmup
  const pickedScales = sortByDue(input.scales, input.reviews, now).slice(0, input.minutes >= 20 ? 2 : 1);
  if (pickedScales.length > 0) {
    const per = Math.max(60, Math.round(scaleBudget / pickedScales.length));
    for (const s of pickedScales) {
      blocks.push({
        id: s.id,
        kind: "scale",
        title: `Warmup: ${s.title}`,
        detail: s.detail,
        durationSec: per,
        dueLabel: formatDueLabel(input.reviews[s.id], now),
        pieceId: s.pieceId,
        fromBar: s.bar,
        toBar: s.bar,
      });
    }
  }

  // 2. Chord transitions
  const pickedTrans = sortByDue(input.transitions, input.reviews, now).slice(0, input.minutes >= 25 ? 2 : 1);
  if (pickedTrans.length > 0) {
    const per = Math.max(90, Math.round(transBudget / pickedTrans.length));
    for (const t of pickedTrans) {
      blocks.push({
        id: t.id,
        kind: "transition",
        title: `Transition: ${t.title}`,
        detail: t.detail,
        durationSec: per,
        dueLabel: formatDueLabel(input.reviews[t.id], now),
        pieceId: t.pieceId,
        fromBar: t.fromBar,
        toBar: t.toBar,
      });
    }
  }

  // 3. Solo transcription chunks
  const flatPhrases: { id: string; solo: SoloTranscription; phrase: SoloPhrase }[] = [];
  for (const solo of input.solos) {
    for (const phrase of solo.phrases) {
      flatPhrases.push({ id: phrase.id, solo, phrase });
    }
  }
  const pickedSolos = sortByDue(flatPhrases, input.reviews, now).slice(0, input.minutes >= 20 ? 2 : 1);
  if (pickedSolos.length > 0) {
    const per = Math.max(120, Math.round(soloBudget / pickedSolos.length));
    for (const { solo, phrase } of pickedSolos) {
      blocks.push({
        id: phrase.id,
        kind: "solo",
        title: `Solo: ${solo.title} — ${phrase.title}`,
        detail: phrase.focus ?? `Changes: ${phrase.chords.join(" | ")}`,
        durationSec: per,
        dueLabel: formatDueLabel(input.reviews[phrase.id], now),
        soloId: solo.id,
        phraseId: phrase.id,
      });
    }
  }

  // 4. Closing play-along run
  blocks.push({
    id: "session:full-form",
    kind: "play",
    title: "Play-along: Full form chorus",
    detail: "Combine today's scales, transitions, and solo vocabulary over the complete form.",
    durationSec: playBudget,
    dueLabel: formatDueLabel(input.reviews["session:full-form"], now),
  });

  return blocks;
}

/** Converts seconds into M:SS string for the session countdown timer. */
export function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}
