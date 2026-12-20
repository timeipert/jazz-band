// Melodic Minor & Modern Fusion (Hadrien Feraud style) Scales Lab engine.
// Generates voice-led patterns and anti-scale motifs across real jazz/fusion
// chord transitions ("Akkordübergänge"), plus optional static modal vamps.

import { buildChordSlots, buildTransitionExercise } from "./transitionPatterns";
import type { TransitionPatternKind } from "./transitionPatterns";
import type { SoloNote, SoloPhrase } from "./transcriptions";

export const PITCH_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"] as const;
const ASCII_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

export type ScalePatternKind =
  | "guideTones"
  | "enclosure"
  | "triadPair"
  | "fourths"
  | "thirds"
  | "digital1235"
  | "scale"
  | "motif";

export type LabProgressionId = "cadence" | "major-251" | "minor-251" | "tritone-sub" | "backdoor" | "vamp";

export interface MelodicMinorMode {
  id: string;
  degree: string;
  name: string;
  /** Semitone offsets from the mode root (ascending 7-note scale). */
  intervals: number[];
  /** Typical chord colors this mode fits over. */
  chords: string;
  /** ASCII chord symbol suffix for this mode's primary chord. */
  vampSuffix: string;
  /** Semitone offset from mode root to parent Melodic Minor root (e.g. Altered = +1). */
  parentOffset: number;
  /** Short mnemonic for the parent scale shortcut. */
  parentHint: string;
  /** Two scale-degree indices (0-based) whose triads form a signature triad pair. */
  triadPairDegrees: [number, number];
  /** Practical modern fusion / Hadrien Feraud style cue. */
  tip: string;
}

export const MELODIC_MINOR_MODES: readonly MelodicMinorMode[] = [
  {
    id: "mel-minor",
    degree: "I",
    name: "Melodic Minor",
    intervals: [0, 2, 3, 5, 7, 9, 11],
    chords: "mMaj7, m6/9",
    vampSuffix: "mMaj7",
    parentOffset: 0,
    parentHint: "Root Melodic Minor",
    triadPairDegrees: [3, 4], // IV + V major triads
    tip: "Emphasize ♮7 and ♮6 against the ♭3, then voice-lead smoothly into iv9 and V7alt.",
  },
  {
    id: "dorian-b2",
    degree: "II",
    name: "Dorian ♭2 (Phrygian ♮6)",
    intervals: [0, 1, 3, 5, 7, 9, 10],
    chords: "7♭9sus, m7♭9",
    vampSuffix: "7b9sus",
    parentOffset: 10, // whole step below
    parentHint: "Mel. Minor a whole step below",
    triadPairDegrees: [2, 3],
    tip: "Lean on ♭9 + sus4 + 13 tension, then resolve the guide tones into V7alt → i.",
  },
  {
    id: "lydian-aug",
    degree: "III",
    name: "Lydian Augmented",
    intervals: [0, 2, 4, 6, 8, 9, 11],
    chords: "Maj7#5, Maj7#11#5",
    vampSuffix: "maj7#5",
    parentOffset: 9, // minor 3rd below
    parentHint: "Mel. Minor a minor 3rd below",
    triadPairDegrees: [0, 1], // I+ and II major
    tip: "Let #5 glide down by half-step to ♮5 on Maj9#11, then pivot through the backdoor cadence.",
  },
  {
    id: "lydian-dom",
    degree: "IV",
    name: "Lydian Dominant",
    intervals: [0, 2, 4, 6, 7, 9, 10],
    chords: "7#11, tritone & backdoor V7",
    vampSuffix: "7#11",
    parentOffset: 7, // fifth above
    parentHint: "Mel. Minor a 5th up",
    triadPairDegrees: [0, 1], // I + II major triads
    tip: "Signature Feraud sound: alternate I + II major triads on 7#11, then resolve #11 into the target major 3rd/5th.",
  },
  {
    id: "mixo-b6",
    degree: "V",
    name: "Mixolydian ♭6",
    intervals: [0, 2, 4, 5, 7, 8, 10],
    chords: "7♭13, V7 → minor",
    vampSuffix: "7b13",
    parentOffset: 5, // fourth above
    parentHint: "Mel. Minor a 4th up",
    triadPairDegrees: [0, 3],
    tip: "Bridge major 3rd (4) and minor ♭13 (8) on V7♭13, then resolve 3rd → tonic and ♭13 → 5th of minor i.",
  },
  {
    id: "locrian-n2",
    degree: "VI",
    name: "Locrian ♮2 (Half-Dim.)",
    intervals: [0, 2, 3, 5, 6, 8, 10],
    chords: "m7♭5, minor iiø7",
    vampSuffix: "m7b5",
    parentOffset: 3, // minor 3rd above
    parentHint: "Mel. Minor a minor 3rd up",
    triadPairDegrees: [2, 3],
    tip: "Highlight the lush ♮9 on iiø7, then step down ♭7 → 3rd into V7alt and resolve to i(mMaj7).",
  },
  {
    id: "altered",
    degree: "VII",
    name: "Altered (Super Locrian)",
    intervals: [0, 1, 3, 4, 6, 8, 10],
    chords: "7alt, V7♭9#9♭13 → I / i",
    vampSuffix: "7alt",
    parentOffset: 1, // half step above
    parentHint: "Mel. Minor a half-step up",
    triadPairDegrees: [1, 2],
    tip: "Altered needs resolution: weave ♭9/#9/#11/♭13 on V7alt and snap by half-step onto the 3rd, 5th or 9th of I.",
  },
];

export const SCALE_PATTERNS: readonly { id: ScalePatternKind; label: string }[] = [
  { id: "guideTones", label: "Guide-Tones (3↔7)" },
  { id: "enclosure", label: "Enclosures → Target" },
  { id: "triadPair", label: "Triad Pair" },
  { id: "fourths", label: "4ths (Quartal)" },
  { id: "thirds", label: "Voice-Led 3rds" },
  { id: "digital1235", label: "1–2–3–5 Pivot" },
  { id: "scale", label: "Continuous Scale" },
  { id: "motif", label: "Motif + Space" },
];

export const LAB_PROGRESSIONS: readonly { id: LabProgressionId; label: string; desc: string }[] = [
  { id: "cadence", label: "Mode Cadence", desc: "Signature 4-bar functional transition resolving this mode" },
  { id: "minor-251", label: "Minor iiø–Valt–i", desc: "Locrian ♮2 → Altered → Melodic Minor → IV7#11" },
  { id: "major-251", label: "Major ii–Valt–I", desc: "Dorian → Altered V7 → Lydian Maj9 → VI7alt" },
  { id: "tritone-sub", label: "Tritone Sub", desc: "ii9 → ♭II7#11 (Lydian Dom) → Imaj9 turnaround" },
  { id: "backdoor", label: "Backdoor ♭VII7", desc: "iv9 → ♭VII7#11 (Lydian Dom) → Imaj9 → VI7alt" },
  { id: "vamp", label: "1-Chord Vamp", desc: "Static 2-bar modal focus on a single chord" },
];

const pcName = (pc: number) => PITCH_NAMES[((pc % 12) + 12) % 12];
const asciiChord = (rootPc: number, suffix: string) => `${ASCII_ROOTS[((rootPc % 12) + 12) % 12]}${suffix}`;

/** Builds the 4-bar (or 2-bar vamp) chord progression for `mode` and `rootPc` under `progression`. */
export function buildLabProgressionForm(
  mode: MelodicMinorMode,
  rootPc: number,
  progression: LabProgressionId = "cadence",
): string[][] {
  const r = ((rootPc % 12) + 12) % 12;
  const ch = (semiOffset: number, suffix: string) => asciiChord(r + semiOffset, suffix);

  if (progression === "vamp") {
    const sym = ch(0, mode.vampSuffix);
    return [[sym], [sym]];
  }
  if (progression === "major-251") {
    // Centered on key `r`: ii9 | V7alt | Imaj9 | VI7alt
    return [[ch(2, "m9")], [ch(7, "7alt")], [ch(0, "maj9")], [ch(9, "7alt")]];
  }
  if (progression === "minor-251") {
    // Centered on minor key `r`: iiø7 | V7alt | imMaj7 | IV7#11
    return [[ch(2, "m7b5")], [ch(7, "7alt")], [ch(0, "mMaj7")], [ch(5, "7#11")]];
  }
  if (progression === "tritone-sub") {
    // Centered on key `r`: ii9 | bII7#11 | Imaj9#11 | VI7alt
    return [[ch(2, "m9")], [ch(1, "7#11")], [ch(0, "maj9#11")], [ch(9, "7alt")]];
  }
  if (progression === "backdoor") {
    // Centered on key `r`: iv9 | bVII7#11 | Imaj9 | VI7alt
    return [[ch(5, "m9")], [ch(10, "7#11")], [ch(0, "maj9")], [ch(9, "7alt")]];
  }

  // "cadence": puts `r` with `mode` in its true functional context AND resolves it across chord changes!
  switch (mode.id) {
    case "mel-minor":
      // CmMaj7 | Fm9 Bb7#11 | CmMaj7 | Dm7b5 G7alt
      return [[ch(0, "mMaj7")], [ch(5, "m9"), ch(10, "7#11")], [ch(0, "mMaj7")], [ch(2, "m7b5"), ch(7, "7alt")]];
    case "dorian-b2":
      // C7b9sus | F7alt | BbmMaj7 | Cm7b5 F7alt
      return [[ch(0, "7b9sus")], [ch(5, "7alt")], [ch(10, "mMaj7")], [ch(0, "m7b5"), ch(5, "7alt")]];
    case "lydian-aug":
      // Cmaj7#5 | Cmaj9#11 | Fm9 Bb7#11 | Cmaj7#5
      return [[ch(0, "maj7#5")], [ch(0, "maj9#11")], [ch(5, "m9"), ch(10, "7#11")], [ch(0, "maj7#5")]];
    case "lydian-dom":
      // Backdoor / tritone resolution featuring C7#11: Am9 | C7#11 | Dmaj9 | Bm7 E7alt (F# = #11 of C7 = 3rd of Dmaj9!)
      return [[ch(9, "m9")], [ch(0, "7#11")], [ch(2, "maj9")], [ch(11, "m7"), ch(4, "7alt")]];
    case "mixo-b6":
      // Gm7b5 | C7b13 | FmMaj7 | Fm69 (C7b13 resolving as V7b13 -> i in F minor)
      return [[ch(7, "m7b5")], [ch(0, "7b13")], [ch(5, "mMaj7")], [ch(5, "m69")]];
    case "locrian-n2":
      // Cm7b5 | F7alt | BbmMaj7 | Bbm69 (Cm7b5 as iiø7 -> V7alt -> i in Bb minor)
      return [[ch(0, "m7b5")], [ch(5, "7alt")], [ch(10, "mMaj7")], [ch(10, "m69")]];
    case "altered":
    default:
      // Gm7b5 | C7alt | FmMaj7 | Dm7b5 G7alt -> wait: Gm7b5 | C7alt | FmMaj7 | Fm69 (C7alt as V7alt -> i in F minor!)
      return [[ch(7, "m7b5")], [ch(0, "7alt")], [ch(5, "mMaj7")], [ch(5, "m69")]];
  }
}

/** Returns scale note names and parent-scale metadata for display. */
export function describeMode(mode: MelodicMinorMode, rootPc: number) {
  const r = ((rootPc % 12) + 12) % 12;
  const parentPc = (r + mode.parentOffset) % 12;
  const notes = mode.intervals.map((i) => pcName(r + i));

  const triadName = (deg: number) => {
    const t0 = mode.intervals[deg % 7];
    const t1 = mode.intervals[(deg + 2) % 7] + (deg + 2 >= 7 ? 12 : 0);
    const t2 = mode.intervals[(deg + 4) % 7] + (deg + 4 >= 7 ? 12 : 0);
    const i3 = t1 - t0;
    const i5 = t2 - t0;
    const qual = i3 === 4 && i5 === 7 ? "" : i3 === 3 && i5 === 7 ? "m" : i3 === 3 && i5 === 6 ? "°" : i3 === 4 && i5 === 8 ? "+" : "";
    return `${pcName(r + t0)}${qual}`;
  };

  return {
    rootName: pcName(r),
    parentScale: `${pcName(parentPc)} Melodic Minor`,
    notes,
    vampSymbol: asciiChord(r, mode.vampSuffix),
    triadPairLabel: `${triadName(mode.triadPairDegrees[0])} + ${triadName(mode.triadPairDegrees[1])}`,
  };
}

const PATTERN_MAP: Record<ScalePatternKind, TransitionPatternKind> = {
  guideTones: "guide-tones",
  enclosure: "enclosures",
  triadPair: "triad-pairs",
  fourths: "fourths",
  thirds: "thirds",
  digital1235: "digital-1235",
  scale: "scale-pivot",
  motif: "motif-chain",
};

/**
 * Generates a voice-led `SoloPhrase` demonstrating `pattern` on `mode` in `rootPc`
 * across real chord transitions (`progression`, defaulting to `"cadence"`).
 */
export function buildScaleExercise(
  mode: MelodicMinorMode,
  rootPc: number,
  pattern: ScalePatternKind,
  progression: LabProgressionId = "cadence",
): SoloPhrase {
  const r = ((rootPc % 12) + 12) % 12;
  const info = describeMode(mode, r);
  const form = buildLabProgressionForm(mode, r, progression);
  const label = SCALE_PATTERNS.find((p) => p.id === pattern)?.label ?? pattern;
  const progMeta = LAB_PROGRESSIONS.find((p) => p.id === progression) ?? LAB_PROGRESSIONS[0];

  const ex = buildTransitionExercise({
    id: `lab:${mode.id}:${r}:${pattern}:${progression}`,
    title: `${info.rootName} ${mode.name} — ${label} (${progMeta.label})`,
    form,
    pattern: PATTERN_MAP[pattern],
  });

  return {
    ...ex,
    focus: `${mode.parentHint} (${info.parentScale}) · Triad pair: ${info.triadPairLabel} · ${ex.focus ?? ""}`,
  };
}

export interface ImprovChallenge {
  id: string;
  title: string;
  rules: [string, string, string];
  tip: string;
}

export const IMPROV_CHALLENGES: readonly ImprovChallenge[] = [
  {
    id: "three-note-pocket",
    title: "3-Note Voice-Led Pocket",
    rules: ["Max 3 notes per chord", "Step 1–2 st at barline", "Leave beat 1 open"],
    tip: "Pick 3 colorful tones per chord and slide by half/whole-step when the harmony changes. Groove & space carry the line.",
  },
  {
    id: "breath-rule",
    title: "Breath Across Barlines",
    rules: ["Phrase across change", "Rest 2 beats after", "No continuous 8ths"],
    tip: "Start late in bar 1, resolve onto beat 1 of bar 2, then leave silence so the chord transition breathes.",
  },
  {
    id: "no-steps",
    title: "Wide Intervals → Step Pivot",
    rules: ["Leap 4ths/5ths inside", "Step 1–2 st into new chord", "Zero scale-box running"],
    tip: "Jump wide inside each chord, then connect into the next chord by the smallest possible half-step or whole-step.",
  },
  {
    id: "target-landing",
    title: "Enclosure Into Beat 1",
    rules: ["Target incoming 3rd/7th", "Chromatic ±1 pickup", "Hold target ≥ 1.5 beats"],
    tip: "Aim ahead: set up beat 1 of the next chord from beats 3–4 of the current bar, then let the target ring.",
  },
  {
    id: "one-string",
    title: "One-String Voice Leading",
    rules: ["Stay on 1 string (G/C)", "Hear the half-steps", "Slide into changes"],
    tip: "On a single string you physically see how close guide tones of different chords sit (often 1–2 frets apart!).",
  },
  {
    id: "motif-dev",
    title: "Motif A → A' (Adapted) → Resolve",
    rules: ["3-note rhythmic cell", "Adapt notes to new chord", "Keep exact rhythm"],
    tip: "Keep the exact rhythm & contour from bar 1, but morph the pitches to fit bar 2 and bar 3's harmony.",
  },
];

/**
 * Builds a sparse, syncopated 4-bar (or 2-bar vamp) motif illustrating `challenge`
 * voice-led across real chord transitions!
 */
export function buildChallengeMotif(
  challenge: ImprovChallenge,
  mode: MelodicMinorMode,
  rootPc: number,
  progression: LabProgressionId = "cadence",
): SoloPhrase {
  const r = ((rootPc % 12) + 12) % 12;
  const info = describeMode(mode, r);
  const form = buildLabProgressionForm(mode, r, progression);
  const slots = buildChordSlots(form, 1);

  const notes: SoloNote[] = [];
  let prev = 53 + (r % 7);

  const nearTone = (target: number, pcs: readonly number[]) => {
    let best = target;
    let bestDist = Infinity;
    for (let m = 46; m <= 70; m++) {
      if (!pcs.includes(((m % 12) + 12) % 12)) continue;
      const d = Math.abs(m - target) + (m === target ? 0.8 : 0);
      if (d < bestDist) {
        bestDist = d;
        best = m;
      }
    }
    return best;
  };

  // Group slots by bar so multi-chord bars stay clean & sparse
  for (let bIdx = 0; bIdx < form.length; bIdx++) {
    const bar = bIdx + 1;
    const barSlots = slots.filter((s) => s.bar === bar);
    const s0 = barSlots[0];
    const sLast = barSlots[barSlots.length - 1];
    const nextSlot = slots.find((s) => s.bar === bar + 1) ?? slots[0];
    const g0 = nearTone(prev, [s0.chordPcs[1], s0.chordPcs[3]]);
    const c0 = nearTone(g0 + 3, [s0.scalePcs[1], s0.scalePcs[3], s0.scalePcs[5]]);
    const gNext = nearTone(g0, [nextSlot.chordPcs[1], nextSlot.chordPcs[3]]);

    const push = (beat: number, dur: number, midi: number) => {
      const activeSlot = barSlots.length > 1 && beat >= 2 ? barSlots[1] : s0;
      notes.push({ bar, beat, dur, midi, chord: activeSlot.symbol });
      prev = midi;
    };

    switch (challenge.id) {
      case "three-note-pocket":
        if (bIdx % 2 === 0) {
          push(0.5, 0.5, g0);
          push(1.5, 1.0, c0);
          push(3.5, 0.5, nearTone(c0, [sLast.chordPcs[1], sLast.chordPcs[3]]));
        } else {
          push(1.0, 1.0, g0);
          push(2.5, 1.0, nearTone(g0 - 2, [sLast.chordPcs[0], sLast.chordPcs[2]]));
        }
        break;
      case "breath-rule":
        if (bIdx % 2 === 0) {
          // Late pickup in odd bar leading across the barline into beat 1 of the next chord!
          push(2.5, 0.5, g0);
          push(3.0, 0.5, c0);
          push(3.5, 0.5, gNext + (c0 >= gNext ? 1 : -1));
        } else {
          // Land on beat 1 of the new chord, then 2.5 beats of pure silence!
          push(0.0, 1.5, g0);
        }
        break;
      case "no-steps": {
        const leap1 = nearTone(g0 + 5, s0.scalePcs);
        const leap2 = nearTone(leap1 + 5, sLast.scalePcs);
        if (bIdx % 2 === 0) {
          push(0.0, 0.5, g0);
          push(0.5, 0.5, leap1);
          push(1.5, 1.5, leap2);
        } else {
          // Step into new chord from previous leap, then drop a 4th/5th
          const entry = nearTone(prev, [s0.chordPcs[1], s0.chordPcs[3]]);
          push(0.0, 1.0, entry);
          push(1.5, 1.5, nearTone(entry - 5, sLast.chordPcs));
        }
        break;
      }
      case "target-landing":
        if (bIdx === 0) {
          push(0.5, 1.0, g0);
          push(3.0, 0.5, gNext + 1);
          push(3.5, 0.5, gNext - 1);
        } else if (bIdx < form.length - 1) {
          push(0.0, 2.0, nearTone(prev, [s0.chordPcs[1], s0.chordPcs[3]]));
          push(3.0, 0.5, gNext + 1);
          push(3.5, 0.5, gNext - 1);
        } else {
          push(0.0, 2.5, nearTone(prev, [s0.chordPcs[1], s0.chordPcs[3], s0.chordPcs[0]]));
        }
        break;
      case "one-string":
        push(0.0, 1.0, g0);
        push(1.5, 0.5, nearTone(g0 + 2, s0.scalePcs));
        if (bIdx % 2 === 0) push(2.5, 1.5, nearTone(g0 + 3, sLast.scalePcs));
        else push(2.0, 1.5, nearTone(g0 - 1, [sLast.chordPcs[1], sLast.chordPcs[3]]));
        break;
      default:
        // motif-dev: exact rhythmic cell [beat 0.5 (0.5), beat 1.0 (0.5), beat 1.5 (1.5)] adapted to every bar's harmony!
        push(0.5, 0.5, g0);
        push(1.0, 0.5, c0);
        push(1.5, 1.5, nearTone(c0 - 2, [sLast.chordPcs[1], sLast.chordPcs[3]]));
        break;
    }
  }

  const chords = form.map((b) => b.join(" / "));
  return {
    id: `chal:${challenge.id}:${mode.id}:${r}:${progression}`,
    title: `${challenge.title} — ${chords.join(" → ")}`,
    barStart: 1,
    barEnd: form.length,
    chords,
    focus: challenge.tip,
    notes,
  };
}
