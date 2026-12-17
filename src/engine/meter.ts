// Time signatures. All positions in the engine are counted in quarter notes
// ("beats"), so a bar of 6/8 is three beats long.

export interface Meter {
  sig: string;
  /** Length of a bar in quarter notes. */
  beats: number;
  /** Where the second chord of a two-chord bar starts. */
  split: number;
  /** The pulse groups of a bar, in quarter notes; 5/4 is felt as 3 + 2. */
  groups: number[];
  /** 6/8 and 12/8: dotted-quarter pulse with even eighths. */
  compound: boolean;
}

const meter = (sig: string, split: number, groups: number[], compound = false): Meter => ({
  sig,
  beats: groups.reduce((a, b) => a + b, 0),
  split,
  groups,
  compound,
});

export const METERS: Record<string, Meter> = Object.fromEntries(
  [
    meter("4/4", 2, [2, 2]),
    meter("3/4", 2, [3]),
    meter("2/4", 1, [2]),
    meter("5/4", 3, [3, 2]),
    meter("6/4", 3, [3, 3]),
    meter("7/4", 4, [4, 3]),
    meter("2/2", 2, [2, 2]),
    meter("3/2", 2, [2, 2, 2]),
    meter("6/8", 1.5, [1.5, 1.5], true),
    meter("12/8", 3, [1.5, 1.5, 1.5, 1.5], true),
  ].map((m) => [m.sig, m]),
);

export const COMMON = METERS["4/4"];

export function meterOf(sig: string | undefined): Meter {
  if (sig === undefined) return COMMON;
  const found = Object.hasOwn(METERS, sig) ? METERS[sig] : undefined;
  if (!found) throw new Error(`${sig} time is not supported`);
  return found;
}

/** Start of each group within the bar. */
export const groupStarts = (m: Meter) => m.groups.map((_, i) => m.groups.slice(0, i).reduce((a, b) => a + b, 0));

export const MAX_CHORDS = 4;

/** The beat of each of `count` chord symbols in a bar. */
export function chordBeats(meter: Meter, count: number): number[] {
  if (count <= 1) return [0];
  if (count === 2) return [0, meter.split];
  // Three chords in 4/4 sit on 1, 3 and 4.
  if (count === 3 && meter.beats === 4) return [0, 2, 3];
  return Array.from({ length: count }, (_, i) => Math.floor((i * meter.beats * 2) / count) / 2);
}
