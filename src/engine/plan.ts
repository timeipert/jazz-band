// The bandleader: plans every four-bar phrase before the musicians play it.
// Piano, bass and drums read the same plan, so they share a rhythmic idea,
// know the role of the phrase and never fill at the same time.
//
// A chorus is divided into phrases of four bars. The first phrase states a
// two-bar motif, the middle phrases repeat it with a small change, the last
// phrase develops it and leads into the next chorus. Each chorus has its own motif.
//
// Positions are counted in eighths from the start of the phrase: 0–7 is its
// first bar, 8–15 the second, and so on.

import { RESPONSE } from "./response";
import { hitLength } from "./timeline";
import type { Timeline } from "./timeline";
import type { Rng } from "./rng";
import { BEATS_PER_BAR } from "./types";
import type { Bar } from "./types";

export const PHRASE_BARS = 4;

/** [position in eighths, length in eighths] */
export type Stab = [number, number];

export type Role = "statement" | "repeat" | "build";

export interface Phrase {
  /** Index of the first bar in the song. */
  startBar: number;
  bars: Bar[];
  role: Role;
  /** True when the band plays a two-feel (half-time) in this phrase. */
  twoFeel: boolean;
  /** True when the band plays a bossa nova in this phrase. */
  bossa: boolean;
  /** The pianist's figure for the whole phrase. */
  stabs: Stab[];
  /** Positions on which the drummer may double the pianist. */
  doubles: number[];
  /** Positions in the pianist's gaps on which the drummer may answer. */
  answer: number[];
  /** Soft snare notes, as beat positions within a two-bar group (triplet partials). */
  ghosts: number[];
  /** Who fills at the end of the phrase. At most one musician does. */
  fill: "none" | "drums" | "bass";
  /** What the bass plays on beat 3 of a two-feel bar, the same for the whole phrase. */
  bassPattern: "fifth" | "third";
}

interface Motif {
  name: string;
  stabs: Stab[];
  weight: number;
}

/** Two-bar figures for swing, in the spare style of Wynton Kelly and Red Garland. */
const SWING_MOTIFS: Motif[] = [
  { name: "charleston twice", stabs: [[0, 1], [3, 1], [8, 1], [11, 1]], weight: 2.5 },
  { name: "and-of-2, tied and-of-4", stabs: [[3, 1], [7, 3], [13, 1]], weight: 2.5 },
  { name: "quiet bar, then anticipation", stabs: [[11, 1], [15, 2]], weight: 1.5 },
  { name: "Garland: and-of-4 in both bars", stabs: [[7, 2], [15, 2]], weight: 2 },
  { name: "reverse charleston", stabs: [[1, 1], [4, 1], [9, 1], [12, 1]], weight: 1 },
  { name: "and-of-2, and-of-3 / beat 3", stabs: [[3, 1], [5, 1], [12, 2]], weight: 1.5 },
  { name: "sparse offbeats", stabs: [[5, 1], [13, 2]], weight: 2 },
  { name: "call and short answer", stabs: [[0, 1], [3, 1], [6, 1], [9, 1], [15, 2]], weight: 1 },
  { name: "long chord, late answer", stabs: [[0, 6], [11, 1]], weight: 1.2 },
  { name: "beat 2, and-of-3", stabs: [[2, 1], [5, 1], [10, 1], [13, 1]], weight: 1.2 },
  { name: "and-of-1 pushes", stabs: [[1, 3], [9, 1], [12, 2]], weight: 1 },
  { name: "three against four", stabs: [[0, 1], [3, 1], [6, 1], [9, 1], [12, 1]], weight: 0.8 },
  { name: "beat 4 to beat 2", stabs: [[6, 2], [10, 1], [15, 2]], weight: 1 },
  { name: "quiet first bar, busy second", stabs: [[5, 1], [9, 1], [11, 1], [15, 2]], weight: 1 },
  { name: "busy first bar, held second", stabs: [[1, 1], [3, 1], [6, 1], [9, 6]], weight: 1 },
  { name: "beats 1 and 4", stabs: [[0, 2], [6, 1], [14, 1]], weight: 0.8 },
  { name: "single push", stabs: [[7, 4]], weight: 0.8 },
  { name: "and-of-4, and-of-2", stabs: [[7, 2], [11, 2]], weight: 1.2 },
  { name: "one chord per two bars", stabs: [[0, 8]], weight: 0.8 },
  { name: "late single chord", stabs: [[11, 4]], weight: 0.6 },
  { name: "running offbeats", stabs: [[1, 1], [3, 1], [6, 1], [9, 1], [11, 1], [14, 1]], weight: 1 },
  { name: "busy conversation", stabs: [[0, 1], [3, 1], [5, 1], [8, 1], [11, 1], [13, 1]], weight: 1 },
  { name: "full", stabs: [[0, 1], [2, 1], [5, 1], [7, 1], [10, 1], [13, 1], [15, 2]], weight: 0.9 },
  { name: "full, on the beat and off", stabs: [[1, 1], [4, 1], [7, 1], [9, 1], [12, 1], [15, 2]], weight: 0.9 },
];

/** Two-bar figures for bossa nova, in even eighths. */
const BOSSA_MOTIFS: Motif[] = [
  { name: "clave-like", stabs: [[0, 2], [3, 2], [6, 2], [10, 2], [13, 2]], weight: 3 },
  { name: "reversed", stabs: [[2, 2], [4, 2], [8, 2], [11, 2], [14, 2]], weight: 1.5 },
  { name: "syncopated push", stabs: [[0, 2], [3, 3], [7, 2], [11, 2], [14, 1]], weight: 2 },
  { name: "sparse", stabs: [[0, 4], [5, 2], [10, 4]], weight: 1.5 },
  { name: "partido-like", stabs: [[1, 2], [3, 1], [6, 2], [9, 2], [12, 2], [14, 1]], weight: 1 },
];

/** Two-bar figures for a two-feel: mostly held chords on the downbeat. */
const TWO_FEEL_MOTIFS: Motif[] = [
  { name: "held downbeats", stabs: [[0, 6], [8, 6]], weight: 3 },
  { name: "held, then anticipation", stabs: [[0, 6], [15, 2]], weight: 2 },
  { name: "charleston, held", stabs: [[0, 3], [3, 4], [8, 6]], weight: 1.5 },
  { name: "one chord per two bars", stabs: [[0, 8]], weight: 1.5 },
  { name: "held, and-of-2 in bar 2", stabs: [[0, 6], [11, 4]], weight: 1.5 },
];

/** Small changes that keep a figure recognisable. */
function vary(stabs: Stab[], rng: Rng): Stab[] {
  const out = stabs.map(([p, l]) => [p, l] as Stab);
  const i = rng.int(0, out.length - 1);
  const free = (p: number) => p >= 0 && p <= 15 && !out.some(([q]) => Math.abs(q - p) < 2);
  const kind = rng.weighted(["drop", "move", "length", "add", "answer"], () => 1);
  if (kind === "drop" && out.length > 2) out.splice(i, 1);
  else if (kind === "move") {
    const moved = out[i][0] + (rng.chance(0.5) ? 1 : -1);
    if (free(moved)) out[i][0] = moved;
  } else if (kind === "length") {
    out[i][1] = out[i][1] > 1 ? 1 : 4; // a short stab becomes a held chord or the reverse
  } else if (kind === "add") {
    const extra = rng.pick([1, 2, 5, 6, 9, 12, 13]);
    if (free(extra)) out.push([extra, 1]);
  } else {
    // Keep the first bar, let the second bar answer it shifted by a beat.
    const answered = out.map(([p, l]) => (p >= 8 && free(p + 2) ? ([p + 2, l] as Stab) : ([p, l] as Stab)));
    return answered.sort((a, b) => a[0] - b[0]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** Adds one stab in the second bar of the figure, the development of the last phrase. */
function develop(stabs: Stab[]): Stab[] {
  const free = [15, 13, 11].find((p) => !stabs.some(([q]) => Math.abs(q - p) < 2));
  return free === undefined ? stabs : [...stabs, [free, free === 15 ? 2 : 1] as Stab].sort((a, b) => a[0] - b[0]);
}

export function planPhrases(timeline: Timeline, rng: Rng): Phrase[] {
  const phrases: Phrase[] = [];
  const songBars = timeline.bars.filter((b) => !b.isEnding);
  let motif: Motif | undefined;
  const used: Motif[] = [];
  let motifChorus = -1;
  let lastBassFill = -2;
  let motifAge = 0;

  for (let at = 0; at < songBars.length; ) {
    const first = songBars[at];
    const bars = songBars.slice(at, at + PHRASE_BARS).filter((b) => b.chorus === first.chorus);
    at += bars.length;

    const chorusBars = songBars.filter((b) => b.chorus === first.chorus).length;
    const last = first.formBar + bars.length - 1 >= chorusBars;
    const role: Role = last ? "build" : first.formBar === 1 ? "statement" : "repeat";
    const twoFeel = first.plan.bass === "halftime";
    const bossa = first.plan.bass === "bossa";
    const mean = (key: "density" | "ornaments" | "kicks") => bars.reduce((s, b) => s + b.expression[key], 0) / bars.length;
    const [density, ornaments, kicks] = [mean("density"), mean("ornaments"), mean("kicks")];

    // A motif lasts two phrases at most; the density curve can change it earlier.
    const twoFeelLibrary = density > 0.6 ? [...TWO_FEEL_MOTIFS, ...SWING_MOTIFS] : TWO_FEEL_MOTIFS;
    const library = bossa ? BOSSA_MOTIFS : twoFeel ? twoFeelLibrary : SWING_MOTIFS;
    const wanted = bossa ? RESPONSE.strokesBossa(density) : twoFeel ? RESPONSE.strokesTwoFeel(density) : RESPONSE.strokesSwing(density);
    if (!motif || motifChorus !== first.chorus || motifAge >= 2 || !library.includes(motif) || Math.abs(motif.stabs.length - wanted) > 1.5) {
      const previous = motif;
      // Recently used figures are less likely, so the choruses differ.
      motif = rng.weighted(library, (m) =>
        m === previous ? 0 : m.weight * Math.exp(-((m.stabs.length - wanted) ** 2) / 1.5) * (used.slice(-4).includes(m) ? 0.15 : 1),
      );
      used.push(motif);
      motifChorus = first.chorus;
      motifAge = 0;
    }
    motifAge++;

    const a = motif.stabs;
    const halves: [Stab[], Stab[]] =
      role === "statement" ? [a, a] : role === "repeat" ? [a, vary(a, rng)] : [vary(a, rng), twoFeel || bossa ? vary(a, rng) : develop(a)];
    let stabs: Stab[] = halves.flatMap((half, k) => half.map(([p, l]) => [p + k * 16, l] as Stab));
    stabs = stabs.filter(([p]) => p < bars.length * 8);

    // The fill at the end of the phrase. None where a hit already marks the end.
    const end = (first.index + bars.length) * BEATS_PER_BAR;
    const hasHit = timeline.hits.some((h) => h.beat >= end - BEATS_PER_BAR && h.beat < end + hitLength(h) - 1);
    let fill: Phrase["fill"] = "none";
    const any = role === "build" ? 0.85 : role === "repeat" ? 0.65 : 0.35;
    // A change of feel is always announced by the drummer.
    const after = songBars[first.index + bars.length];
    const feelChanges = !!after && after.plan.drums !== bars[bars.length - 1].plan.drums;
    if (!hasHit && (rng.chance(any) || feelChanges)) {
      // A bass triplet drop is a special colour: never in two neighbouring phrases.
      fill = !feelChanges && phrases.length - lastBassFill > 1 && rng.chance(RESPONSE.bassFill(ornaments)) ? "bass" : "drums";
    }
    if (fill === "bass") lastBassFill = phrases.length;

    // The pianist leaves the last beats free for the fill.
    if (fill !== "none") stabs = stabs.filter(([p]) => p < bars.length * 8 - 4 || p === bars.length * 8 - 1);

    // Drums: double the offbeats of the figure, answer in its gaps (bars 2 and 4).
    const offbeats = stabs.filter(([p]) => p % 2 === 1).map(([p]) => p);
    const doubles = offbeats.filter((_, i) => i % 2 === 0);
    const figure = rng.pick([[5], [3, 6], [7], [5, 7], [1]]);
    const answer = [8, 24]
      .flatMap((bar) => figure.map((p) => bar + p))
      .filter((p) => p < bars.length * 8 && !stabs.some(([q]) => Math.abs(q - p) < 2));

    phrases.push({
      startBar: first.index,
      bars,
      role,
      twoFeel,
      bossa,
      stabs,
      doubles: kicks > 0 ? doubles : [],
      answer: kicks > 0 ? answer : [],
      ghosts: rng.pick([[1 + 2 / 3, 6.5], [2.5, 5 + 2 / 3], [0.5, 3 + 2 / 3], [3 + 2 / 3, 7 + 2 / 3], [1 + 1 / 3, 5.5]]),
      fill,
      bassPattern: rng.chance(0.75) ? "fifth" : "third",
    });
  }
  return phrases;
}
