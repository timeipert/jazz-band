// The rules that choose chord voicings, each with a name, so that the page can
// show them, switch them off and weight them. A rule adds "penalty points" to a
// voicing; of all voicings of a phrase the sequence with the fewest points wins.

export const RULE_GROUPS = [
  { id: "family", title: "Kinds of voicing" },
  { id: "shape", title: "Shape of one chord" },
  { id: "leading", title: "From chord to chord" },
  { id: "colour", title: "Colour and chance" },
] as const;
export type RuleGroup = (typeof RULE_GROUPS)[number]["id"];

export const RULES = [
  { id: "shell", group: "family", label: "Shells", help: "3rd and 7th, at most one colour note." },
  { id: "rootless", group: "family", label: "Rootless four-note", help: "The standard left-hand voicings without the root." },
  { id: "rich", group: "family", label: "Rich shapes", help: "Quartal stacks, upper structures, #11 and altered tensions." },
  { id: "spread", group: "family", label: "Two-handed spread", help: "Guide tones below, three colour notes above." },

  { id: "register", group: "shape", label: "Follow the register line", help: "The top note stays near the height the Register line asks for." },
  { id: "muddy", group: "shape", label: "No muddy low intervals", help: "Close intervals are not placed too low." },
  { id: "gaps", group: "shape", label: "No holes", help: "Neighbouring notes are not more than a fifth apart." },
  { id: "doubled", group: "shape", label: "No doubled notes", help: "Each note name appears once." },
  { id: "cluster", group: "shape", label: "No clusters", help: "No three notes within a few steps." },
  { id: "ceiling", group: "shape", label: "Top not above D5", help: "A higher top note sounds thin and shrill." },
  { id: "semitoneTop", group: "shape", label: "No half step on top", help: "The two highest notes are not a half step apart." },
  { id: "melody", group: "shape", label: "Stay under the melody", help: "Avoids placing voicings above the melody or rubbing a half step against it." },

  { id: "stepTop", group: "leading", label: "Top note moves by step", help: "The highest note forms a line without leaps." },
  { id: "bottom", group: "leading", label: "Lowest note stays close", help: "The bottom of the hand does not jump." },
  { id: "inner", group: "leading", label: "All notes move little", help: "Each note goes to a near neighbour." },
  { id: "guideLine", group: "leading", label: "Guide tones connect", help: "The 7th of one chord moves by step to the 3rd of the next (or the 3rd to the 7th): the line that makes changes sound inevitable." },
  { id: "noRepeat", group: "leading", label: "Change a repeated chord", help: "The same chord struck again gets a different voicing." },
  { id: "thickness", group: "leading", label: "Steady number of notes", help: "No sudden change from two notes to five." },
  { id: "jumps", group: "leading", label: "Jumps to a new register", help: "Where the Register line asks for it, one chord may leap." },

  { id: "approach", group: "colour", label: "Approach chords", help: "A half step off, just before a new chord. Needs Harmony colour." },
  { id: "passing", group: "colour", label: "Passing chords", help: "A scale step up and back on a held chord. Needs Harmony colour." },
  { id: "chance", group: "colour", label: "Chance", help: "Random variation between equally good voicings." },
] as const satisfies readonly { id: string; group: RuleGroup; label: string; help: string }[];

export type RuleId = (typeof RULES)[number]["id"];

/** Weight per rule: 1 is the built-in strength, 0 switches the rule off. */
export type RuleWeights = Record<RuleId, number>;

export const DEFAULT_WEIGHTS = Object.fromEntries(RULES.map((r) => [r.id, 1])) as RuleWeights;

export function ruleLabel(id: RuleId): string {
  return RULES.find((r) => r.id === id)!.label;
}

/** Penalty points per rule; rules that do not apply are absent. */
export type Penalties = Partial<Record<RuleId, number>>;

export function total(p: Penalties): number {
  let sum = 0;
  for (const id in p) sum += p[id as RuleId]!;
  return sum;
}
