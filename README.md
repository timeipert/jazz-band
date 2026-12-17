# Jazz band – listening prototype

A browser rhythm section (piano, double bass, drums) that accompanies jazz lead sheets, in the
spirit of play-along apps such as iReal Pro. This first stage is a **listening test**: it answers
whether rule-based accompaniment with free samples can sound close enough to a real session to be
worth building a full application on.

State: 2026-12-17, phrase plan (bandleader), chord-tone two-feel and listening ratings added; the phrase plan has not been judged by ear.

**Who is it for?** Developers and musicians who continue the work: tuning the comping, adding
features (lead-sheet editor, user-defined hits, melody-aware voicings, feel changes, random chord
practice), or replacing parts of the engine.

## Quick start

```bash
npm install
npm run dev      # opens the prototype at http://localhost:5173
npm test         # engine tests (Node, no browser needed)
npm run typecheck
```

In the page: **Load sounds** (fetches samples, see below), then **Play**. **Piano comping** switches
between version 1 and version 2 of the pianist (see below), so both can be compared on the same seed.
**Export MIDI** writes the
same performance as a MIDI file, with swing and timing included, for inspection in a DAW (digital
audio workstation) or notation program.

## What the prototype plays

A jazz blues in F (`src/songs/f-blues.ts`), three choruses plus a final chord:

| Chorus | Bass | Drums | Piano |
|---|---|---|---|
| 1 | half-time: long notes on 1 and 3, occasional pickups | half-time: ride on 1, 3 and the "and" of 4, cross-stick on 3 | sparse, longer chords |
| 2, 3 | walking quarter notes | swing ride, hi-hat on 2 and 4, feathered bass drum, snare comping | short comping stabs |

A **hit** (a figure the whole band plays together) sits on the "and" of beat 4 in bar 12. All three
musicians play it, the drummer sets it up with a snare note, and the band leaves room around it. In
the last chorus the hit anticipates the final chord and rings out.

## Architecture

```
lead sheet + arrangement + seed
        │
        ▼
  src/engine/  (pure TypeScript, no browser APIs)
   timeline.ts   bars, chords per beat, hits resolved to beats
   bass.ts       walking line / half-time
   drums.ts      ride, hi-hat, kick, snare comping, fills, hit set-ups
   plan.ts       bandleader: four-bar phrases, motif, roles, fills
   comping.ts    piano version 2 (default): voicing and striking the planned rhythm
   piano.ts      piano version 1: one-bar rhythmic cells
   voicings.ts   rootless and two-handed spread voicings, voice leading
   arrange.ts    runs all three, returns a list of NoteEvent
        │
        ▼  NoteEvent[] (beat positions, straight eighths)
   timing.ts     swing and per-musician placement → seconds
        │
        ├──► src/audio/player.ts   Web Audio playback with smplr samples
        └──► src/engine/midi.ts    Standard MIDI File export
```

Design decisions (2026-12-17):

- **TypeScript throughout, no WebAssembly.** Generating a chorus costs well under a millisecond;
  what limits quality is the algorithm, the samples and the timing, not CPU time. One language keeps
  the engine easy to change and to test. WebAssembly becomes worth considering only for custom
  synthesis (for example a physically modelled bass) or for reusing an existing C++/Rust library.
- **The engine returns data, not sound.** A `NoteEvent[]` list can be tested in Node, exported to
  MIDI, compared between versions, and played by any audio back end.
- **Seeded randomness, one stream per musician** (`src/engine/rng.ts`). The same seed gives the same
  performance; a change in the piano code does not alter the bass line or the drums of that seed. This
  makes before/after listening comparisons possible.
- **Musical time and performed time are separate.** The engine writes offbeat eighths as `x.5`;
  `timing.ts` applies the swing ratio (falling with tempo, see `autoSwing`) and the placement of each
  musician relative to the beat (`PLACEMENT_MS`: bass slightly ahead, piano slightly behind).
- **No GPL code.** Ideas from Impro-Visor and MMA (Musical MIDI Accompaniment), both GPL-licensed, may
  be reused; their code is not copied, so the licence of this project stays open.
- **No melodies of protected songs are shipped.** Chord progressions such as the blues are common
  material; melodies of standards are entered by users.

## Phrase plan (`src/engine/plan.ts`)

Before the musicians play, a "bandleader" plans every four-bar phrase of a chorus, and all three read
the same plan:

- **Role:** the first phrase states a two-bar motif, the middle ones repeat it with a small change,
  the last one develops it. Each chorus has its own motif.
- **Piano** plays the motif; a two-feel has its own library of held figures.
- **Drums** double some offbeats of the motif, answer in its gaps, and repeat the same soft snare
  notes every two bars.
- **Fill:** at most one per phrase end, by drums or bass. A bass triplet drop never comes in two
  neighbouring phrases, so at most once in eight bars.
- **Two-feel bass:** chord tones only on 1 and 3 (one pattern, root with fifth or third, for the whole
  phrase); other notes only as a short pickup.

A piano chord ends before the next one and at the latest when the harmony changes (`release.ts`).

## Listening feedback

**Good (G)** and **Odd (O)** save the current bar and the three before it (notes, seed, tempo, style
values) in the browser; **Export ratings** writes them as `jazz-band-ratings.json`. An A/B comparison
mode is planned (open, state 2026-12-17).

## Playing style: plan and live control

Five values between 0 and 1 (`Expression` in `src/engine/types.ts`) steer the band:

| Value | Effect | Control in the page |
|---|---|---|
| activity | comping density, snare conversation | pad, horizontal |
| intensity | loudness, big voicings, crashes | pad, vertical |
| kicks | bass-drum and snare accents, partly on the pianist's chords | slider |
| ornaments | bass triplet drops, skips, pickups | slider |
| sustain | short stabs (0) to connected chords (1) | slider |

Each chorus has its own values and its own bass and drum feel (swing or half-time); choruses can be
added and removed. **Build up within each chorus** raises activity, intensity and kicks towards the
end of a chorus. While playing, moving the pad or a slider takes over from the next bar (the piano
from the next two-bar phrase) until **Back to the plan**. A live change regenerates the piece with an
override from that bar; because generation is seeded and sequential, earlier bars stay identical.
Live changes are not saved.

## Bass

- Swing: walking quarter notes. Root and approach-note weights follow the FiloBass corpus study of 48
  transcribed jazz bass lines (Riley and Dixon, ISMIR 2023, <https://arxiv.org/abs/2311.02023>).
- Half-time: root on 1, on 3 a chord tone leading to the next root, pickups on 4.
- Triplet drop: a descending eighth-note triplet across the strings onto the next root (towards G:
  Bb2, G2, D2, then G1), mostly at the end of two-bar phrases.

## Piano comping: versions

- **Version 1 "cells"** (`piano.ts`): one-bar rhythmic cells chosen independently, four-note
  rootless voicings. Kept for comparison.
- **Version 2 "phrases"** (`comping.ts`, default): rhythm from the phrase plan; rootless voicings for
  short stabs, two-handed spread voicings for held chords, accents, hits and the ending; the top voice
  moves by step where possible.

Both versions take offbeat stabs as anticipations of the next beat's chord, make sure both chords
of a two-chord bar are heard, leave room around hits, and use altered tensions (b9, b13) on a dominant
that resolves to a minor chord.

## Samples

Fetched by the browser at load time from the public hosts of the
[smplr](https://github.com/danigb/smplr) library (`smpldsnds.github.io`); nothing is stored in this
repository.

| Part | Source | Remark |
|---|---|---|
| Piano | Splendid Grand Piano (Steinway, 4 velocity layers) | good quality |
| Bass | Smolken double bass, pizzicato | usable; no slides or dead notes |
| Drums | Versilian Community Sample Library (VCSL): suspended cymbal, hi-hat, snare "Modern 1", bass drum 1 | orchestral percussion; **the ride is a stick hit on a suspended cymbal**, the weakest part of the sound |

The licences of these sample sets have not been checked (open, state 2026-12-17).

## How it is checked

- `npm test` (26 tests): determinism of the seed, bass range, half-time vs. walking density, roots on
  chord changes, 3rd and 7th in every piano voicing and the piano range for both comping versions
  over 100 seeds, release of each chord before the next, motif repetition, spread voicings, rising
  loudness, hits played by all three musicians and the silence around them, swing mapping, MIDI header,
  triplet drops landing on the next root, live changes leaving earlier bars unchanged, kicks and
  density following the style values.
- In the browser (2026-12-17, Chrome-based pane): all samples load without error (piano 226, bass 181,
  drum 42 files), playback runs through count-in, half-time chorus and swing choruses with both comping
  versions; master peak about 0.3–0.4 with all instruments, no clipping. **Not yet judged by ear.**

## Open questions

1. **Ride cymbal sound.** Context: the suspended-cymbal substitute lacks the wash and stick definition
   of a jazz ride. Options: (a) keep for now, (b) find a free multisampled jazz kit (licence check
   needed), (c) record or license a kit. Decides: project owner.
2. **Comping vocabulary.** Context: version 2 (`comping.ts`) uses thirteen two-bar phrases with
   hand-set weights. Options: (a) tune phrases and weights by ear, comparing with version 1 on the
   same seeds, (b) derive phrase frequencies from transcriptions of comping (for example from the Jazz
   Trio Database), (c) let the pianist react to a soloist or melody. Decides: project owner, after
   listening.
3. **Timing values.** Context: `autoSwing` and `PLACEMENT_MS` are estimates. Options: (a) tune by ear,
   (b) measure from recordings. Decides: project owner.
4. **Licence of this project.** Open until the sample sources and any reused material are settled.
   Decides: project owner.

## Next steps (not started, state 2026-12-17)

- Listen, tune, and record which seeds sound good or bad.
- Lead-sheet format and editor, user-defined hits in rhythmic notation, melody input with voicings
  that keep the melody note on top, planning per form section instead of per chorus, saving a plan,
  random-chord practice mode.
