// Core data types of the accompaniment engine.
// The engine is pure TypeScript without browser APIs, so it runs in Node tests,
// in a Web Worker or on a server, and its output can be inspected as data.

export type Instrument = "piano" | "bass" | "drums";

/** Drum kit pieces. The audio layer and the MIDI export map them to samples or General MIDI notes. */
export type DrumPiece =
  | "ride"
  | "rideBell"
  | "crash"
  | "hihat"
  | "hihatFoot"
  | "snare"
  | "snareGhost"
  | "crossStick"
  | "kick";

/** One note played by one musician. All positions are musical, not in seconds. */
export interface NoteEvent {
  instrument: Instrument;
  /**
   * Position in quarter-note beats from the start of the rendered piece, count-in included.
   * Offbeat eighths are written as x.5 (straight); the timing layer swings them.
   */
  beat: number;
  /** Length in beats (straight). */
  duration: number;
  /** MIDI note number, for piano and bass. */
  midi?: number;
  /** Drum kit piece, for drums. */
  piece?: DrumPiece;
  /** 1–127. */
  velocity: number;
  /** Small timing deviation in milliseconds, drawn from the seed ("humanizing"). */
  jitterMs: number;
  /** 0-based bar of the song (count-in bars are negative). Used for display and tests. */
  bar: number;
  /** Optional label for debugging, for example "hit" or "fill". */
  tag?: string;
}

export type ChordQuality = "dom7" | "min7" | "maj7" | "maj6" | "dim7" | "min7b5";

export interface Chord {
  symbol: string;
  /** Pitch class of the root, 0 = C. */
  root: number;
  quality: ChordQuality;
}

/** A chord placed at a beat (0-based) inside a bar. */
export interface ChordSlot {
  chord: Chord;
  beat: number;
}

/** A lead sheet: chord symbols per bar. One symbol fills the bar, two symbols sit on beats 1 and 3. */
export interface Song {
  title: string;
  form: string[][];
  /** Chord symbol of the final bar after the last chorus. */
  ending: string;
}

/** How the bass player and the drummer play a chorus. */
export type Feel = "swing" | "halftime";

/**
 * How the band plays at a given moment. All values are between 0 and 1.
 * They can be planned per chorus, rise automatically, or be changed live.
 */
export interface Expression {
  /** How busy: comping density, snare conversation. */
  activity: number;
  /** How strong: loudness, big voicings, crashes. */
  intensity: number;
  /** Drum accents on bass drum and snare, partly doubling the pianist's figures. */
  kicks: number;
  /** Bass embellishments: triplet drops, skips, pickups. */
  ornaments: number;
  /** Piano articulation: 0 = short stabs, 1 = long, connected chords. */
  sustain: number;
}

export interface ChorusPlan {
  bass: Feel;
  drums: Feel;
  expression: Expression;
}

/** A live change: from this bar on (0-based, count-in excluded) the band plays with this expression. */
export interface Override {
  fromBar: number;
  /** Without an expression the band returns to the plan. */
  expression?: Expression;
}

/**
 * A rhythmic figure that the whole band plays together ("hit", "kick").
 * Position is in the form, so the hit repeats in every chorus.
 */
export interface Hit {
  /** 1-based bar number in the form. */
  bar: number;
  /** 0-based beat within the bar; 3.5 is the "and" of beat 4. */
  beat: number;
}

export interface Arrangement {
  countInBars: number;
  choruses: ChorusPlan[];
  hits: Hit[];
  /** When true, activity and intensity rise towards the end of each chorus. */
  autoArc: boolean;
  /** Live changes, in ascending bar order. They replace the planned expression. */
  overrides?: Override[];
}

/** One bar of the rendered song, with its place in the form and its plan. */
export interface Bar {
  /** 0-based bar index of the song (count-in excluded). */
  index: number;
  /** 0-based chorus number; for the ending bar it equals the number of choruses. */
  chorus: number;
  /** 1-based bar number in the form; 0 for the ending bar. */
  formBar: number;
  slots: ChordSlot[];
  plan: ChorusPlan;
  /** The expression that applies to this bar: plan, automatic rise and live changes resolved. */
  expression: Expression;
  isEnding: boolean;
}

/** A hit resolved to an absolute song beat (count-in excluded). */
export interface ResolvedHit {
  beat: number;
  /** True when the hit anticipates the ending bar: the band holds it instead of going on. */
  final: boolean;
}

export const BEATS_PER_BAR = 4;
