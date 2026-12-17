# Plan: a more natural comping rhythm

What this is for: a research and work plan for the rhythm of the chord instrument (piano, guitar),
the part of the band that still sounds least natural (state 2026-12-17, commit 7d9817d).
Who it is for: whoever continues work on `src/engine/plan.ts`, `src/engine/figures.ts` and
`src/engine/comping.ts`. Where to start: section 1 (what the code does and why it sounds stiff), then
section 3 (the model) and section 4 (steps in order). Authoritative for the code is the code; this file records the plan and
the reasons.

Terms used here:

- **Comping:** the chords that the pianist or guitarist plays behind a soloist (from "accompanying").
- **Stroke:** one struck chord. **Figure:** a fixed two-bar pattern of strokes (`figures.ts`).
- **Eighth position:** place in a bar counted in eighths, 0 = beat 1, 1 = "and" of 1, … 7 = "and" of 4.
- **Anticipation:** a chord of the next bar struck early, mostly on the "and" of 4.
- **Harmonic rhythm:** where the chords change (every bar, twice per bar, every two bars).
- **Period:** eight bars, two four-bar phrases.
- **Seed / take:** the number that fixes every chance decision; the same seed plays the same again.

## 1. Where the stiffness comes from (state 2026-12-17)

Measured on the built-in schemes (blues in F, rhythm changes) and read from the code:

1. **Figures are chosen by stroke count, not by what the bar needs.** The planner wants a number of
   strokes (from the density curve and the eight-bar arc `ARC`) and picks the figure whose count is
   closest. Whether the chord changes on beat 1, on beat 3 or not at all only enters as a penalty for
   unplayed chords (`unheard`).
2. **Sparse figures avoid beat 1.** Of the swing figures with one or two strokes, only "One chord per
   two bars" and "Long chord, late answer" strike beat 1; the others ("Sparse offbeats", "And of 4,
   both bars", "Quiet bar, then push", "Single push", "Late single chord") are all offbeats. Because
   the arc starts each period sparse, the start of a period, where a pianist often sets the new chord
   on the 1, almost never gets it.
3. **Two-bar blocks.** A figure fills exactly two bars and is placed on bar 1–2, 3–4, …; a rhythmic
   idea never spans a bar line in other places, and a phrase cannot start with a one-bar gesture.
4. **No partner.** Real comping answers a soloist: sparse while the soloist plays a line, more where
   the soloist breathes. The app has no soloist (unless a melody is written), so the arc is a fixed
   guess (factors 0.7, 1, 0.85, 1.35) and the same for every period.
5. **Figure ids, not rhythmic logic, carry the continuity.** "Related" figures share eighth positions
   (since 2026-12-17), but there is no notion of a motif that is developed (shifted, shortened,
   answered), which is what makes human comping sound like speech.

## 2. What is known and which data exist (searched 2026-12-17)

- **No open corpus of piano comping rhythms was found.** The large jazz piano datasets hold piano as
  soloist: PiJAMA (Edwards, Dixon, Benetos 2023: over 200 hours of solo jazz piano, transcribed to
  MIDI automatically, CC-BY 4.0) and the Jazz Trio Database (Cheston et al. 2024: 44.5 hours of
  piano solos with bass and drums; onsets, beats and downbeats per musician; annotations on GitHub,
  audio only for approved research). JTD is useful for the **drums and bass** behind a soloist and
  for timing between players, not for piano comping.
- **Soloist phrases:** the Weimar Jazz Database (Jazzomat project, Hochschule für Musik Weimar)
  annotates solos with phrases, beats and chords. It can give the statistics of where soloists start
  and end lines within a chorus, which a comping model can answer to (section 3, step 4).
- **Generative systems:** Impro-Visor (Keller, Harvey Mudd College) builds accompaniment from
  weighted chord, bass and drum patterns in "styles"; its changelog notes that the older patterns
  produced too many comping hits, the same problem as here. Kritsis et al. (Frontiers in AI, 2021)
  train a recurrent network that comps conditioned on the soloist and on the lead sheet. Neither
  publishes a model of where in the bar comping strokes fall.
- **Pedagogy and transcription studies** (for example on Wynton Kelly's comping, Pamies Rodríguez 2021;
  on drum comping "call and response", Lukkarinen) describe the practice in words: set the harmony,
  leave room, answer the soloist, push into strong bars. They are the source for the rules in step 2.

Sources: [JTD (TISMIR 2024)](https://cms.mus.cam.ac.uk/publications/cheston-jazz-trio/),
[PiJAMA (TISMIR 2023)](https://ismir2024program.ismir.net/poster_517.html),
[Impro-Visor style editor](https://www.cs.hmc.edu/~keller/jazz/improvisor/StyleEditorTutorial.pdf),
[Kritsis et al. 2021](https://www.frontiersin.org/articles/10.3389/frai.2020.508727/pdf),
[Lukkarinen, drum comping](https://taju.uniarts.fi/bitstreams/c7cdc524-2ef7-41fd-9372-7fb86e7409a9/download),
[Pamies Rodríguez on Wynton Kelly](https://jazz-hitz.musikene.eus/index.php/jazz-hitz/article/download/85/49/98).

## 3. One model: Bayesian, from rules, transcriptions and listening

All steps below feed one probabilistic model, so rules, data and taste are not three separate
mechanisms but three sources of evidence for the same numbers.

**The model.** The comping rhythm of a bar is a **cell**: which of its eight eighth positions get a
stroke, and how long each is held (a few dozen cells cover the practice). Each bar has a **situation**:
where its chords change (beat 1, beat 3, two changes, none), its place in the period (bars 1–8), and
whether the imagined soloist plays or rests (step 4). The model is a table of categorical
distributions

    P(cell of this bar | situation, cell of the bar before)

each with a **Dirichlet prior** (a set of pseudo-counts, one per cell). Playing draws from these
distributions with the take's seed, so the same seed still plays the same.

**Where the counts come from:**

1. **Rules give the prior.** The rules of the table in step 2 are written as pseudo-counts (for
   example: new chord on beat 1 at a period start: "strike the 1" 6, "anticipate on 4-and" 4,
   "rest" 1). Rules are the starting point and stay as the weakest evidence.
2. **Transcriptions add counts.** Every transcribed bar (step 5) adds one count to its cell in its
   situation. A few hundred bars outweigh the rule prior where they have data and leave it in place
   where they have none (this is why a Dirichlet prior suits small data).
3. **Listening adds soft counts.** An A/B choice (step 3) says "take A sounds more natural than take
   B". The cells that only the preferred take used gain a fraction of a count, those that only the
   other take used lose one (a Bradley–Terry style update, kept above a floor). The existing marks
   "good" and "odd" on single bars work the same way, for the cells of those bars.

**What it needs, and what not.** Counts fit in browser storage and travel with the backup; no
server, no training run. The density curve of the Style view and the arc act as a weight on "rest"
and "few strokes" cells at play time, not as stored counts. A neural model would only pay off with far
more data than can be typed in; if a dataset with piano comping onsets appears, its counts enter the
same table.

**What it does not solve by itself:** motif development across bars (shifted or shortened repeats).
The dependency on the bar before captures some of it; a stronger form ("repeat the cell two bars
back") can be added as one more cell choice with its own counts.

## 4. Steps

Each step is usable on its own and is checked before the next begins. Checks: unit tests
(`npm test`), the measurement script of step 1, and listening with fixed seeds.

### Step 1 – Measure (small, first)

A script (`scripts/measure-comping.ts`, run with Vitest like the tests) prints for chosen pieces and
seeds: share of strokes on beat 1, on beat 3, on offbeats, anticipations of a chord change, strokes per
bar by place in the period, longest run of the same rhythm, and how often a chord change is not struck
at all. These numbers become the targets of later steps and of tests.

Done 2026-12-17: `src/engine/measure.ts`, printed by `MEASURE=1 npx vitest run test/measure.test.ts`
(five swing schemes, eight seeds each, all choruses in swing, 2016 bars):

| measure | before (commit 7d9817d) | cell model (2026-12-17) |
| --- | --- | --- |
| strokes per bar | 1.29 | 1.55 |
| strokes on beat 1 / beat 3 / offbeat | 11 / 5 / 73 % | 32 / 8 / 43 % |
| phrase starts with a new chord, set on 1 or anticipated | 50 % | 81 % |
| chord changes not struck | 25 % | 7 % |
| longest run of the same bar rhythm | 6 bars | 4 bars |

The remaining unstruck changes come mostly from fills: the pianist leaves the last beats of a phrase
free for the drums or the bass. The test checks the targets of step 2.

### Step 2 – The model with the rule prior (main change)

Done 2026-12-17 for 4/4 swing: `src/engine/cells.ts` (23 cells, situations, rule prior with a sum
of about 30 pseudo-counts per situation, learnt counts in `RhythmSettings.cells`, not yet filled by
anything). The planner (`plan.ts`) draws one cell per bar; the eight-bar arc only shapes the density,
softened to 60 %. Two-feel, bossa nova, other metres, and swing with figures changed in the Rhythm
view still use the two-bar figures; making Rhythm-view figures entries of the table is open.

Cells, situations and the Dirichlet table of section 3, filled only from rules:

| situation of the bar | typical choices (pseudo-counts to be tuned) |
| --- | --- |
| new chord on beat 1, start of a period or phrase | strike the 1 (often held), or anticipate on the "and" of 4 before |
| new chord on beat 1 inside a phrase | anticipate, strike the 1, or strike late on the "and" of 1 / beat 2 |
| two chords in the bar | one stroke for each chord, each on its beat or anticipated by an eighth |
| same chord as the bar before | rest, or a short answer on an offbeat |
| last bar of a phrase or chorus | push into the next bar ("and" of 4) |

The figures of the Rhythm view become two-bar entries of the table (their weights become
pseudo-counts), so own figures and switched-off figures keep working. Done when: the share of period
starts struck on beat 1 or anticipated lies between 50 and 80 % (target to be confirmed by ear), no
chord change goes unstruck in swing, all tests pass.

### Step 3 – Listening test in the app (soft counts)

A compare mode: two takes of the same bars play one after the other; a click says which sounds more
natural, and the counts move as in section 3. A view lists the strongest learnt changes against the
rule prior, so what was learnt stays readable. Done when the mode exists and 20 comparisons move the
counts measurably and reproducibly.

### Step 4 – An imagined soloist (a further condition)

A "solo plan" per chorus: where the soloist plays a line and where they rest, drawn from statistics of
soloist phrases (lengths, start positions within four- and eight-bar groups; source: Weimar Jazz
Database, to be extracted), or taken from the written melody when there is one. "Soloist plays /
rests" becomes part of the situation, so the counts learn the answer behaviour; the fixed `ARC` goes.
The Play view shows the plan as a thin line under the chart. Done when the plan is visible and audible,
with tests for "no answer while a line runs".

### Step 5 – Counts from transcriptions (research)

Collect comping rhythms (rhythm only, eighth grid, chord changes marked) from transcriptions of a few
pianists, for example Wynton Kelly, Red Garland, Hank Jones; a few choruses each, entered with the
existing Rhythm editor, and add them as counts. Comparing the counts per pianist also gives "styles"
(a Kelly table, a Garland table) for free.

## 5. Open questions

1. **Target share of beat 1 at period starts.** Context: step 2 needs a number to aim at. Options:
   (a) about 60 %, (b) about 80 %, (c) decide only after the listening test of step 3. Decides: the
   project owner, by ear.
2. **Order of steps 2 and 4.** Context: the imagined soloist changes comping more audibly, but step 2
   builds the model all later steps feed. Options: (a) 1 → 2 → 3 → 4 → 5 as written, (b) 1 → 2 → 4 → 3.
   Decides: the project owner.
4. **Strength of the rule prior.** Context: the sum of pseudo-counts per situation decides how many
   transcribed bars or A/B choices it takes to override a rule. Options: (a) 10 (data wins fast),
   (b) 30, (c) per situation. Decides: the project owner, after step 3 shows how fast choices come in.
3. **Copyright of transcriptions in step 5.** Context: rhythms of a few bars are not a melody, but
   whole transcribed choruses could be. Options: (a) keep only the statistics (cell counts) in the
   repository, (b) keep the transcriptions privately outside it. Decides: the project owner.
