// Judges the bass that the engine really plays: every note of the pattern-based styles over the chord that
// sounds at that moment, with the rule of bassFit.ts. Compares the riffs as written (detail 1, phrasing off)
// with the full variation (ornaments and phrasing), per style.
//
// Run: npx vite-node scripts/check-bass-output.ts

import { perform } from "../src/engine/arrange";
import { judgeNote } from "../src/engine/bassFit";
import { defaultBassPatternSettings } from "../src/engine/bassPatterns";
import { chordScale, chordTones } from "../src/engine/chords";
import { defaultArrangement, SCHEMES } from "../src/songs";

const STYLES = ["funk", "bossa", "samba", "afro", "halftime", "ballad"] as const;

function measure(style: (typeof STYLES)[number], mode: "written" | "varied") {
  let bad = 0;
  let tension = 0;
  let total = 0;
  const examples: string[] = [];
  for (const scheme of SCHEMES) {
    const base = defaultArrangement(scheme);
    const arrangement = {
      ...base,
      choruses: [0, 1, 2].map(() => ({ ...base.choruses[0], bass: style, drums: style, comp: style, intensity: "high" as const, ornaments: "lots" as const })),
    };
    for (const seed of [1, 2]) {
      const settings = defaultBassPatternSettings();
      if (mode === "written") {
        settings.phrasing = "off";
        settings.ornaments.detail = 1;
      }
      const perf = perform(scheme, arrangement, seed, { bassPatterns: settings });
      const notes = perf.events.filter((e) => e.instrument === "bass" && e.midi !== undefined && e.beat >= perf.songStart && e.tag !== "skip" && e.art !== "ghost" && e.art !== "dead");
      notes.sort((a, b) => a.beat - b.beat);
      notes.forEach((e, i) => {
        const chord = perf.timeline.chordAt(e.beat - perf.songStart);
        const next = notes[i + 1] ?? e;
        const nextChord = perf.timeline.chordAt(next.beat - perf.songStart);
        const rel = (m: number, c: typeof chord) => (((m - c.root) % 12) + 12) % 12;
        const gap = (next.beat - (e.beat + e.duration)) / 0.25;
        const verdict = judgeNote({
          pc: rel(e.midi!, chord),
          // The next note is judged against the chord of its own moment; a root of a new chord is a chord tone there.
          nextPc: rel(next.midi!, chord),
          semitonesToNext: next.midi! - e.midi!,
          gapSteps: Math.max(0, Math.round(gap)),
          beats: e.duration,
          onBeat: Math.abs(e.beat - Math.round(e.beat)) < 1e-6,
          tones: chordTones(chord).concat(nextChord !== chord && Math.abs(next.midi! - e.midi!) === 1 ? [rel(next.midi!, chord)] : []),
          scale: chordScale(chord),
        });
        total++;
        if (verdict === "bad") {
          bad++;
          if (examples.length < 6) examples.push(`${scheme.title} ${chord.symbol} b${(e.beat - perf.songStart).toFixed(2)} pc${rel(e.midi!, chord)} d${e.duration.toFixed(2)} ${e.tag ?? ""}`);
        }
        if (verdict === "tension") tension++;
      });
    }
  }
  return { bad, tension, total, examples };
}

console.log("style      mode      notes   bad%  tension%");
for (const style of STYLES) {
  for (const mode of ["written", "varied"] as const) {
    const r = measure(style, mode);
    const pct = (n: number) => ((100 * n) / Math.max(1, r.total)).toFixed(1).padStart(5);
    console.log(`${style.padEnd(10)} ${mode.padEnd(8)} ${String(r.total).padStart(6)} ${pct(r.bad)}  ${pct(r.tension)}`);
    if (process.argv[2] === "-v") for (const e of r.examples) console.log("      ", e);
  }
}
