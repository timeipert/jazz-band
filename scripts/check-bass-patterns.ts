// Checks the built-in bass patterns against chords: every note of a pattern is resolved over chords of each
// quality and judged by a simple rule of harmony.
//
//   bad       the note is neither a chord tone nor in the chord's scale, and does not lead by a semitone into a chord tone
//   tension   the note is in the scale but not a chord tone, and it is long or on a beat (a tension that a player
//             would not hold there)
//
// Run: npx vite-node scripts/check-bass-patterns.ts

import { BASS_PATTERNS, cycleNotes, resolveDegreeMidi } from "../src/engine/bassPatterns";
import { judgeNote } from "../src/engine/bassFit";
import { chordScale, chordTones, parseChord } from "../src/engine/chords";

const CHORDS = ["Cmaj7", "C7", "Cm7", "Cm7b5", "Cdim7", "C6", "G7sus", "Cmmaj7"];
const only = process.argv[2];

let totalBad = 0;
let totalTension = 0;
let totalNotes = 0;
console.log(`${"pattern".padEnd(34)}${CHORDS.map((c) => c.padStart(9)).join("")}   (bad/tension)`);
for (const p of BASS_PATTERNS) {
  if (only && !p.id.includes(only)) continue;
  const notes = cycleNotes(p).filter((n) => n.degree !== "x");
  const cells = CHORDS.map((symbol) => {
    const chord = parseChord(symbol);
    let bad = 0;
    let tension = 0;
    notes.forEach((n, i) => {
      const next = notes[(i + 1) % notes.length];
      const midi = (x: typeof n) => resolveDegreeMidi(x.degree, chord, x.octave ?? 0, 28, 50, 38) + (x.shift ?? 0);
      const verdict = judgeNote({
        pc: (midi(n) - chord.root + 120) % 12,
        nextPc: (midi(next) - chord.root + 120) % 12,
        semitonesToNext: midi(next) - midi(n),
        gapSteps: (next.pos - (n.pos + n.len) + cycleNotes(p).length * 0 + p.bars * p.stepsPerBar) % (p.bars * p.stepsPerBar),
        beats: n.len * (4 / p.stepsPerBar),
        onBeat: n.pos % (p.stepsPerBar / 4) === 0 || !!n.accent,
        tones: chordTones(chord),
        scale: chordScale(chord),
      });
      if (verdict === "bad") bad++;
      if (verdict === "tension") tension++;
      totalNotes++;
    });
    totalBad += bad;
    totalTension += tension;
    return `${bad}/${tension}`.padStart(9);
  });
  console.log(`${p.id.padEnd(34)}${cells.join("")}   of ${notes.length}`);
}
console.log(`\nbad ${totalBad}, tension ${totalTension}, notes judged ${totalNotes}`);
