# Adding a player to the bass library

State: 2026-12-19. Applies to the bass pattern library of the Bass view (`src/ui/bassbook.ts`).

## What this is for

The library of bass patterns is organised by **player**: a musician whose way of playing a set of patterns
follows or is written after. Each player is one JSON file, a **pack**, in `src/engine/packs/`. Every file in
that folder is read when the app starts, so adding a player needs no code change. The Bass view then lists the
player in the filter, groups the patterns by player on request and gives the player a slider under
"Lean toward a player".

Audience: anyone who wants to add the way a bassist plays. No programming is needed for steps 1 to 3.

## Steps

1. **Write the patterns in the app.** Open the Bass view, "+ New pattern" (or "Edit a copy" of a similar
   pattern). Set the style, the length in bars, the grid (eighths or sixteenths) and the pickup. Fill in
   "Player", "Tags" and "Source". Listen with ▶ over a few chords (the "over" selector).
2. **Export.** "Export mine" saves all own patterns as one file; for a single pattern use "Export" in its
   detail view. When all exported patterns name the same player, the file is already a pack with a header.
3. **Put the file into `src/engine/packs/`** under the name of the player in lower case, for example
   `james-jamerson.json`, and check the header (see below).
4. **Check.** `npx vitest run` (the pack tests read every pack file), and
   `npx vite-node scripts/check-bass-patterns.ts <id part>` to list notes that clash with chords (a "bad"
   note is one that sounds wrong on a beat or for long; a "tension" note is allowed but sharp).

## The pack file

```json
{
  "format": "jazz-band-bass-patterns",
  "version": 1,
  "player": {
    "name": "James Jamerson",
    "description": "One or two sentences about the player, for a person to read.",
    "years": "1960s to 1970s",
    "instrument": "electric bass"
  },
  "patterns": [ { "id": "blues-jamerson-hook", "name": "…", "style": "blues", "bars": 2, "stepsPerBar": 8, "notes": [ … ] } ]
}
```

- `player.name` is the name the library shows and filters by. Patterns that do not name a player take it.
- A **pattern** has `id` (unique in the whole library, lower case, with the style as prefix: `funk-…`, `blues-…`),
  `name`, `style` (`funk`, `bossa`, `samba`, `afro`, `halftime`, `ballad` or `blues`), `bars` (1 to 8),
  `stepsPerBar` (8 or 16), optional `pickup` (steps before bar 1), optional `chords` (one per bar, shown and
  heard by default), `tags`, `source` and `notes`.
- A **note** has `step` (counted from the start of bar 1; a pickup note is negative), `len` (in steps),
  `degree` and optionally `octave` (-1, 0, 1), `accent`, `art` (`stac`, `ten`, `ghost`, `dead`, `slide`, `pop`,
  `slap`) and `shift` (semitones added to the degree).
- A **degree** is the interval above the chord root: `1`, `b2`, `2`, `b3`, `3`, `M3`, `4`, `#4`, `5`, `b6`,
  `6`, `b7`, `7`, `8` (the octave), or `x` for a muted ghost stroke. `3`, `5` and `b7` follow the chord
  (major or minor third, the seventh the chord has), so one pattern fits every chord. `b3` and `M3` are fixed.
- A pickup of *n* steps takes the last *n* steps of the cycle, so the notes of the last bar must end before
  them; the pickup is played again before every run.

## Rules for the content

- **Write original patterns "in the manner of" the player**: idioms such as octave rolls, chromatic leads,
  ghosted sixteenths. Do not copy the transcription of a protected recording. The `source` of such a pattern
  says so, for example "Original pattern in the manner of …; not a transcription". A short, widely taught
  figure may name its tradition ("traditional boogie-woogie figure").
- Every pattern has a `source`. The pack tests fail without one.
- Use a style that matches how the pattern is played: eighths in `blues`, `bossa`, `afro`, `halftime`,
  `ballad`; sixteenths in `funk` and `samba`. Eighths in `blues` are swung (a shuffle); in `bossa` they are straight.
- A text field needs no German counterpart here: pack files are not data notes in the sense of the project rules.

## Where a player cannot be added by file

A new **style** (a feel of its own, such as "blues shuffle") needs code: the feel in `src/engine/types.ts`,
the drum groove in `src/engine/drums.ts`, the bass styles in `src/engine/bassPatterns.ts` and `src/engine/bass.ts`,
and the lists in `src/ui/form.ts` and `src/ui/bassbook.ts`. Open question 1 (decision: project maintainer):
whether styles should become data as well, so that a pack can bring its own drum groove.
