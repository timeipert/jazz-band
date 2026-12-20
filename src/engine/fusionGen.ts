// Procedural Neo-Soul / Modern Alto-Sax Fusion line generator (Casey Benjamin inspired).
// Builds original, playable 4-bar phrases voice-led across real Neo-Soul / Fusion
// chord progressions featuring half-step pentatonic siding (outside -> inside resolution),
// m9/m11/#11 upper-structure sweeps, sax breath gaps, and wide G/C-string intervals.

import { PITCH_NAMES } from "./melodicMinor";
import { buildChordSlots } from "./transitionPatterns";
import type { SoloNote, SoloPhrase } from "./transcriptions";

export type FusionFlavor = "siding" | "m11-sweep" | "breath-pocket" | "wide-leaps";
export type FusionProgressionId = "neo-soul" | "backdoor-soul" | "modal-shift" | "funk-pocket";

export const FUSION_FLAVORS: readonly { id: FusionFlavor; label: string; desc: string }[] = [
  { id: "siding", label: "Pentatonic Siding", desc: "Slips +1 st outside in bar 2, then resolves by half-step into bar 3's chord" },
  { id: "m11-sweep", label: "9th / #11 Sweeps", desc: "Upper-structure arpeggio stacks voice-led across every chord change" },
  { id: "breath-pocket", label: "Sax Breath Pocket", desc: "Syncopated off-beats resolving across barlines with genuine silence" },
  { id: "wide-leaps", label: "Wide Fusion Leaps", desc: "4ths, 7ths & octaves pivoting smoothly into incoming guide tones" },
];

export const FUSION_PROGRESSIONS: readonly { id: FusionProgressionId; label: string; desc: string }[] = [
  { id: "neo-soul", label: "Neo-Soul (i9→♭VI→iv→Valt)", desc: "Lush minor → Lydian ♭VImaj7#11 → iv9 → V7alt turnaround" },
  { id: "backdoor-soul", label: "Backdoor Soul", desc: "i9 → iv9 / ♭VII7#11 → ♭IIImaj9 → V7alt" },
  { id: "modal-shift", label: "Chromatic Planing", desc: "Minor-3rd modal shift i9 → ♭iii9 → ♭IImaj7#11 → V7alt" },
  { id: "funk-pocket", label: "Dorian Funk → Valt", desc: "i9 → IV13 → i9 → ♭VI7#11 / V7alt" },
];

const ASCII_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

/** Simple deterministic PRNG (mulberry32) so generated lines are reproducible & testable. */
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildFusionProgressionForm(rootPc: number, prog: FusionProgressionId = "neo-soul"): string[][] {
  const r = ((rootPc % 12) + 12) % 12;
  const ch = (semi: number, suffix: string) => `${ASCII_ROOTS[(r + semi + 120) % 12]}${suffix}`;
  switch (prog) {
    case "backdoor-soul":
      return [[ch(0, "m9")], [ch(5, "m9"), ch(10, "7#11")], [ch(3, "maj9")], [ch(7, "7alt")]];
    case "modal-shift":
      return [[ch(0, "m9")], [ch(3, "m9")], [ch(1, "maj7#11")], [ch(7, "7alt")]];
    case "funk-pocket":
      return [[ch(0, "m9")], [ch(5, "13")], [ch(0, "m9")], [ch(8, "7#11"), ch(7, "7alt")]];
    case "neo-soul":
    default:
      return [[ch(0, "m9")], [ch(8, "maj7#11")], [ch(5, "m9")], [ch(7, "7alt")]];
  }
}

export interface FusionGenOptions {
  rootPc: number;
  flavor: FusionFlavor;
  seed: number;
  progression?: FusionProgressionId;
  /** Octave shift in semitones (-12 = deep bass, 0 = mid, +12 = alto sax range on high C-string). */
  octaveShift?: number;
}

/** Picks the MIDI note in [lo, hi] matching one of `pcs` closest to `near`. */
function closestPitch(near: number, pcs: readonly number[], lo = 46, hi = 74, avoidExact = false): number {
  const set = new Set(pcs.map((p) => ((p % 12) + 12) % 12));
  let best = near;
  let bestCost = Infinity;
  for (let m = lo; m <= hi; m++) {
    if (!set.has(m % 12)) continue;
    const dist = Math.abs(m - near);
    const cost = dist + (avoidExact && dist === 0 ? 2.2 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = m;
    }
  }
  return best;
}

/** Builds an ascending pitch ladder in [lo, hi] from `pcs`. */
function pitchLadder(pcs: readonly number[], lo = 46, hi = 74): number[] {
  const set = new Set(pcs.map((p) => ((p % 12) + 12) % 12));
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) if (set.has(m % 12)) out.push(m);
  return out;
}

/**
 * Generates an original 4-bar Neo-Soul / Fusion sax-style solo phrase
 * voice-led across real 4-bar chord transitions in `rootPc`.
 */
export function generateFusionLine(opts: FusionGenOptions): SoloPhrase {
  const r = ((opts.rootPc % 12) + 12) % 12;
  const shift = opts.octaveShift ?? 0;
  const prog = opts.progression ?? "neo-soul";
  const rng = makeRng(opts.seed);
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rng() * arr.length)];

  const form = buildFusionProgressionForm(r, prog);
  const slots = buildChordSlots(form, 1);
  const chords = form.map((b) => b.join(" / "));
  const rootName = PITCH_NAMES[r];

  const notes: SoloNote[] = [];
  let cursor = 55 + (r % 6);

  const slotAt = (bar: number, beat: number) => {
    const inBar = slots.filter((s) => s.bar === bar);
    return (inBar.length > 1 && beat >= 2 ? inBar[1] : inBar[0]) ?? slots[0];
  };

  const push = (bar: number, beat: number, dur: number, rawMidi: number) => {
    const s = slotAt(bar, beat);
    const midi = Math.max(23, Math.min(86, rawMidi + shift));
    notes.push({ bar, beat, dur, midi, chord: s.symbol });
    cursor = rawMidi;
  };

  // Pentatonic subset of a chord's 7-note scale: degrees [0, 2, 3, 4, 6] (minor/dominant pentatonic colors)
  const pentOf = (s: ReturnType<typeof slotAt>) => [s.scalePcs[0], s.scalePcs[2], s.scalePcs[3], s.scalePcs[4], s.scalePcs[6]];
  // Lush upper-structure extensions: [3rd, 5th, 7th, 9th, 11/#11]
  const upperOf = (s: ReturnType<typeof slotAt>) => [s.chordPcs[1], s.chordPcs[2], s.chordPcs[3], s.scalePcs[1], s.scalePcs[3]];

  if (opts.flavor === "siding") {
    // Bar 1: clean inside pentatonic cell over chord 1
    const s1 = slotAt(1, 0);
    const lad1 = pitchLadder(pentOf(s1));
    const i1 = Math.max(1, Math.min(lad1.length - 5, pick([2, 3, 4])));
    push(1, 0.5, 0.5, lad1[i1]);
    push(1, 1.0, 0.5, lad1[i1 + 1]);
    push(1, 1.5, 0.5, lad1[i1 + 2]);
    push(1, 2.0, 1.0, lad1[i1 + 3]);
    push(1, 3.5, 0.5, lad1[i1 + 2] + 1); // chromatic slip into outside bar 2!

    // Bar 2: +1 semitone OUTSIDE pentatonic siding against bar 2's harmony!
    const s2 = slotAt(2, 0);
    const outPcs = pentOf(s2).map((p) => (p + 1) % 12);
    const ladOut = pitchLadder(outPcs);
    const io = Math.max(1, Math.min(ladOut.length - 4, pick([2, 3, 4])));
    push(2, 0.0, 0.5, ladOut[io]);
    push(2, 0.5, 0.5, ladOut[io + 1]);
    push(2, 1.0, 0.5, ladOut[io + 2]);
    push(2, 1.5, 0.5, ladOut[io + 1]);
    push(2, 2.0, 0.5, ladOut[io]);
    // Beat 3.5: half-step lead directly into Bar 3's incoming guide/9th tone!
    const s3 = slotAt(3, 0);
    const bar3Target = closestPitch(cursor, [s3.chordPcs[1], s3.chordPcs[3], s3.scalePcs[1]]);
    push(2, 3.5, 0.5, bar3Target + 1);

    // Bar 3: snap back INSIDE onto Bar 3's target chord tone, then glide down its scale!
    const lad3 = pitchLadder(s3.scalePcs);
    const i3 = Math.max(3, lad3.indexOf(bar3Target) >= 0 ? lad3.indexOf(bar3Target) : 5);
    push(3, 0.0, 1.0, bar3Target);
    push(3, 1.5, 0.5, lad3[Math.max(0, i3 - 1)]);
    push(3, 2.0, 0.5, lad3[Math.max(0, i3 - 2)]);
    push(3, 2.5, 0.5, lad3[Math.max(0, i3 - 3)]);
    push(3, 3.0, 1.0, closestPitch(lad3[Math.max(0, i3 - 3)], [s3.chordPcs[1], s3.chordPcs[3]]));

    // Bar 4: altered/turnaround tension resolving back toward Bar 1's home chord!
    const s4 = slotAt(4, 2);
    const g4 = closestPitch(cursor, [s4.chordPcs[1], s4.chordPcs[3]]);
    const tension4 = closestPitch(g4 + pick([2, 3]), [s4.scalePcs[1], s4.scalePcs[5]]); // b9/#9 or b13
    const homeTarget = closestPitch(tension4, [s1.chordPcs[1], s1.scalePcs[1]]);
    push(4, 0.5, 0.5, g4);
    push(4, 1.0, 0.5, tension4);
    push(4, 1.5, 1.0, closestPitch(tension4 - 2, s4.scalePcs, 46, 74, true));
    push(4, 3.0, 1.0, homeTarget + (tension4 >= homeTarget ? 1 : -1));
  } else if (opts.flavor === "m11-sweep") {
    // Upper-structure 9th/11th/#11 sweeps tailored to EACH bar's chord and voice-led across barlines!
    for (let bar = 1; bar <= 4; bar++) {
      const sA = slotAt(bar, 0);
      const sB = slotAt(bar, 2);
      const ladA = pitchLadder(upperOf(sA));
      const start = Math.max(0, Math.min(ladA.length - 6, pick([1, 2])));

      if (bar % 2 === 1) {
        // Ascending upper-structure sweep + hold on top color tone
        for (let k = 0; k < 5; k++) {
          push(bar, k * 0.5, 0.5, ladA[start + k]);
        }
        const top = closestPitch(ladA[start + 4] + 2, upperOf(sB));
        push(bar, 2.5, 1.5, top);
      } else {
        // Voice-lead by step from previous bar's peak, then cascade down in 3rds/4ths with air
        const entry = closestPitch(cursor, [sA.chordPcs[1], sA.chordPcs[3], sA.scalePcs[1]], 48, 74, true);
        const ladB = pitchLadder(upperOf(sB));
        const hi = Math.max(3, Math.min(ladB.length - 1, ladB.findIndex((m) => m >= entry)));
        push(bar, 0.0, 1.0, entry);
        push(bar, 1.5, 0.5, ladB[hi - 1]);
        push(bar, 2.0, 0.5, ladB[hi - 3]);
        push(bar, 2.5, 1.0, ladB[hi - 2]);
      }
    }
  } else if (opts.flavor === "breath-pocket") {
    // Sparse sax phrasing: phrases start late and resolve OVER the barline onto the new chord's guide tones!
    const s1 = slotAt(1, 0);
    const s2 = slotAt(2, 0);
    const s3 = slotAt(3, 0);
    const s4 = slotAt(4, 2);

    const g1 = closestPitch(56 + pick([0, 3]), [s1.chordPcs[1], s1.chordPcs[3]]);
    push(1, 0.5, 0.5, g1);
    push(1, 1.5, 1.0, closestPitch(g1 + 3, upperOf(s1), 48, 74, true));
    // Breath, then beat 3.5 pickup into Bar 2!
    const g2 = closestPitch(cursor, [s2.chordPcs[1], s2.chordPcs[3], s2.scalePcs[3]]);
    push(1, 3.5, 0.5, g2 + 1);

    // Bar 2: land on new chord, answer phrase, rest
    push(2, 0.0, 1.5, g2);
    push(2, 2.0, 0.5, closestPitch(g2 + 3, s2.scalePcs, 48, 74, true));
    push(2, 2.5, 1.0, closestPitch(g2 - 2, [s2.chordPcs[1], s2.chordPcs[3]]));

    // Bar 3: syncopated motif on chord 3 leading into Bar 4's V7alt
    const g3 = closestPitch(cursor, [s3.chordPcs[1], s3.scalePcs[1]]);
    push(3, 1.0, 0.5, g3);
    push(3, 1.5, 1.0, closestPitch(g3 + 4, upperOf(s3), 48, 74, true));
    const g4 = closestPitch(cursor, [s4.chordPcs[1], s4.chordPcs[3]]);
    push(3, 3.5, 0.5, g4 - 1);

    // Bar 4: land on V7alt guide tone, hit altered color, leave space
    push(4, 0.0, 1.0, g4);
    push(4, 1.5, 0.5, closestPitch(g4 + 3, [s4.scalePcs[1], s4.scalePcs[5]]));
    push(4, 2.0, 1.5, closestPitch(g4 - 1, s4.chordPcs));
  } else {
    // Wide Fusion Leaps: wide 4ths/7ths inside each bar, connected by 1-2 semitone voice-leading across barlines!
    const intervalChoices = [5, 7, 10];
    for (let bar = 1; bar <= 4; bar++) {
      const sA = slotAt(bar, 0);
      const sB = slotAt(bar, 2);
      // Smooth step pivot across the barline into the incoming chord's guide/color tone!
      const entry = closestPitch(cursor, [sA.chordPcs[1], sA.chordPcs[3], sA.scalePcs[1]], 46, 72, bar > 1);
      const leap = pick(intervalChoices);
      const high = closestPitch(entry + leap, sA.scalePcs, 48, 74, true);
      const mid = closestPitch(high - 4, [sB.chordPcs[1], sB.chordPcs[3], sB.scalePcs[3]], 46, 72, true);

      if (bar % 2 === 1) {
        push(bar, 0.0, 0.5, entry);
        push(bar, 0.5, 0.5, high);
        push(bar, 1.5, 1.0, mid);
        push(bar, 3.0, 1.0, closestPitch(mid + 5, upperOf(sB), 48, 74, true));
      } else {
        push(bar, 0.0, 1.0, entry);
        push(bar, 1.5, 0.5, closestPitch(entry - leap, sA.scalePcs, 46, 70, true));
        push(bar, 2.0, 0.5, high);
        push(bar, 2.5, 1.5, mid);
      }
    }
  }

  const flavorMeta = FUSION_FLAVORS.find((f) => f.id === opts.flavor) ?? FUSION_FLAVORS[0];
  const progMeta = FUSION_PROGRESSIONS.find((p) => p.id === prog) ?? FUSION_PROGRESSIONS[0];
  return {
    id: `fusion:${opts.flavor}:${prog}:${r}:${opts.seed}:${shift}`,
    title: `${rootName} ${flavorMeta.label} (${progMeta.label}) #${(opts.seed % 99) + 1}`,
    barStart: 1,
    barEnd: 4,
    chords,
    focus: `${flavorMeta.desc} · Changes: ${chords.join(" → ")}`,
    notes,
  };
}
