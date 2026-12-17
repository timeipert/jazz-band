# Jazz band – listening prototype

A browser rhythm section (piano, double bass, drums) that accompanies jazz lead sheets, in the
spirit of play-along apps such as iReal Pro. This first stage is a **listening test**: it answers
whether rule-based accompaniment with free samples can sound close enough to a real session to be
worth building a full application on.

State: 2026-12-17. Style curves, the richer voicings, passing chords, feel transitions, bossa nova and guitar
have not been judged by ear.

**Who is it for?** Developers and musicians who continue the work: tuning the comping, adding
features (lead-sheet editor, user-defined hits, melody-aware voicings, feel changes, random chord
practice), or replacing parts of the engine.

Published page: <https://timeipert.github.io/jazz-band/>. Licence of the code: MIT (file `LICENSE`).
A push to `master` runs the tests, builds the page and deploys it (`.github/workflows/pages.yml`).

## Quick start

```bash
npm install
npm run dev      # opens the prototype at http://localhost:5173
npm test         # engine tests (Node, no browser needed)
npm run typecheck
```

In the page: **Load sounds** (fetches samples, see below), then **Play**. **Chords** selects the scheme,
**Comping** the chord instrument.
**Export MIDI** writes the
same performance as a MIDI file, with swing and timing included, for inspection in a DAW (digital
audio workstation) or notation program.

## What the prototype plays

A chord scheme (`src/songs/index.ts`), three choruses plus a final chord. The default is a jazz blues
in F whose first chorus is a two-feel (half-time). Further schemes: blues in Bb, minor blues, rhythm
changes, ii–V–I through keys, a modal AABA form, two bossa novas, and random chords drawn from the
seed. They are common harmonic patterns, not lead sheets of protected songs.

| Feel | Bass | Drums | Chords |
|---|---|---|---|
| swing | walking quarters, triplet drops | ride, hi-hat on 2 and 4, feathered bass drum | short comping figures |
| half-time | chord tones on 1 and 3, pickups | sparse ride, cross-stick on 3 | held chords |
| bossa nova | root and fifth with pickup eighths | hi-hat eighths, two-bar rim figure, no swing | two-bar bossa figures |

A **hit** (a figure the whole band plays together) sits on the "and" of beat 4 in the last bar of the
form. In the last chorus it anticipates the final chord and rings out.

**Chord instruments:** grand piano, electric piano, guitar comping (three-note voicings) and guitar
"four to the bar" (a chord on every beat, in swing only). A bossa on guitar uses nylon strings. Jazz
waltz, ballad with brushes, Afro-Cuban styles, samba and funk are not implemented (state 2026-12-17).

## Architecture

```
lead sheet + arrangement + seed
        │
        ▼
  src/engine/  (pure TypeScript, no browser APIs; the page is src/main.ts, the curve view src/ui/lanes.ts)
   timeline.ts   bars, chords per beat, hits resolved to beats
   bass.ts       walking line / half-time
   drums.ts      ride, hi-hat, kick, snare comping, fills, hit set-ups
   curves.ts     style curves over all bars and their presets
   plan.ts       bandleader: four-bar phrases, motif, roles, fills
   comping.ts    chord instrument: voicing and striking the planned rhythm, passing chords
   voicings.ts   voicing families and voice leading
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
  be reused; their code is not copied, so this project can stay under the MIT licence.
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

A mark points at **one spot**, not at the whole performance. Press at the moment something sounds
good (**G**) or odd (**O**, or **P**, **B**, **D** to name piano, bass or drums). The mark saves the
position and the notes from six beats before to one beat after it (listeners react late), with seed,
tempo and style values. **Undo last mark** removes a wrong one; **Export ratings** writes all marks as
`jazz-band-ratings.json`. Unmarked music counts as unjudged, not as good or bad. An A/B comparison
mode is planned (open, state 2026-12-17).

## Playing style: curves over the whole piece

Seven values between 0 and 1 (`Expression` in `src/engine/types.ts`) steer the band. Each has one value
per bar (`curves.ts`) and is drawn in the page as a line over all choruses, like an ECG trace.

| Value | Low → high |
|---|---|
| register | chords low and dark → high and bright (top voice about E4 to F5) |
| density | one chord in two bars → almost every beat; also the snare conversation |
| color | guide-tone shells → tensions, quartal shapes, upper structures, passing chords |
| intensity | soft → loud, block chords, crashes |
| kicks | no drum accents → bass drum and snare accents, partly on the pianist's chords |
| ornaments | plain bass → triplet drops |
| sustain | short stabs → connected chords |

**Shape of the piece** generates all curves. The default, **Random shape**, picks one of five broad
outlines (build to the end, late peak, peak in the middle, two peaks, quiet theme then solos) and draws
the details by chance: each four-bar phrase holds a level, the next chorus may start lower, now and then
a breakdown or a push, and each parameter wanders a little on its own around the shared level
(`randomCurves` in `curves.ts`). **New random shape** draws another. Fixed presets: slow build, peak in
the middle, waves of 16 bars, steady. Dragging in a line redraws the bars passed over; Shift-drag draws a straight ramp.
Both work while playing: the band plays the new values from the notes that are not yet scheduled.
Editing later bars leaves earlier bars identical. Curves are not saved across page loads.

**Logarithmic reading** (`response.ts`): a lane value turns into a rate on a logarithmic scale, so each
equal step up the lane multiplies the rate by the same factor. Rare colours stay rare over most of the
lane: approach and passing chords do not occur below colour 0.4 and 0.45, and the number of strokes
per two-bar figure runs from 0.8 to 7. All mappings are listed in one table there, for tuning by ear.
Measured over 100 seeds (2026-12-17): about 0.4 approach or passing chords and 1 triplet drop per run
with the default slow build.

**Changes of feel** between choruses are prepared (`transition` in `timeline.ts`): the bass starts or
stops walking two bars early, the drums mix in the coming pattern over four bars and always play a
fill, and the eighths straighten or swing over two bars.

## Bass

- Swing: walking quarter notes. Root and approach-note weights follow the FiloBass corpus study of 48
  transcribed jazz bass lines (Riley and Dixon, ISMIR 2023, <https://arxiv.org/abs/2311.02023>).
- Half-time: root on 1, on 3 a chord tone leading to the next root, pickups on 4.
- Triplet drop: a descending eighth-note triplet across the strings onto the next root (towards G:
  Bb2, G2, D2, then G1), mostly at the end of two-bar phrases.

## Voicings

The voicing families are guide-tone shells, rootless four-note shapes, rich shapes (quartal stacks,
upper structures, #11, altered tensions), two-handed spreads and block chords. None is switched on or
off; each gets a cost that depends on color and intensity (`candidatesFor` in `voicings.ts`). All
chords of a phrase are then chosen together (`voicePhrase`, dynamic programming): the top voice
follows the register curve by step, the other voices move little, a repeated chord gets a changed
voicing, and a jump is allowed where the wanted register is more than a major third away. Colour never adds strokes:
it changes the harmony of strokes that the rhythmic figure already has, at most once per kind and phrase
(`comping.ts`). An approach chord ("sidestepping") is the target voicing a half step off, on the stroke
just before a new harmony that lands on beat 1 or 3, and only after the old harmony was heard. A passing
chord moves a weak stroke a scale step up on a harmony that lasts. Voicings whose neighbouring notes lie
below the low interval limits of arranging practice (for example a minor second below E3, a minor third
below C3) are avoided (`muddyIntervals`). Guitar uses shells and three-note shapes.

## Literature

Background for the rules (state 2026-12-17). Only the papers listed as read were looked at; the books
are standard teaching literature whose general content the rules follow, not quoted sources.

- Comping practice: Mark Levine, *The Jazz Piano Book* (1989): rootless A and B voicings, quartal
  ("So What") voicings, upper structures, comping rhythms. Paul Berliner, *Thinking in Jazz* (1994)
  and Ingrid Monson, *Saying Something* (1996): comping as a conversation that leaves space.
- Low interval limits: common arranging table, for example
  <https://www.sweetwater.com/insync/low-interval-limit/> (octave names differ between sources).
- Voicing models: Kitahara et al., "Computational Model for Automatic Chord Voicing based on Bayesian
  Network", ICMPC 2008 (<https://ist.ksc.kwansei.ac.jp/~nagata/data/2008_kitahara_ICMPC2008.pdf>),
  voicing and melody as one network, the closest model to a learnt version of `voicePhrase`. Dias,
  Guedes and Marques, "A computer-mediated Interface for Jazz Piano Comping", ICMC 2014
  (<https://quod.lib.umich.edu/i/icmc/bbp2372.2014.087/1/--computer-mediated-interface-for-jazz-piano-comping?page=root%3Bsize%3D150%3Bview%3Dtext>).
- Recordings: Jazz Trio Database (<https://transactions.ismir.net/articles/10.5334/tismir.186>):
  piano, bass and drums onsets of trio recordings; the piano there is the soloist, not the comping.
- No public corpus of transcribed piano comping was found (searches 2026-12-17). Calibrating the
  comping from data therefore remains open (open question 2).

## Samples

Fetched by the browser at load time from the public hosts of the
[smplr](https://github.com/danigb/smplr) library (`smpldsnds.github.io`); nothing is stored in this
repository.

| Part | Source | Remark |
|---|---|---|
| Piano | Splendid Grand Piano (Steinway, 4 velocity layers) | good quality |
| Bass | Smolken double bass, pizzicato | usable; no slides or dead notes |
| Electric piano, guitar | MusyngKite General-MIDI soundfonts (about 2 MB each, loaded when selected) | simple quality; CC BY-SA 3.0 |
| Drums | Versilian Community Sample Library (VCSL): suspended cymbal, hi-hat, snare "Modern 1", bass drum 1 | orchestral percussion; **the ride is a stick hit on a suspended cymbal**, the weakest part of the sound |

Licences as stated by the sources (checked 2026-12-17): Splendid Grand Piano "public domain samples by
AKAI" (<https://github.com/smpldsnds/sfzinstruments-splendid-grand-piano>); double bass CC0
(<https://github.com/sfzinstruments/dsmolken.double-bass>); VCSL CC0 (<https://github.com/sgossner/VCSL>);
MusyngKite CC BY-SA 3.0 (<https://github.com/gleitz/midi-js-soundfonts>), which requires the credit
shown at the bottom of the page.

## How it is checked

- `npm test` (39 tests): determinism of the seed, bass range, half-time vs. walking density, roots on
  chord changes, 3rd and 7th in every piano voicing and the piano range for both comping versions
  over 100 seeds, release of each chord before the next, motif repetition, spread voicings, rising
  loudness, hits played by all three musicians and the silence around them, swing mapping, MIDI header,
  triplet drops landing on the next root, redrawn curves leaving earlier bars unchanged, number, size,
  register, kicks and passing chords following the curves, fewer than 5 % identical repeated voicings,
  prepared changes of feel, colour changing harmony but never rhythm, rare colour chords at medium
  colour, low interval limits, random shapes repeatable and in range.
- In the browser (2026-12-17, Chrome-based pane): all samples load without error (piano 226, bass 181,
  drum 42 files), playback runs through count-in, half-time chorus and swing choruses with both comping
  versions; master peak about 0.3–0.4 with all instruments, no clipping. **Not yet judged by ear.**

## Open questions

1. **Ride cymbal sound.** Context: the suspended-cymbal substitute lacks the wash and stick definition
   of a jazz ride. Options: (a) keep for now, (b) find a free multisampled jazz kit (licence check
   needed), (c) record or license a kit. Decides: project owner.
2. **Comping vocabulary.** Context: `plan.ts` holds hand-written two-bar figures (swing, two-feel,
   bossa nova) with hand-set weights. Options: (a) tune figures and weights by ear, using the saved
   marks, (b) derive figure frequencies from transcriptions of comping, if a suitable source is found,
   (c) let the pianist react to a soloist or melody. Decides: project owner, after listening.
3. **Timing values.** Context: `autoSwing` and `PLACEMENT_MS` are estimates. Options: (a) tune by ear,
   (b) measure from recordings. Decides: project owner.

## Next steps (not started, state 2026-12-17)

- Listen, tune, and record which spots sound good or odd.
- Lead-sheet format and editor, user-defined hits in rhythmic notation, melody input with voicings
  that keep the melody note on top, saving a plan (curves and feels).
