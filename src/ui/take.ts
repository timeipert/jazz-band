// The words for the analysis of a take (src/engine/analysis.ts). Pure functions.

import type { BarStat, TakeSummary } from "../engine/analysis";
import { noteName } from "../engine/heard";

const percent = (share: number | undefined) => `${Math.round((share ?? 0) * 100)} %`;
const signed = (ms: number) => `${ms > 0 ? "+" : ms < 0 ? "−" : "±"}${Math.abs(Math.round(ms))} ms`;

/** The lines of the result: what was played, the timing, the swing, the notes against the chords. */
export function describeTake(s: TakeSummary, bandSwing: number): string[] {
  const lines = [`${s.notes} notes, ${s.phrases} ${s.phrases === 1 ? "phrase" : "phrases"}, ${percent(s.restShare)} rests.`];
  if (s.meanMs !== undefined) {
    const mean = Math.abs(s.meanMs) < 8 ? "on the beat" : `${Math.round(Math.abs(s.meanMs))} ms ${s.meanMs > 0 ? "behind" : "ahead of"} the beat`;
    lines.push(`Timing: ${mean} on average, spread ${Math.round(s.sdMs ?? 0)} ms.`);
    const seen = s.positions.filter((p) => p.n >= 3);
    const late = seen.reduce<typeof seen[number] | undefined>((a, p) => (!a || p.meanMs > a.meanMs ? p : a), undefined);
    const early = seen.reduce<typeof seen[number] | undefined>((a, p) => (!a || p.meanMs < a.meanMs ? p : a), undefined);
    const notable = [late && late.meanMs >= 15 ? `most behind on ${late.label} (${signed(late.meanMs)})` : "", early && early.meanMs <= -15 ? `most ahead on ${early.label} (${signed(early.meanMs)})` : ""].filter(Boolean);
    if (notable.length) lines.push(`By beat: ${notable.join(", ")}.`);
  }
  if (s.offGrid) lines.push(`${s.offGrid} ${s.offGrid === 1 ? "note was" : "notes were"} too far from the beat to be timed.`);
  if (s.swing !== undefined) lines.push(`You play the offbeat eighth at ${s.swing.toFixed(2)} of the beat; the band plays it at ${bandSwing.toFixed(2)}.`);
  if (s.pitched > 0) {
    lines.push(
      `Over the chords: ${percent(s.chord)} chord tones, ${percent(s.tension)} tensions, ${percent(s.scale)} other scale tones, ${percent(s.avoid)} avoid notes, ${percent(s.outside)} outside.`,
    );
    if (s.strong !== undefined) lines.push(`On strong beats ${percent(s.strong)} are chord tones.`);
    lines.push(`Range ${noteName(s.low!)} to ${noteName(s.high!)}.`);
  }
  return lines;
}

/** One line of the history of takes. */
export function historyLine(date: string, s: TakeSummary): string {
  const timing = s.meanMs === undefined ? "no timing" : signed(s.meanMs);
  const spread = s.sdMs === undefined ? "" : ` ±${Math.round(s.sdMs)}`;
  return `${date} · ${s.notes} notes · timing ${timing}${spread} · chord tones ${s.chord === undefined ? "–" : percent(s.chord)}`;
}

/** The mark under the chords of a bar: the timing and how many notes were chord tones or tensions. */
export function barMark(b: BarStat): { text: string; share: number } | undefined {
  if (b.notes === 0) return undefined;
  const good = b.pitched ? (b.chord + b.tension) / b.pitched : 0;
  const timing = b.meanMs === undefined ? "" : signed(b.meanMs);
  const avoid = b.avoid ? ` · ${b.avoid}× avoid` : "";
  return { text: `${timing}${avoid}`.replace(/^ · /, ""), share: good };
}
