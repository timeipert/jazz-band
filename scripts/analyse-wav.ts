// Analyses a WAV recording with the live tracker and the offline analysis and prints the notes.
//
//   npm run analyse -- take.wav [--from 3.5] [--to 12] [--live] [--frames] [--json out.json]
//
// - `--from`/`--to`: seconds of the file to look at (default: all).
// - `--live`: also list the notes of the live tracker next to the offline ones.
// - `--frames`: print every frame (level, pitch, attack), for tuning.
// - `--json`: write the notes (and frames) to a file.
// A file `take.take.json` next to the WAV file (the page writes both with "Save sound and analysis")
// holds the chart, tempo and the song beat of every block of the recording: the script then also
// judges the notes against the chords and the beats, as the page does, lists the verdict of every
// note with its sureness, and looks for the shift of the whole take against the band.
// A file `take.truth.txt` next to the WAV file, one line per note as `seconds midi`, is compared
// with the result (the notes that were meant, written by hand or by a script).

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { decodeWav } from "../src/audio/wav";
import { Recorder } from "../src/audio/recorder";
import { analyse, noteName } from "../src/engine/heard";
import { analyseOfflineDetailed } from "../src/engine/offline";
import { analyseTake, estimateOffset, judgeNotes, moreFeedback, snapshotTimeline } from "../src/engine/analysis";
import type { TakeNote } from "../src/engine/analysis";
import { describeTake } from "../src/ui/take";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const file = args.find((a) => a.endsWith(".wav"));
if (!file) {
  console.error("Usage: npm run analyse -- take.wav [--from s] [--to s] [--live] [--frames] [--json out.json]");
  process.exit(1);
}

const { rate, samples: all } = decodeWav(new Uint8Array(readFileSync(file)));
const from = Math.max(0, Math.floor(Number(value("--from") ?? 0) * rate));
const to = Math.min(all.length, Math.floor(Number(value("--to") ?? all.length / rate) * rate));
const samples = all.subarray(from, to);
const offset = from / rate;
const peak = samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

const started = performance.now();
const result = await analyseOfflineDetailed(samples, rate, { start: offset });
const took = Math.round(performance.now() - started);
console.log(`${file}: ${(samples.length / rate).toFixed(1)} s at ${rate} Hz, peak ${(20 * Math.log10(peak || 1e-9)).toFixed(1)} dB, gate ${result.gateDb.toFixed(1)} dB, analysed in ${took} ms`);

const live = flag("--live") ? analyse(samples, rate, offset) : [];
const name = (m?: number) => (m === undefined ? "hit" : noteName(m, true));
console.log(`\nOffline: ${result.notes.length} notes${flag("--live") ? `, live tracker: ${live.length}` : ""}`);
console.log("   time   length  note");
for (const n of result.notes) console.log(`${n.time.toFixed(3).padStart(8)} ${((n.end - n.time) * 1000).toFixed(0).padStart(5)} ms  ${name(n.midi).padEnd(8)} v${n.velocity}`);
if (live.length) {
  console.log("\nLive tracker:");
  for (const n of live) console.log(`${n.time.toFixed(3).padStart(8)} ${((n.end - n.time) * 1000).toFixed(0).padStart(5)} ms  ${name(n.midi).padEnd(8)} v${n.velocity}`);
}
if (flag("--frames")) {
  console.log("\n   time     dB   midi  clarity  attack");
  for (const f of result.frames) console.log(`${f.time.toFixed(3).padStart(8)} ${f.db.toFixed(1).padStart(6)} ${(f.midi?.toFixed(1) ?? "-").padStart(6)} ${f.clarity.toFixed(2).padStart(7)} ${f.attack.toFixed(1).padStart(7)}`);
}

const truthFile = file.replace(/\.wav$/, ".truth.txt");
if (existsSync(truthFile)) {
  const truth = readFileSync(truthFile, "utf8")
    .split("\n")
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((p) => p.length >= 2 && p.every((x) => !Number.isNaN(x)))
    .map(([time, midi]) => ({ time, midi }));
  const score = (notes: { time: number; midi?: number }[]) => {
    let found = 0;
    let right = 0;
    for (const t of truth) {
      const near = notes.filter((n) => n.midi !== undefined && Math.abs(n.time - t.time) < 0.06).sort((a, b) => Math.abs(a.time - t.time) - Math.abs(b.time - t.time))[0];
      if (near) found++;
      if (near && Math.abs(near.midi! - t.midi) < 0.5) right++;
    }
    return `${found}/${truth.length} found in time, ${right} with the right pitch, ${notes.length - found} extra`;
  };
  console.log(`\nAgainst ${truthFile}:\n  offline: ${score(result.notes)}${live.length ? `\n  live:    ${score(live)}` : ""}`);
}

const json = value("--json");
if (json) writeFileSync(json, JSON.stringify({ file, rate, gateDb: result.gateDb, notes: result.notes, live, frames: flag("--frames") ? result.frames : undefined }, null, 1));

// With the analysis file of the page: judge against the chart.
const sidecar = file.replace(/\.wav$/, ".take.json");
if (existsSync(sidecar)) {
  const meta = JSON.parse(readFileSync(sidecar, "utf8"));
  const rec = Recorder.fromStored({ rate, samples: Int16Array.from(all, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767)), anchors: Float64Array.from(meta.anchors) });
  const full = await analyseOfflineDetailed(all, rate);
  const notes: TakeNote[] = full.notes.flatMap((n) => {
    const from = rec.beatOf(Math.round(n.time * rate));
    const to = rec.beatOf(Math.min(rec.length - 1, Math.round(n.end * rate)));
    return from === undefined || to === undefined ? [] : [{ from, to, midi: n.midi, velocity: n.velocity, sure: n.sure, timeSd: n.timeSd }];
  });
  const timeline = snapshotTimeline(meta.bars);
  const guess = estimateOffset(notes, timeline, meta.tempo, meta.swing);
  const shift = Number(value("--shift") ?? guess?.ms ?? 0);
  const moved = notes.map((n) => ({ ...n, from: n.from - (shift * meta.tempo) / 60000, to: n.to - (shift * meta.tempo) / 60000 }));
  const judged = judgeNotes(moved, timeline, meta.tempo, meta.swing);
  console.log(`\nJudged against ${meta.piece}, ${meta.tempo} bpm, swing ${meta.swing}: ${judged.length} notes, ${judged.filter((n) => n.uncertain).length} uncertain, ${judged.filter((n) => n.problem).length} marked.`);
  console.log(`Latency taken off while recording: ${meta.latencyMs ?? "?"} ms; shift stored with the take: ${meta.shiftMs ?? 0} ms; shift found now: ${guess ? `${guess.ms} ms (strength ${guess.strength.toFixed(2)}, ${guess.notes} notes)` : "none"}; shift used: ${shift} ms (change with --shift).`);
  for (const line of describeTake(analyseTake(moved, timeline, meta.tempo, meta.swing), meta.swing)) console.log(`  - ${line}`);
  for (const line of moreFeedback(judged, meta.bars, meta.tempo)) console.log(`  - ${line}`);
  console.log("\n  beat   bar chord    note     sure  timing    kind     flags");
  for (const n of judged) {
    const bar = meta.bars.find((b: { start: number; beats: number }) => n.from >= b.start && n.from < b.start + b.beats);
    const flags = [n.uncertain ? "UNSURE" : "", n.timing ?? "", n.problem ? "MARKED" : ""].filter(Boolean).join(" ");
    console.log(
      `${n.from.toFixed(2).padStart(7)} ${String(bar?.formBar ?? "-").padStart(4)} ${(n.chord ?? "").padEnd(8)} ${name(n.midi).padEnd(8)} ${(n.sure ?? 1).toFixed(2)} ${(n.ms !== undefined ? `${n.ms > 0 ? "+" : ""}${Math.round(n.ms)} ms` : "-").padStart(8)}  ${(n.kind ?? "-").padEnd(8)} ${flags}`,
    );
  }
}
