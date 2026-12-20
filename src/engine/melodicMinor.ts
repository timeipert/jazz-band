// Melodic Minor & Modern Fusion (Hadrien Feraud style) Scales Lab engine.
// Pure theory & pattern generators returning playable `SoloPhrase` chunks for
// VexFlow TAB rendering (4/5/6-string bass, guitar, keys, C/Bb/Eb) and audio preview.

import type { SoloNote, SoloPhrase } from "./transcriptions";

export const PITCH_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"] as const;
const ASCII_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

export type ScalePatternKind = "scale" | "thirds" | "fourths" | "triadPair" | "enclosure";

export interface MelodicMinorMode {
  id: string;
  degree: string;
  name: string;
  /** Semitone offsets from the mode root (ascending 7-note scale). */
  intervals: number[];
  /** Typical chord colors this mode fits over. */
  chords: string;
  /** ASCII chord symbol suffix for `Vamp in Play`. */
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
    tip: "Emphasize ♮7 and ♮6 against the ♭3. On 6-string bass, play IV & V major triads in upper positions.",
  },
  {
    id: "dorian-b2",
    degree: "II",
    name: "Dorian ♭2 (Phrygian ♮6)",
    intervals: [0, 1, 3, 5, 7, 9, 10],
    chords: "m7♭9, 7sus4♭9",
    vampSuffix: "m7",
    parentOffset: 10, // whole step below
    parentHint: "Mel. Minor a whole step below",
    triadPairDegrees: [2, 3],
    tip: "Lean on the ♭2 → 1 and ♮6 tension for dark modal grooves and sus-vamps.",
  },
  {
    id: "lydian-aug",
    degree: "III",
    name: "Lydian Augmented",
    intervals: [0, 2, 4, 6, 8, 9, 11],
    chords: "Maj7#5, Maj7#11#5",
    vampSuffix: "maj7",
    parentOffset: 9, // minor 3rd below
    parentHint: "Mel. Minor a minor 3rd below",
    triadPairDegrees: [0, 1], // I+ and II major
    tip: "Highlight the #4 and #5 together for shimmering modern fusion colors over static major chords.",
  },
  {
    id: "lydian-dom",
    degree: "IV",
    name: "Lydian Dominant",
    intervals: [0, 2, 4, 6, 7, 9, 10],
    chords: "7#11, tritone subs",
    vampSuffix: "7",
    parentOffset: 7, // fifth above (or fourth below)
    parentHint: "Mel. Minor a 5th up",
    triadPairDegrees: [0, 1], // I + II major triads (classic!)
    tip: "Signature Feraud sound: alternate I and II major triads (e.g. C + D over C7#11) across wide intervals.",
  },
  {
    id: "mixo-b6",
    degree: "V",
    name: "Mixolydian ♭6",
    intervals: [0, 2, 4, 5, 7, 8, 10],
    chords: "7♭13, 7add11♭13",
    vampSuffix: "7",
    parentOffset: 5, // fourth above
    parentHint: "Mel. Minor a 4th up",
    triadPairDegrees: [4, 5],
    tip: "Great bridge between major and minor tension; resolve the ♭6 cleanly downward to 5.",
  },
  {
    id: "locrian-n2",
    degree: "VI",
    name: "Locrian ♮2 (Half-Dim.)",
    intervals: [0, 2, 3, 5, 6, 8, 10],
    chords: "m7♭5, m9♭5",
    vampSuffix: "m7b5",
    parentOffset: 3, // minor 3rd above
    parentHint: "Mel. Minor a minor 3rd up",
    triadPairDegrees: [2, 3],
    tip: "The ♮9 softens half-diminished chords immediately; think minor-3rd-up Melodic Minor arpeggios.",
  },
  {
    id: "altered",
    degree: "VII",
    name: "Altered (Super Locrian)",
    intervals: [0, 1, 3, 4, 6, 8, 10],
    chords: "7alt, 7♭9#9♭13",
    vampSuffix: "7alt",
    parentOffset: 1, // half step above
    parentHint: "Mel. Minor a half-step up",
    triadPairDegrees: [1, 2],
    tip: "Instant fusion tension: play Melodic Minor a half-step up over V7alt, then snap cleanly to the I chord.",
  },
];

export const SCALE_PATTERNS: readonly { id: ScalePatternKind; label: string }[] = [
  { id: "scale", label: "Scale" },
  { id: "thirds", label: "3rds" },
  { id: "fourths", label: "4ths (Quartal)" },
  { id: "triadPair", label: "Triad Pair" },
  { id: "enclosure", label: "Chromatic Line" },
];

const pcName = (pc: number) => PITCH_NAMES[((pc % 12) + 12) % 12];
const asciiChord = (rootPc: number, suffix: string) => `${ASCII_ROOTS[((rootPc % 12) + 12) % 12]}${suffix}`;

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

/** Generates a 2-bar playable `SoloPhrase` demonstrating `pattern` on `mode` in `rootPc`. */
export function buildScaleExercise(mode: MelodicMinorMode, rootPc: number, pattern: ScalePatternKind): SoloPhrase {
  const r = ((rootPc % 12) + 12) % 12;
  // Base octave chosen comfortably for bass/guitar reading (C3=48 .. B3=59)
  const baseMidi = 48 + r;
  const scaleMidi = (deg: number) => {
    const oct = Math.floor(deg / 7);
    const idx = ((deg % 7) + 7) % 7;
    return baseMidi + oct * 12 + mode.intervals[idx];
  };

  const info = describeMode(mode, r);
  let pitches: number[] = [];

  if (pattern === "scale") {
    pitches = [0, 1, 2, 3, 4, 5, 6, 7, 7, 6, 5, 4, 3, 2, 1, 0].map(scaleMidi);
  } else if (pattern === "thirds") {
    pitches = [0, 2, 1, 3, 2, 4, 3, 5, 4, 6, 5, 7, 6, 8, 7, 5].map(scaleMidi);
  } else if (pattern === "fourths") {
    // Classic quartal / wide-interval sequence
    pitches = [0, 3, 6, 2, 1, 4, 7, 3, 2, 5, 8, 4, 7, 4, 1, 0].map(scaleMidi);
  } else if (pattern === "triadPair") {
    const [a, b] = mode.triadPairDegrees;
    pitches = [
      a, a + 2, a + 4, a + 2,
      b, b + 2, b + 4, b + 2,
      a + 7, a + 4, a + 2, a,
      b + 4, b + 2, b, 0,
    ].map(scaleMidi);
  } else {
    // Chromatic enclosure / tension-release line targeting chord tones (3, 5, 7, 1)
    const target3 = scaleMidi(2);
    const target5 = scaleMidi(4);
    const target7 = scaleMidi(6);
    const target1 = scaleMidi(7);
    pitches = [
      target3 + 1, target3 - 1, target3, scaleMidi(3),
      target5 + 1, target5 - 1, target5, scaleMidi(5),
      target7 + 1, target7 - 1, target7, scaleMidi(8),
      target1 + 1, target1 - 1, target1, scaleMidi(0),
    ];
  }

  const notes: SoloNote[] = pitches.slice(0, 16).map((midi, idx) => ({
    bar: idx < 8 ? 1 : 2,
    beat: (idx % 8) * 0.5,
    dur: 0.5,
    midi,
    chord: info.vampSymbol,
  }));

  const label = SCALE_PATTERNS.find((p) => p.id === pattern)?.label ?? pattern;
  return {
    id: `lab:${mode.id}:${r}:${pattern}`,
    title: `${info.rootName} ${mode.name} — ${label}`,
    barStart: 1,
    barEnd: 2,
    chords: [info.vampSymbol, info.vampSymbol],
    focus: `${mode.parentHint} (${info.parentScale}) · Triad pair: ${info.triadPairLabel}`,
    notes,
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
    title: "3-Note Pocket",
    rules: ["Max 3 scale notes", "Off-beat syncopation", "Leave beat 1 open"],
    tip: "Pick just 3 colorful tones (e.g. 3rd, 7th, color note). Let rhythm, ghosts, and silence carry the solo.",
  },
  {
    id: "breath-rule",
    title: "Breath Rule (Space First)",
    rules: ["Short 1-bar ideas", "Rest 1–2 beats after", "No continuous 8ths"],
    tip: "Play a crisp idea, then stop completely and hear the band answer you before starting the next phrase.",
  },
  {
    id: "no-steps",
    title: "No Stepwise Motion",
    rules: ["No adjacent notes", "3rds, 4ths & 5ths only", "Wide modern leaps"],
    tip: "Forbid seconds completely. Jumping across strings breaks muscle-memory scale boxes immediately.",
  },
  {
    id: "target-landing",
    title: "Target Note Landing",
    rules: ["Target #11, ♭9 or 3rd", "Chromatic ±1 approach", "Hold target ≥ 1 beat"],
    tip: "Hear your destination note first, enclose it tightly, then let it ring over the chord change.",
  },
  {
    id: "one-string",
    title: "One-String Horizontal",
    rules: ["Stay on 1 string (G/C)", "Sing the line first", "Use slides & bends"],
    tip: "Playing horizontally forces melodic thinking and stops vertical box-running.",
  },
  {
    id: "motif-dev",
    title: "Motif A → A' → Resolve",
    rules: ["3–4 note cell in bar 1", "Shift rhythm in bar 2", "Keep exact contour"],
    tip: "Repetition makes an idea sound intentional. Shift the same cell by an eighth-note or transpose it up a 3rd.",
  },
];

/** Builds a sparse, syncopated 2-bar motif illustrating `challenge` over `mode` in `rootPc`. */
export function buildChallengeMotif(challenge: ImprovChallenge, mode: MelodicMinorMode, rootPc: number): SoloPhrase {
  const r = ((rootPc % 12) + 12) % 12;
  const baseMidi = 48 + r;
  const deg = (d: number) => {
    const oct = Math.floor(d / 7);
    const idx = ((d % 7) + 7) % 7;
    return baseMidi + oct * 12 + mode.intervals[idx];
  };
  const info = describeMode(mode, r);

  // Deliberately sparse note placements with rests/gaps instead of straight running eighths.
  let raw: { bar: number; beat: number; dur: number; midi: number }[];
  switch (challenge.id) {
    case "three-note-pocket":
      raw = [
        { bar: 1, beat: 0.5, dur: 0.5, midi: deg(2) },
        { bar: 1, beat: 1.5, dur: 1, midi: deg(3) },
        { bar: 1, beat: 3.5, dur: 0.5, midi: deg(6) },
        { bar: 2, beat: 1, dur: 1, midi: deg(3) },
        { bar: 2, beat: 2.5, dur: 1, midi: deg(2) },
      ];
      break;
    case "breath-rule":
      raw = [
        { bar: 1, beat: 0, dur: 0.5, midi: deg(0) },
        { bar: 1, beat: 0.5, dur: 0.5, midi: deg(2) },
        { bar: 1, beat: 1, dur: 1, midi: deg(4) },
        // 2 beats of silence
        { bar: 2, beat: 0.5, dur: 0.5, midi: deg(6) },
        { bar: 2, beat: 1, dur: 1, midi: deg(3) },
      ];
      break;
    case "no-steps":
      raw = [
        { bar: 1, beat: 0, dur: 0.5, midi: deg(0) },
        { bar: 1, beat: 0.5, dur: 0.5, midi: deg(3) },
        { bar: 1, beat: 1.5, dur: 1, midi: deg(6) },
        { bar: 2, beat: 0, dur: 0.5, midi: deg(2) },
        { bar: 2, beat: 0.5, dur: 0.5, midi: deg(5) },
        { bar: 2, beat: 1.5, dur: 1, midi: deg(8) },
      ];
      break;
    case "target-landing":
      raw = [
        { bar: 1, beat: 1.5, dur: 0.5, midi: deg(3) + 1 },
        { bar: 1, beat: 2, dur: 0.5, midi: deg(3) - 1 },
        { bar: 1, beat: 2.5, dur: 1.5, midi: deg(3) },
        { bar: 2, beat: 1.5, dur: 0.5, midi: deg(6) - 1 },
        { bar: 2, beat: 2, dur: 1.5, midi: deg(6) },
      ];
      break;
    case "one-string":
      raw = [
        { bar: 1, beat: 0, dur: 1, midi: deg(4) },
        { bar: 1, beat: 1.5, dur: 0.5, midi: deg(5) },
        { bar: 1, beat: 2.5, dur: 1, midi: deg(6) },
        { bar: 2, beat: 0.5, dur: 0.5, midi: deg(7) },
        { bar: 2, beat: 1.5, dur: 1.5, midi: deg(6) },
      ];
      break;
    default:
      // motif-dev: A in bar 1, shifted A' in bar 2
      raw = [
        { bar: 1, beat: 0, dur: 0.5, midi: deg(2) },
        { bar: 1, beat: 0.5, dur: 0.5, midi: deg(5) },
        { bar: 1, beat: 1, dur: 1, midi: deg(3) },
        { bar: 2, beat: 0.5, dur: 0.5, midi: deg(4) },
        { bar: 2, beat: 1, dur: 0.5, midi: deg(7) },
        { bar: 2, beat: 1.5, dur: 1, midi: deg(5) },
      ];
      break;
  }

  return {
    id: `chal:${challenge.id}:${mode.id}:${r}`,
    title: `${challenge.title} — ${info.rootName} ${mode.name}`,
    barStart: 1,
    barEnd: 2,
    chords: [info.vampSymbol, info.vampSymbol],
    focus: challenge.tip,
    notes: raw.map((n) => ({ ...n, chord: info.vampSymbol })),
  };
}
