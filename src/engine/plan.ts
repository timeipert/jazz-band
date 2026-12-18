// The bandleader: plans every four-bar phrase before the musicians play it.
// Piano, bass and drums read the same plan, so they share a rhythmic idea,
// know the role of the phrase and never fill at the same time.
//
// A chorus is divided into phrases of four bars, each with two two-bar figures
// of the pianist. Over an eight-bar period the figures grow from sparse to
// dense (ARC); a figure is repeated at most once, then a related one follows.
// The last phrase of a chorus leads into the next one.
//
// Positions are counted in eighths from the start of the phrase: 0–7 is its
// first bar, 8–15 the second, and so on.

import { defaultRhythm, library as figuresOf } from "./figures";
import type { Figure, RhythmSettings, Stab } from "./figures";
import { drawCell, drawHalfCell, halfPrior, prior, situationOf } from "./cells";
import type { Cell } from "./cells";
import { RESPONSE } from "./response";
import { hitLength } from "./timeline";
import type { Timeline } from "./timeline";
import type { Rng } from "./rng";
import { isBusy } from "./types";
import type { Bar, Feel } from "./types";

export const PHRASE_BARS = 4;

/**
 * Factor on the wanted number of strokes for each two bars of an eight-bar
 * period: sparse at its start, densest in bars 7–8. Comping teaching commonly
 * describes this as leaving room where the soloist starts a phrase and filling
 * where the soloist rests; the values are a starting point to be tuned by ear.
 */
export const ARC = [0.7, 1, 0.85, 1.35];

/** Phrases without any triplet colour that must follow a phrase with one: three triplet phrases in a row sound like a habit. */
export const TRIPLET_COOLDOWN = 2;

/** Ghost-note positions (beats within two bars) with triplet partials, and straight ones without. */
const GHOSTS_TRIPLET = [[1 + 2 / 3, 6.5], [2.5, 5 + 2 / 3], [0.5, 3 + 2 / 3], [3 + 2 / 3, 7 + 2 / 3], [1 + 1 / 3, 5.5]];
const GHOSTS_STRAIGHT = [[1.5, 6.5], [2.5, 5.5], [0.5, 3.5], [3.5, 7.5], [1.5, 5.5]];

/** Chance that the second four bars of an eight-bar period answer with the rhythm of the first four (bar for bar). */
export const ANSWER_CHANCE = 0.7;
/** Chance that a first phrase of a later period recalls the rhythm of the period before (the A of an AAB form). */
export const RECALL_CHANCE = 0.45;
/** An echoed cell must still be at least this plausible in its new situation (prior; 1.5 is neutral). */
const ECHO_MIN_PRIOR = 0.4;

/** Share of the strokes of one figure that the other has on the same eighths, 0 to 1. */
function related(a: Stab[] | undefined, b: Stab[]): number {
  if (!a?.length || !b.length) return 0;
  const at = new Set(a.map(([p]) => p));
  return b.filter(([p]) => at.has(p)).length / Math.max(a.length, b.length);
}

export type { Stab };

export type Role = "statement" | "repeat" | "build";

export interface Phrase {
  /** Index of the first bar in the song. */
  startBar: number;
  bars: Bar[];
  role: Role;
  /** Primary feel of this phrase. */
  feel: Feel;
  /** True when the band plays a two-feel (half-time) in this phrase. */
  twoFeel: boolean;
  /** True when the band plays a bossa nova in this phrase. */
  bossa: boolean;
  /** Id of the first two-bar figure of the phrase (figures.ts). */
  figure: string;
  /** Ids of the two-bar figures of the phrase, one per two bars. */
  figures: string[];
  /** The pianist's figure for the whole phrase. */
  stabs: Stab[];
  /** Positions on which the drummer may double the pianist. */
  doubles: number[];
  /** Positions in the pianist's gaps on which the drummer may answer. */
  answer: number[];
  /** Soft snare notes, as beat positions within a two-bar group (triplet partials). */
  ghosts: number[];
  /** True when the drum fill of this phrase has to be built from straight eighths (no triplets). */
  straightFill: boolean;
  /** True when this phrase carries a triplet colour: a bass drop, a triplet drum fill or triplet ghost notes. */
  triplets: boolean;
  /** Who fills at the end of the phrase. At most one musician does. */
  fill: "none" | "drums" | "bass";
  /** What the bass plays on beat 3 of a two-feel bar, the same for the whole phrase. */
  bassPattern: "fifth" | "third";
}

/**
 * A repetition with one small change that keeps the figure recognisable: one
 * stroke is left out. Strokes are never moved; a shifted figure sounds like a
 * mistake.
 */
function thin(stabs: Stab[], rng: Rng): Stab[] {
  if (stabs.length < 3) return stabs;
  const i = rng.int(1, stabs.length - 1);
  return stabs.filter((_, k) => k !== i);
}

/** The last phrase of a chorus pushes into the next one on the "and" of beat 4, if there is room. */
function push(stabs: Stab[], eighths: number): Stab[] {
  return stabs.some(([p]) => p >= 2 * eighths - 3) ? stabs : [...stabs, [2 * eighths - 1, 2] as Stab];
}

/**
 * How many harmonies of two-chord bars a figure leaves unplayed. A chord counts
 * as heard if a stroke falls in its half of the bar, anticipation included.
 */
export function unheard(stabs: Stab[], bars: Bar[]): number {
  let missed = 0;
  bars.forEach((bar, k) => {
    if (bar.slots.length !== 2 || isBusy(bar)) return;
    const eighths = (bar.meter?.beats ?? 4) * 2;
    const split = (bar.meter?.split ?? 2) * 2;
    // The figure is two bars long and repeats.
    const base = (k % 2) * eighths;
    for (const [from, to] of [[base - 1, base + split - 1], [base + split - 1, base + eighths - 1]]) {
      if (!stabs.some(([p]) => (p >= from && p < to) || (from < 0 && p === 2 * eighths - 1))) missed++;
    }
  });
  return missed;
}

/** True when the swing figures were changed in the Rhythm view: then they are played, not the cell model. */
function ownSwing(rhythm: RhythmSettings, style = "swing"): boolean {
  return rhythm.own.some((f) => f.style === style) || Object.entries(rhythm.weights).some(([id, w]) => id.startsWith(`${style}: `) && w !== 1);
}

export function planPhrases(timeline: Timeline, rng: Rng, rhythm: RhythmSettings = defaultRhythm()): Phrase[] {
  const phrases: Phrase[] = [];
  const songBars = timeline.bars.filter((b) => !b.isEnding);
  let motif: Figure | undefined;
  const used: string[] = [];
  let motifChorus = -1;
  let lastBassFill = -2;
  let motifRun = 0;
  const cellHistory: string[] = [];
  /** The cell of every bar of the song so far, by chorus and bar of the form: the memory of longer phrases. */
  const cellAt = new Map<string, Cell>();
  let lastPush = false;
  /** Phrases since the last one with a triplet colour. */
  let sinceTriplet = TRIPLET_COOLDOWN;

  for (let at = 0; at < songBars.length; ) {
    const first = songBars[at];
    // A phrase has one metre: a change of time starts a new one.
    const ahead = songBars.slice(at, at + PHRASE_BARS);
    const stop = ahead.findIndex((b) => b.chorus !== first.chorus || b.meter.sig !== first.meter.sig);
    const bars = stop < 0 ? ahead : ahead.slice(0, stop);
    at += bars.length;
    const sig = first.meter.sig;
    const common = sig === "4/4";
    const eighths = first.beats * 2;

    const chorusBars = songBars.filter((b) => b.chorus === first.chorus).length;
    const last = first.formBar + bars.length - 1 >= chorusBars;
    const role: Role = last ? "build" : first.formBar === 1 ? "statement" : "repeat";
    const feel = first.plan.bass;
    const twoFeel = feel === "halftime";
    const bossa = feel === "bossa";
    const straightFeel = bossa || feel === "samba" || feel === "afro" || feel === "funk";
    const mean = (key: "density" | "ornaments" | "kicks") => bars.reduce((s, b) => s + b.expression[key], 0) / bars.length;
    const [density, ornaments, kicks] = [mean("density"), mean("ornaments"), mean("kicks")];

    const choice = !common
      ? figuresOf(rhythm, sig)
      : feel === "bossa" || feel === "samba" || feel === "ballad" || feel === "afro" || feel === "funk"
      ? figuresOf(rhythm, feel)
      : twoFeel
        ? [...figuresOf(rhythm, "twoFeel"), ...(density > 0.6 ? figuresOf(rhythm, "swing") : [])]
        : figuresOf(rhythm, "swing");
    const wanted = !common
      ? (RESPONSE.strokesSwing(density) * first.beats) / 4
      : feel === "bossa"
        ? RESPONSE.strokesBossa(density)
        : feel === "samba"
          ? RESPONSE.strokesSamba(density)
          : feel === "ballad"
            ? RESPONSE.strokesBallad(density)
            : feel === "afro"
              ? RESPONSE.strokesAfro(density)
              : feel === "funk"
                ? RESPONSE.strokesFunk(density)
                : twoFeel
                  ? RESPONSE.strokesTwoFeel(density)
                  : RESPONSE.strokesSwing(density);
    let stabs: Stab[] = [];
    const figureIds: string[] = [];
    if (common && (feel === "swing" || feel === "halftime") && (twoFeel ? !ownSwing(rhythm, "twoFeel") : !ownSwing(rhythm))) {
      // Swing: one rhythm cell per bar, drawn from the cell model (cells.ts).
      bars.forEach((bar, k) => {
        const before = songBars[bar.index - 1];
        const pushedIn = !!before && before.chorus === bar.chorus ? lastPush : false;
        const situation = situationOf(bar, before, songBars[bar.index + 1], pushedIn);
        // The eight-bar arc, softened: it shapes the density, the rules set the places.
        const arc = 1 + (ARC[Math.floor(((bar.formBar - 1) % 8) / 2)] - 1) * 0.6;
        const draw = twoFeel ? drawHalfCell : drawCell;
        const choice = { density: (wanted / 2) * (twoFeel ? 1.3 : 1) * (rhythm.vary ? arc : 1), history: cellHistory, counts: rhythm.cells, split: bar.meter.split };
        // Longer phrases: bars five to eight answer bars one to four with the same rhythm (the
        // last bar of the period is free: it closes or pushes on), and the first phrase of a
        // later period recalls the period before. The echo needs a plausible cell in the new
        // situation, and a chorus does not echo into its very last bar.
        const place = (bar.formBar - 1) % 8;
        const lastOfChorus = bar.formBar >= chorusBars;
        const source = place >= 4 && place < 7 ? bar.formBar - 4 : place < 4 && bar.formBar > 8 ? bar.formBar - 8 : undefined;
        const echoed = source !== undefined && !lastOfChorus && rhythm.vary ? cellAt.get(`${bar.chorus}:${source}`) : undefined;
        const plausible = echoed && (twoFeel ? halfPrior : prior)(echoed, situation, bar.meter.split) >= ECHO_MIN_PRIOR;
        const echo = plausible && rng.chance(place >= 4 ? ANSWER_CHANCE : RECALL_CHANCE) ? echoed : undefined;
        const cell = echo ?? draw(situation, { ...choice, density: choice.density * (place === 7 ? 1.25 : 1) }, rng);
        cellAt.set(`${bar.chorus}:${bar.formBar}`, cell);
        cellHistory.push(cell.id);
        lastPush = cell.stabs.some(([q]) => q === 7);
        stabs.push(...cell.stabs.map(([q, l]) => [q + k * eighths, l] as Stab));
        if (k % 2 === 0) figureIds.push(`cell: ${cell.name}`);
      });
    } else {
      const halves: Stab[][] = [];
        for (let h = 0; h * 2 < bars.length; h++) {
        const pair = bars.slice(h * 2, h * 2 + 2);
        const slot = Math.floor(((pair[0].formBar - 1) % 8) / 2);
        const target = wanted * (rhythm.vary ? ARC[slot] : 1);
        const keep =
          motif &&
          motifChorus === first.chorus &&
          motifRun < 2 &&
          choice.some((f) => f.id === motif!.id) &&
          Math.abs(motif.stabs.length - target) <= 1.2 &&
          // Changes within the bars are heard only if the figure has strokes there.
          (unheard(motif.stabs, pair) <= 1 || target < 1.5);
        if (keep) motifRun++;
        else {
          const previous = motif;
          // Recently used figures are less likely, so the choruses differ. A figure that
          // misses chords of these bars is less likely; strokes are never pushed into it.
          motif = rng.weighted(choice, (f) =>
            f.id === previous?.id && choice.length > 1
              ? 0
              : f.weight *
                Math.exp(-((f.stabs.length - target) ** 2) / 1.5) *
                Math.exp(-unheard(f.stabs, pair) * 2) *
                (1 + 1.5 * related(previous?.stabs, f.stabs)) *
                (used.slice(-4).includes(f.id) ? 0.15 : 1),
          );
          used.push(motif.id);
          motifChorus = first.chorus;
          motifRun = 1;
        }
        let half = motif!.stabs;
        // A figure heard right before comes back with one stroke left out.
        if (keep && rhythm.vary) half = thin(half, rng);
        // The end of a period, and always the end of a chorus, pushes into the next bar.
        const lastHalf = (h + 1) * 2 >= bars.length;
        if (rhythm.vary && common && !twoFeel && !straightFeel && feel !== "ballad" && lastHalf && (role === "build" || (slot === 3 && rng.chance(0.5)))) half = push(half, eighths);
        halves.push(half);
        figureIds.push(motif!.id);
      }
      stabs = halves.flatMap((half, k) => half.map(([p, l]) => [p + k * 2 * eighths, l] as Stab));
      stabs = stabs.filter(([p]) => p < bars.length * eighths);
    }

    // The fill at the end of the phrase. None where a hit already marks the end.
    const lastBar = bars[bars.length - 1];
    const end = lastBar.start + lastBar.beats;
    const hasHit = timeline.hits.some((h) => h.beat >= lastBar.start && h.beat < end + hitLength(h) - 1);
    let fill: Phrase["fill"] = "none";
    const any = role === "build" ? 0.85 : role === "repeat" ? 0.65 : 0.35;
    // A change of feel is always announced by the drummer.
    const after = songBars[first.index + bars.length];
    const feelChanges = !!after && after.plan.drums !== bars[bars.length - 1].plan.drums;
    if (!hasHit && (rng.chance(any) || feelChanges)) {
      // A bass triplet drop belongs to swing / half-time: never in two neighbouring phrases.
      const canDrop = (feel === "swing" || feel === "halftime") && !feelChanges && phrases.length - lastBassFill > 1 && sinceTriplet >= TRIPLET_COOLDOWN;
      fill = canDrop && rng.chance(RESPONSE.bassFill(ornaments)) ? "bass" : "drums";
    }
    // Triplets (bass drop, drum fill, ghost notes) never carry three phrases in a row.
    const straightFill = straightFeel || sinceTriplet < TRIPLET_COOLDOWN;
    const ghosts = rng.pick(straightFill ? GHOSTS_STRAIGHT : GHOSTS_TRIPLET);
    const swingFill = common && !twoFeel && !straightFeel && feel !== "ballad";
    const triplets = fill === "bass" || (fill === "drums" && swingFill && !straightFill) || ghosts.some((g) => Math.abs(g * 3 - Math.round(g * 3)) < 1e-9 && Math.abs(g * 2 - Math.round(g * 2)) > 1e-9);
    sinceTriplet = triplets ? 0 : sinceTriplet + 1;
    if (fill === "bass") lastBassFill = phrases.length;

    // The pianist leaves the last beats free for the fill.
    if (fill !== "none") stabs = stabs.filter(([p]) => p < bars.length * eighths - 4 || p === bars.length * eighths - 1);

    // Drums: double the offbeats of the figure, answer in its gaps (bars 2 and 4).
    const offbeats = stabs.filter(([p]) => p % 2 === 1).map(([p]) => p);
    // The drummer doubles every other offbeat of the pianist, and always the push into the next bar.
    const doubles = offbeats.filter((p, i) => i % 2 === 0 || p % eighths === eighths - 1);
    const figure = rng.pick([[5], [3, 6], [7], [5, 7], [1]]);
    const answer = [eighths, 3 * eighths]
      .flatMap((bar) => figure.filter((p) => p < eighths).map((p) => bar + p))
      .filter((p) => p < bars.length * eighths && !stabs.some(([q]) => Math.abs(q - p) < 2));

    phrases.push({
      startBar: first.index,
      bars,
      role,
      feel,
      twoFeel,
      bossa,
      figure: figureIds[0],
      figures: figureIds,
      stabs,
      doubles: kicks > 0 ? doubles : [],
      answer: kicks > 0 ? answer : [],
      ghosts,
      straightFill,
      triplets,
      fill,
      bassPattern: rng.chance(0.75) ? "fifth" : "third",
    });
  }
  return phrases;
}
