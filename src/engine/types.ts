// Core data types of the accompaniment engine.
// The engine is pure TypeScript without browser APIs, so it runs in Node tests,
// in a Web Worker or on a server, and its output can be inspected as data.

import type { Meter } from "./meter";

export type Instrument = "piano" | "bass" | "drums" | "melody";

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

/**
 * How a note is played. For the bass:
 * ghost = a soft, short, dull note; dead = a muted click without pitch ring; stac = cut short;
 * ten = held to the next note (legato); slide = the note is slid into from below; pop = bright and hard.
 */
export type Articulation = "ghost" | "dead" | "stac" | "ten" | "slide" | "pop" | "slap";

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
  /** MIDI note number, for all but the drums. */
  midi?: number;
  /** Drum kit piece, for drums. */
  piece?: DrumPiece;
  /** 1–127. */
  velocity: number;
  /** Small timing deviation in milliseconds, drawn from the seed ("humanizing"). */
  jitterMs: number;
  /** 0-based bar of the song (count-in bars are negative). Used for display and tests. */
  bar: number;
  /** How even the eighths are: 1 = straight (bossa nova), 0 or absent = swung. */
  straight?: number;
  /** Optional label for debugging, for example "hit" or "fill". */
  tag?: string;
  /** How the note is played; none is a plain note. */
  art?: Articulation;
}

export type ChordQuality = "dom7" | "min7" | "maj7" | "maj6" | "dim7" | "min7b5" | "sus7" | "aug7" | "min6" | "minMaj7";

export interface ChordColor {
  /** Intervals above the root (0–11) that a voicing should contain. */
  add: number[];
  /** Intervals the symbol rules out, each with the one played instead. */
  swap: Record<number, number>;
}

export interface Chord {
  symbol: string;
  /** Pitch class of the root, 0 = C. */
  root: number;
  quality: ChordQuality;
  /** The tensions and alterations written in the symbol, such as b9 or #11. */
  color?: ChordColor;
  /** Pitch class the bass plays under a slash chord such as C/E. */
  bass?: number;
}

/** A chord placed at a beat (0-based) inside a bar. */
export interface ChordSlot {
  chord: Chord;
  beat: number;
}

/**
 * A lead sheet: one to four chord symbols per bar, spread over the bar as
 * chordBeats (meter.ts) says. A repeated symbol holds the chord; chart text
 * writes it as "/".
 */
export interface Song {
  title: string;
  form: string[][];
  /** Chord symbol of the final bar after the last chorus. */
  ending: string;
  /** Alternative chords per form bar, played instead when the arrangement asks for them. */
  alts?: (string[] | undefined)[];
  /** Time signature per form bar, for example "3/4"; absent: 4/4 throughout. */
  meters?: string[];
}

/** How the bass player and the drummer play a chorus. */
export type Feel = "swing" | "halftime" | "bossa" | "samba" | "ballad" | "afro" | "funk" | "blues";

/** The chord instrument. Guitars play three-note voicings; "guitar-four" strums every beat in swing. */
export type CompInstrument =
  | "piano"
  | "epiano"
  | "rhodes"
  | "clavinet"
  | "cp80"
  | "organ"
  | "vibraphone"
  | "guitar"
  | "funk-guitar"
  | "guitar-four"
  | "acoustic-guitar";

/**
 * How the band plays at a given moment. All values are between 0 and 1.
 * The arrangement holds one curve per value over the whole piece (curves.ts).
 */
export interface Expression {
  /** Where the chord instrument plays: low and dark to high and bright. */
  register: number;
  /** How many chords: from one in two bars to almost every beat; also the snare conversation. */
  density: number;
  /** Harmonic colour: shells, then tensions, quartal shapes, upper structures and passing chords. */
  color: number;
  /** How strong: loudness, big voicings, crashes. */
  intensity: number;
  /** Drum accents on bass drum and snare, partly doubling the pianist's figures. */
  kicks: number;
  /** Bass embellishments: triplet drops, skips, pickups. */
  ornaments: number;
  /** Chord articulation: 0 = short stabs, 1 = long, connected chords. */
  sustain: number;
  /** Ride cymbal activity and rhythmic drive: sparse to driving/broken. */
  ride: number;
  /** Bass melodic motion: smooth stepwise lines to wide open-string/upper-position leaps. */
  bassMotion: number;
  /** Bass breathing space: steady quarter-note drive to occasional half-note breaths. */
  bassSpace: number;
  /** Ensemble pocket looseness: tight studio grid to loose, breathing club groove. */
  pocket: number;
  /** Tempo uncertainty / human breathing: 0 = locked metronome, 1 = expressive rush & drag. */
  tempoDrift: number;
}

export interface ChorusPlan {
  bass: Feel;
  drums: Feel;
}

/**
 * A rhythmic figure that the whole band plays together ("hit", "kick").
 * Position is in the form, so the hit can repeat in several choruses.
 */
/** 1 = light accent (time goes on), 2 = hit (the band stops for a beat), 3 = big hit with cymbal. */
export type HitStrength = 1 | 2 | 3;

export interface Hit {
  /** 1-based bar number in the form. */
  bar: number;
  /** 0-based beat within the bar; 3.5 is the "and" of beat 4. */
  beat: number;
  /** Default: 2. */
  strength?: HitStrength;
  /** 1-based numbers of the choruses that play the hit; absent: every chorus. */
  choruses?: number[];
}

export interface Arrangement {
  countInBars: number;
  choruses: ChorusPlan[];
  hits: Hit[];
  /** Set to false to switch off the breaks before a change of feel (default: on). */
  breaks?: boolean;
  /** Play the alternative chords of the song where it has them. */
  alternatives?: boolean;
  /** Playing style over the whole piece: one value per bar (count-in and ending excluded). */
  curves: Record<keyof Expression, number[]>;
  /** A melody entered or loaded by the person playing (score.ts). */
  melody?: import("./score").Melody;
  /** Bars of the chord and bass parts that were corrected by hand. */
  edits?: import("./score").Edits;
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
  /** Song beat on which the bar starts. */
  start: number;
  /** Length in quarter notes. */
  beats: number;
  meter: Meter;
  /** How bass and drums play this bar; near a change of feel it can differ from the chorus plan. */
  plan: ChorusPlan;
  expression: Expression;
  /** 0 = swung eighths, 1 = even eighths; in between while the feel changes. */
  straight: number;
  isEnding: boolean;
}

/** A hit resolved to an absolute song beat (count-in excluded). */
export interface ResolvedHit {
  beat: number;
  /** True when the hit anticipates the ending bar: the band holds it instead of going on. */
  final: boolean;
  /** How long the band holds it, in beats: up to the next hit, at most one beat; a final hit rings. */
  length: number;
  strength: HitStrength;
  /** True for the break that announces a change of feel: the band stops, the drummer fills alone. */
  isBreak?: boolean;
}

/** True if the chords of a bar do not fit the usual places: one, or two with the second at the split. */
export const isBusy = (bar: Bar): boolean => bar.slots.length > 2 || (bar.slots.length === 2 && bar.slots[1].beat !== bar.meter.split);
