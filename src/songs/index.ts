// Chord schemes to play over. They are common harmonic patterns (blues, rhythm
// changes, turnarounds), not the lead sheets of protected compositions.
// One or two chords per bar here (the app allows four); every form has a multiple of four bars.

import { createRng } from "../engine/rng";
import { presetCurves } from "../engine/curves";
import type { Preset } from "../engine/curves";
import type { Arrangement, Feel, Song } from "../engine/types";

import type { BassChoice, CompChoice } from "../audio/player";

export interface SchemeDefaults {
  comp?: CompChoice;
  bass?: BassChoice;
  bassPattern?: string;
}

export interface Scheme extends Song {
  id: string;
  /** Idiomatic starting tempo (BPM) for this chart. */
  tempo?: number;
  /** The feel the scheme starts with in each chorus. */
  feels: [Feel, Feel, Feel];
  /** Optimal instrument & bass-pattern defaults when opening this piece. */
  defaults?: SchemeDefaults;
}

const bars = (text: string): string[][] => text.split("|").map((bar) => bar.trim().split(/\s+/));

const SWING: Scheme["feels"] = ["halftime", "swing", "swing"];
const STRAIGHT: Scheme["feels"] = ["bossa", "bossa", "bossa"];

export const SCHEMES: Scheme[] = [
  {
    id: "f-blues",
    title: "Jazz blues in F",
    tempo: 132,
    form: bars("F7|Bb7|F7|Cm7 F7|Bb7|Bdim7|F7|Am7b5 D7|Gm7|C7|F7 D7|Gm7 C7"),
    ending: "F6",
    feels: SWING,
  },
  {
    id: "bb-blues",
    title: "Jazz blues in Bb",
    tempo: 144,
    form: bars("Bb7|Eb7|Bb7|Fm7 Bb7|Eb7|Edim7|Bb7|Dm7b5 G7|Cm7|F7|Bb7 G7|Cm7 F7"),
    ending: "Bb6",
    feels: SWING,
  },
  {
    id: "minor-blues",
    title: "Minor blues in C",
    tempo: 124,
    form: bars("Cm7|Dm7b5 G7|Cm7|Gm7 C7|Fm7|Fm7|Cm7|Cm7|Ab7|G7|Cm7|Dm7b5 G7"),
    ending: "Cm7",
    feels: SWING,
  },
  {
    id: "rhythm-changes",
    title: "Rhythm changes in Bb (AABA)",
    tempo: 188,
    form: bars(
      "Bbmaj7 G7|Cm7 F7|Dm7 G7|Cm7 F7|Fm7 Bb7|Eb7 Edim7|Dm7 G7|Cm7 F7|" +
        "Bbmaj7 G7|Cm7 F7|Dm7 G7|Cm7 F7|Fm7 Bb7|Eb7 Edim7|Cm7 F7|Bbmaj7|" +
        "D7|D7|G7|G7|C7|C7|F7|F7|" +
        "Bbmaj7 G7|Cm7 F7|Dm7 G7|Cm7 F7|Fm7 Bb7|Eb7 Edim7|Cm7 F7|Bbmaj7",
    ),
    ending: "Bb6",
    feels: ["swing", "swing", "swing"],
  },
  {
    id: "two-five-one",
    title: "ii–V–I through keys",
    tempo: 138,
    form: bars("Dm7|G7|Cmaj7|Cmaj7|Cm7|F7|Bbmaj7|Bbmaj7|Bbm7|Eb7|Abmaj7|Abmaj7|Am7b5|D7|Gm7|A7"),
    ending: "Dm7",
    feels: SWING,
  },
  {
    id: "modal",
    title: "Modal, D and Eb minor (AABA)",
    tempo: 148,
    form: bars("Dm7|Dm7|Dm7|Dm7|Dm7|Dm7|Dm7|Dm7|Ebm7|Ebm7|Ebm7|Ebm7|Dm7|Dm7|Dm7|Dm7"),
    ending: "Dm7",
    feels: ["swing", "swing", "swing"],
  },
  {
    id: "bossa",
    title: "Bossa nova in C",
    tempo: 126,
    form: bars("Cmaj7|Cmaj7|D7|D7|Dm7|G7|Cmaj7|G7|Fmaj7|Bb7|Ebmaj7|Ab7|Dm7|G7|Cmaj7|Dm7 G7"),
    ending: "C6",
    feels: STRAIGHT,
  },
  {
    id: "bossa-minor",
    title: "Bossa nova in A minor",
    tempo: 118,
    form: bars("Am7|Am7|Dm7|Dm7|Bm7b5|E7|Am7|E7|Am7|Am7|Dm7|G7|Cmaj7|Fmaj7|Bm7b5|E7"),
    ending: "Am7",
    feels: STRAIGHT,
  },
  {
    id: "samba",
    title: "Jazz samba in F",
    tempo: 172,
    form: bars("Fmaj7|Fmaj7|G7|G7|Gm7|C7|Fmaj7|D7|Gm7|C7|Am7|D7|Gm7|C7|Fmaj7|Gm7 C7"),
    ending: "F6",
    feels: ["samba", "samba", "samba"],
  },
  {
    id: "ballad",
    title: "Jazz ballad in Eb",
    tempo: 68,
    form: bars("Ebmaj7|Cm7|Fm7|Bb7|Ebmaj7|Fm7 Bb7|Ebmaj7|Bb7|Bbm7|Eb7|Abmaj7|Db7|Ebmaj7 Cm7|Fm7 Bb7|Ebmaj7|Fm7 Bb7"),
    ending: "Ebmaj7",
    feels: ["ballad", "ballad", "ballad"],
  },
  {
    id: "afro",
    title: "Afro-Cuban in C minor",
    tempo: 152,
    form: bars("Cm7|Cm7|Fm7|Fm7|Dm7b5|G7|Cm7|G7|Ab7|G7|Cm7|Cm7|Fm7|G7|Cm7|Dm7b5 G7"),
    ending: "Cm7",
    feels: ["afro", "afro", "afro"],
  },
  {
    id: "funk",
    title: "Pocket funk in F9",
    tempo: 102,
    form: bars("F9|F9|F9|Bb9|F9|F9|F9|Ab9 G9|Bb9|Bb9|F9|F9|Gm7|Abmaj7|C9sus|C9"),
    ending: "F9",
    feels: ["funk", "funk", "funk"],
    defaults: { comp: "funk-guitar", bass: "electric", bassPattern: "funk-jb-box" },
  },
  {
    id: "vulf-funk",
    title: "16th-pocket soul-funk in C minor",
    tempo: 98,
    form: bars("Cm7|Cm7|Fm7|G7#9|Cm7|Cm7|Abmaj7|G7sus G7#9|Fm7|Bb9|Ebmaj7|Abmaj7|Dm7b5|G7#9|Cm7|Fm7 G7#9"),
    ending: "Cm9",
    feels: ["funk", "funk", "funk"],
    defaults: { comp: "epiano", bass: "electric", bassPattern: "funk-vulf-16" },
  },
  {
    id: "thinking-fusion",
    title: "Chromatic Funk-Pop (Louis Cole / Thinking)",
    tempo: 116,
    form: bars("Ebmaj9|Bbmaj7/D|Dbmaj9|Ab/C|Bmaj7#11|Bb9sus|Abmaj9|G7#9|Fm11|Bb9sus|Ebmaj9|Cm11|Abmaj9|Abm7 Db9|Ebmaj9|Bb9sus"),
    ending: "Ebmaj9",
    feels: ["funk", "funk", "funk"],
    defaults: { comp: "rhodes", bass: "electric", bassPattern: "funk-louis-cole" },
  },
  {
    id: "overtime-fusion",
    title: "Pocket Slash-Fusion (KNOWER / Overtime)",
    tempo: 124,
    form: bars("F#m11|B9sus/F#|Dmaj9/E|C#7sus/D#|Bm9|G#7sus/F#|C#7alt/F|F#m11|Dmaj9|E6|C#m7|F#m11|Bm9|E9sus|Amaj9|C#7#9"),
    ending: "F#m11",
    feels: ["funk", "funk", "funk"],
    defaults: { comp: "epiano", bass: "electric", bassPattern: "funk-overtime-wilkes" },
  },
  {
    id: "f-it-up-fusion",
    title: "Descending Synth-Funk (Louis Cole / F It Up)",
    tempo: 122,
    form: bars("Ebmaj9|Bbmaj7/D|Dbmaj9|Bmaj7#11|Ebmaj9|Bbmaj7/D|Db9sus|Eb9sus|Abmaj9|Bb9sus|Gm7|Cm11|Fm11|Bb9sus|Ebmaj9|Bb7#9"),
    ending: "Ebmaj9",
    feels: ["funk", "funk", "funk"],
    defaults: { comp: "rhodes", bass: "electric", bassPattern: "funk-f-it-up" },
  },
  {
    id: "weird-night-fusion",
    title: "Bouncy Synth-Pop Fusion (Louis Cole / Weird Part)",
    tempo: 112,
    form: bars("Gmaj9|Gmaj9/B|Am11|Cmaj9|Gmaj9|Em11|Am11|D9sus|Bm7|Em9|Am11|D9sus|Gmaj9|Fmaj9#11|Cmaj9/E|D9sus"),
    ending: "Gmaj9",
    feels: ["funk", "funk", "funk"],
    defaults: { comp: "clavinet", bass: "electric", bassPattern: "funk-weird-night" },
  },
  {
    id: "let-it-happen-fusion",
    title: "Lush Neo-Soul Fusion (Louis Cole / Let It Happen)",
    tempo: 104,
    form: bars("Em11|G69|A|Dmaj9/F#|Bm7|Em11|A9sus|Dmaj9|Gmaj9|F#m7|Bm9|E9sus|Em11|A9sus|Dmaj9|Dmaj9"),
    ending: "Dmaj9",
    feels: ["funk", "funk", "funk"],
    defaults: { comp: "rhodes", bass: "electric", bassPattern: "funk-louis-cole" },
  },
  {
    id: "park-your-car-fusion",
    title: "Sus4 & #9 Funk (Louis Cole / Park Your Car)",
    tempo: 120,
    form: bars("Ab9sus|Ab9|B9sus|B9|Ab9sus/Bb|Bb9|Ab9sus/Eb|Eb7#9|Ab9sus|Ab9|B9sus|B9|Abadd9/Bb|Ab9sus/Eb|Eb7#9|Eb7#9"),
    ending: "Eb7#9",
    feels: ["funk", "funk", "funk"],
    defaults: { comp: "epiano", bass: "slap", bassPattern: "funk-louis-cole" },
  },
];

/**
 * A practice scheme drawn from the seed: two-bar chords that move by fifths,
 * whole steps and half steps, to play over without knowing what comes next.
 */
export function randomScheme(seed: number): Scheme {
  const rng = createRng((seed ^ 0x5eed) >>> 0);
  const names = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  const form: string[][] = [];
  let root = rng.int(0, 11);
  for (let i = 0; i < 8; i++) {
    const chord = names[root] + rng.pick(["maj7", "m7", "m7", "7", "7", "m7b5"]);
    form.push([chord], [chord]);
    root = (root + rng.weighted([5, 10, 2, 1, 11, 3, 8], (step) => (step === 5 ? 4 : 1))) % 12;
  }
  return { id: "random", title: "Random chords (from the seed)", tempo: 136, form, ending: form[0][0], feels: ["swing", "swing", "swing"] };
}

/** Three choruses, the last with a hit on the "and" of beat 4 of its last bar; the style follows a preset. */
export function defaultArrangement(scheme: Scheme, preset: Preset = "build", shape = 1): Arrangement {
  return {
    countInBars: 1,
    choruses: scheme.feels.map((feel) => ({ bass: feel, drums: feel })),
    hits: [{ bar: scheme.form.length, beat: 3.5, choruses: [scheme.feels.length] }],
    curves: presetCurves(preset, scheme.feels.length, scheme.form.length, shape),
  };
}
