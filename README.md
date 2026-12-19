# Jazz band – play-along

A browser rhythm section (piano or guitar, double bass, drums) that accompanies jazz lead sheets, in
the spirit of play-along apps such as iReal Pro: import chord charts, pick a piece, set tempo and key,
and play along. Everything runs in the browser; there is no server and no account.

Page: <https://timeipert.github.io/jazz-band/>. Licence of the code: MIT (file `LICENSE`).
A push to `main` runs the tests, builds the page and deploys it (`.github/workflows/pages.yml`).

**State: 2026-12-17, first version.** Done: accompaniment in swing, two-feel and bossa nova; time
signatures from 2/4 to 12/8; library with playlists and iReal import; transposing and reading for
B♭ and E♭ instruments; lead sheet, note editor, mixer and voicing rules; a slim view for phones.
Checked by automated tests on the notes and by clicking through the page on a desktop browser.
Much of the sound has not been judged by ear, and the phone view has not been tried on a phone.
Open work: [ROADMAP.md](ROADMAP.md).

**Who is it for?** Musicians who practise with it, and developers who continue the work: tuning the
comping, adding features, or replacing parts of the engine.

## Quick start

```bash
npm install
npm run dev      # opens the page at http://localhost:5173
npm test         # engine tests (Node, no browser needed)
npm run typecheck
```

In the page: **Load sounds** (fetches samples, see below), then **Play**.

## The page

The header selects the chord scheme, the chord instrument and the theme (light, dark, or following the
system). The bar at the bottom holds load, play, stop and tempo (60–320 beats per minute, also while
playing). Number keys switch the views (1 Play to 0 Voicings; Solo has no key), the space bar starts and stops.

| View | Content |
|---|---|
| 1 Play | lead sheet with hits, listening marks |
| 2 Form | the whole piece: choruses as theme or solo with their feel; repeat, remove, theme – solos – theme |
| 3 Library | repertoire: search, tags, setlists, iReal import, backup |
| 4 Song | own pieces (editor, save, link), MIDI export, sample credits |
| 5 Score | melody, chords and bass as notes, with editing and MusicXML import |
| 6 Rhythm | the pianist's two-bar figures: switch, weigh, hear alone, draw own ones; chord length |
| 7 Bass | the bass pattern library (see below), the variation tree, the bass amp |
| 8 Style | swing, one slider per style value, style curves |
| 9 Mixer | melody, chords, bass, drums and the five drum parts (ride, hi-hat, snare, bass drum, crash), master |
| 0 Voicings | voicing rules and chord lens |

**Bass library.** The Bass view lists every bass pattern of the styled grooves (funk, bossa, samba,
Afro-Cuban, two-feel, ballad, blues and soul; the last one is also a feel of its own, "blues shuffle",
with a shuffle on the drums). The list on the left has a search (name, tag, chord, source), filters
by style and tag, a mini picture of each pattern, a dot to take a pattern in or out of the band, and a
▶ to hear it. The chosen pattern is shown on the right as notation (optionally with tablature) or as a
grid, over the chords it is written over, the chords of the piece or chords typed in; the same chords are
used when it is heard. Patterns can name a player (James Jamerson, Louis Cole …): the list can be filtered and grouped by player, and
"Lean toward a player" sets one slider per player that pushes the band's choice of patterns (100% neutral, 0% leaves the player out).
The patterns in the manner of a player are original and say so; they are not transcriptions.
Each player is one JSON file in `src/engine/packs/`, read at start; adding a file adds a player, with no code change
(how: [docs/adding-players.md](docs/adding-players.md)).
"Edit a copy" opens a built-in pattern in the editor; own patterns are changed in
place. Tags and a source can be written down for every pattern. "Export mine" saves the own patterns
as a JSON file and "Import" adds the patterns of such a file (ids that exist already get a new one).
The patterns of one file are one `jazz-band-bass-patterns` document: `{ "format", "version": 1, "patterns": [...] }`,
each pattern with `id`, `name`, `style`, `bars`, `stepsPerBar`, optional `pickup`, `chords`, `tags`, `source`,
and `notes` (`step`, `len`, `degree`, optional `octave`, `accent`, `art`, `shift`).

**Take (seed)** in the transport bar: the seed fixes every chance decision of the band, so the same
number plays the same again. "New" draws one at random, "Earlier takes" lists the last 20 (stored in
the browser), "new each play" draws a fresh one at every start.

**Your playing** (Play view, fold below the chart; sounds must be loaded first): "Microphone on"
listens to one melodic line (voice, wind instrument, single-note guitar) and draws the notes you play
as small bars at their pitch over the two sounding bars; when the band is silent, over the last eight
seconds. Wear headphones, so the band does not reach the microphone. Nothing is recorded or sent.
"Latency" (ms) is the delay between playing and capture; "Calibrate" measures it with clicks through
the loudspeakers (microphone near them), and the browser's own figures give a first guess.
A quiet microphone (a laptop microphone, an instrument at a distance) is raised by the "Boost"
setting. "Auto" brings the loud parts of the playing to about −14 dB below full scale, but never
so far that the noise floor of the room passes −45 dB, and at most 36 dB; it follows slowly, so the
level inside a note does not wobble. A fixed boost of 0 to 36 dB can be chosen instead. The gate
(the level below which nothing counts as played) starts at −50 dB and rises to 10 dB over the noise
of the last seconds, up to −38 dB, so that fan and street noise are not heard as notes. Sound below
60 Hz and above 4 kHz is cut before the analysis. A line next to the level meter shows level, boost,
gate and the clarity of the pitch (1 means a clean tone; below 0.75 nothing counts as a pitch).
Headphones add delay, Bluetooth ones 150 to 300 ms, which browsers rarely report: when the output
device is Bluetooth (recognised by its name), 200 ms are assumed, and "Calibrate along" measures the
delay of the whole chain while you play or clap with clicks you hear. The latency is stored for each
output device. A Bluetooth microphone adds more and sounds worse; use the built-in one.
"Self-test" plays a scale into the analysis without a microphone and reports how many of the eight
notes were found and the mean timing error. Code: `src/engine/heard.ts` (pitch by the YIN method,
onsets, notes; tested with synthetic audio in `test/heard.test.ts`), `src/audio/listener.ts`,
`src/ui/lane.ts`. Plan and next steps: `docs/listening-band-plan.md`.

**Analysis of a take:** when playing stops after at least four notes, the take is analysed against
the band's grid and chords: mean and spread of the timing (behind or ahead of the beat, by beat
position), the swing you play against the band's, the share of chord tones, tensions, other scale
tones, avoid notes and notes outside the scale (also on strong beats), phrases, rests and range.
The result is listed under "Your playing" and marked in each bar of the chart (timing, and a bar for
the share of chord tones and tensions; the checkbox "Show on the chart" hides it). The numbers of up
to 15 takes per piece are kept in the browser (not the notes, never the sound) and listed per piece;
they are not part of the backup file. Code: `src/engine/analysis.ts`, `src/songs/takes.ts`,
`src/ui/take.ts`.

**Review of a solo and listening back:** after a take, "Your solo" shows the whole take on one
picture, a row for each chorus, under the chords of the chart. A filled bar is a note (height is the
pitch). A framed note is worth a look, with the reason above it: "+62" (62 ms late), "−48" (48 ms
early; from a tenth of a beat, at least 35 ms), "avoid" (the fourth over a major or dominant chord)
or "outside" (not in the scale of the chord). Clicking a bar selects it, clicking another extends
the selection. "Hear the take" or "Hear the selection" plays the recorded sound again, with a click
on the beats if wished, and a marker runs over the picture. The sound is kept in the memory of the
page only (about 100 kB per second, at most 8 minutes), is never saved or sent, and is dropped when
the next take starts or the page closes; the checkbox "Keep the sound for listening back" switches
it off. Code: `src/audio/recorder.ts`, `src/ui/review.ts`, `judgeNotes` in `src/engine/analysis.ts`.

**Low notes and noise:** pitches down to about 50 Hz are found (a longer window is tried for notes
below 130 Hz, and the level is measured over about one and a half periods of a sounding note, so a
low note does not look like many strikes). Sounds without a pitch count as hits only if they are
shorter than 0.3 s and 12 dB over the gate; the gate follows the noise floor at 14 dB distance, up to
−34 dB.

**Loop** (Play view): switch on "Loop", click the first and the last bar in the chart and choose
the chorus. After the count-in the band starts at the loop and repeats it until stopped.

**Alternative chords:** a bar may carry substitutions in braces, `Dm7 G7 {Em7 A7}`. They show as a
small line in the chart; "Alternative chords" in Play makes the band play them instead.

**Stage view** (button in Play, or key F) shows only the chart and the transport, in large type and
full screen where the browser allows it; Escape leaves it.

The lead sheet carries the key signature of the piece and its title, style and composer. The page
opens the piece that was last on the stand; the keys + and − change the tempo.

**Mixer:** each channel has a fader (up to +7 dB above the built-in level), level meter, mute, solo,
pan and reverb send. The drum parts feed the channel **Drums**. A double click returns a control to its
built-in value; **Reset mixer** does so for all. Settings are kept in the browser. Code:
`src/audio/mix.ts` (channels, mute and solo), `src/audio/player.ts` (audio nodes), `src/ui/mixer.ts`.

**Style sliders** raise or lower a curve as a whole and keep its shape, for the whole piece, the
selected chorus, or from the sounding bar on (`src/ui/levels.ts`, `shiftTo` in `curves.ts`).

**Export MIDI** writes the performance as a MIDI file, with swing and timing included (mixer settings
are not applied), for inspection in a DAW (digital audio workstation) or notation program.

## What the band plays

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
last chorus. It anticipates the final chord and rings out.

**Chord instruments:** grand piano, electric piano, guitar comping (three-note voicings) and guitar
"four to the bar" (a chord on every beat, in swing only). A bossa on guitar uses nylon strings. Ballad
with brushes, Afro-Cuban styles, samba and funk are not implemented (state 2026-12-17).

## Own pieces and hits

**New piece** and **Edit chords** open a text field: bars separated by `|` or a new line, one or two
chords per bar, up to 128 bars (suffixes: see `chords.ts`; extensions such as 9, 13 or 7alt are read as
their chord family, the players choose the tensions). Under each bar of the grid, eight positions set
**hits**, shown above them in rhythmic notation with slash note heads. A click steps through three
strengths: a light accent (snare and bass drum, the time goes on), a hit (the band stops for a beat,
with a set-up on the snare; mark `>`) and a big hit (mark `^`), the only one with the crash cymbal.
**Hits in chorus** above the grid chooses whether a click sets the hit for every chorus or for one
chorus alone; with **Every chorus**, a number under a position names the choruses that have it
(`src/songs/hits.ts`). In a run of eighths each hit lasts until the next one. **Save** keeps the piece (chords,
hits, feels, curves) in this browser; **Copy link** puts the whole piece into the part of the address
after `#`, which is not sent to a server. Code: `src/songs/piece.ts` (format and input checks),
`src/ui/rhythm.ts` (notation). Open limits (state 2026-12-17): no hits finer than eighths
and no triplets, no ties across bar lines, no repeat signs or endings.

## Time signatures, keys, phones

- **Time signatures** (`src/engine/meter.ts`): 4/4, 3/4, 2/4, 5/4, 6/4, 7/4, 2/2, 3/2, 6/8 and 12/8, set
  per bar. In chart text a time written before a bar holds until the next one (`3/4 Cm7 | F7`). 3/4 and
  5/4 have their own comping figures; the other metres play plain figures on the pulse. 6/8 and 12/8
  have even eighths. Not supported: metres such as 7/8 that do not fill a whole number of quarters.
- **Transpose** (Play view) moves chords, melody and corrected bars by half steps; **Read in** shows
  chords and the lead sheet for B♭ or E♭ instruments while the band sounds as before. The note editor
  stays at sounding pitch.
- **Phones:** on a narrow screen the page shows Play, Form, Library and Song, with four bars in a row;
  **More** brings back every view. The screen stays on while the band plays. **Share backup** (Library)
  hands the repertoire to another device where the browser can share files.

## Comping rhythm

In 4/4 swing the chord instrument plays one rhythm **cell** per bar (`src/engine/cells.ts`), drawn
from a probability model: where the chords of the bar change, its place in the four-bar phrase,
whether the next bar brings a new chord and whether the bar before pushed into it decide the
weights. Rules give the starting weights (a Dirichlet prior: a new chord at a phrase start is mostly
set on the 1 or anticipated, a chord that goes on leaves room, the last bar pushes into a new chord);
learnt counts can be added on top. Plan, measurements and next steps: `docs/comping-rhythm-plan.md`.
`MEASURE=1 npx vitest run test/measure.test.ts` prints the rhythm measurements.

Two-feel, bossa nova, other metres, and swing whose figures were changed in the Rhythm view use
two-bar figures (`src/engine/figures.ts`). A figure is played as written:
no strokes are moved or inserted, a figure is played at most twice in a row (the second time with one
stroke left out), and the end of an eight-bar period or of a chorus may add a push on the "and" of beat 4. The one addition: a chord held across a chord change on beat 3
is struck again on that beat. The **Play** view shows the sounding chord and the strokes of the
current two bars; the **Rhythm** view shows all figures.

## Repertoire

The **Library** view lists the pieces kept in the browser, with search (title, composer, style, key,
tag), tags, and ordered setlists; with a setlist chosen, the bar at the bottom steps through it. A
piece opens with its tempo and feel. **Save a backup** writes all pieces and setlists as JSON, which
**Load file** reads again. Storage is the browser's local storage (a few thousand charts fit); the
backup is the only copy elsewhere.

**Standard playlists:** iReal Pro publishes playlists written by its users on
<https://www.irealpro.com/main-playlists>. The server sends no cross-origin permission, so the app
cannot fetch them; the Library view opens the page and imports the copied link (or a dragged link or a
saved page). Checked against that page on 2026-12-17: 2234 of 2237 songs read; skipped were 3 in 9/8. The charts are not part of this repository.

**Playlists** are the tags of the pieces; the Library lists them with their size and deletes a whole
one. A piece that belongs to a second playlist stays.

**Written tensions** such as `7b9`, `7#11`, `13`, `7alt`, `maj7#11` or `add9` are played: the piano
uses voicings that contain them and leaves out the interval they replace, and the bass walks the
altered scale. A plain `7` leaves the colour to the pianist.

**Imported charts** keep up to four chords per bar (chart text writes a held beat as `/`), slash
basses (the bass player takes the written note), suspended, augmented, minor-sixth and minor-major-
seventh chords, endings, "D.C./D.S. al 2nd ending" and "al coda". A plain coda is left out, because
the chorus repeats. Alternative chords (small chords in the chart) are kept, and rarer chord kinds become the nearest kind.
A piece imported before 2026-12-17 keeps its simplified chart; importing again adds the fuller chart
under a numbered title unless the old pieces are deleted first (Library: filter by tag, then delete
the shown pieces).

**Import from iReal Pro** (a chord chart app whose users share charts as `irealb://` links): paste
links or load an exported file. Charts are reduced to what this app plays: at most four chords per bar, slash basses kept, rarer chord kinds replaced by the nearest, repeats
and endings written out, a plain coda left out. The import names what it left out. Code: `src/songs/ireal.ts`;
the format follows the open parsers [ireal-reader](https://github.com/pianosnake/ireal-reader) and
[pyRealParser](https://github.com/drs251/pyRealParser) (MIT). The tests use generated links.

No charts are shipped with the app and none belong in this repository. Which charts may be copied is
for the person importing to check: melodies and lyrics of most jazz standards are protected.

## Architecture

```
lead sheet + arrangement + seed
        │
        ▼
  src/engine/  (pure TypeScript, no browser APIs; the page is src/main.ts with its parts in src/ui/)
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

- **Arc:** the pianist chooses a two-bar figure for every two bars. The wanted number of strokes
  follows an arc over each eight-bar period (`ARC`, factors 0.7, 1, 0.85, 1.35): sparse where a
  soloist starts a line, densest in bars 7–8, where the soloist breathes. A figure is played at most
  twice in a row; the next one is preferably related to it (strokes on the same eighths).
- **Role:** the last phrase of a chorus leads into the next one.
- **Piano** plays the motif; a two-feel has its own library of held figures.
- **Drums** double some offbeats of the motif, answer in its gaps, and repeat the same soft snare
  notes every two bars.
- **Fill:** at most one per phrase end, by drums or bass. A bass triplet drop never comes in two
  neighbouring phrases, so at most once in eight bars.
- **Two-feel bass:** chord tones only on 1 and 3 (one pattern, root with fifth or third, for the whole
  phrase); other notes only as a short pickup.

A piano chord ends before the next one and at the latest when the harmony changes (`release.ts`).

## Analysis of a finished recording

The live tracker (`src/engine/heard.ts`) answers while the player plays, so it sees only the past
and needs about 90 ms to confirm a note. In fast runs it loses notes. When a take ends with its
sound kept, `src/engine/offline.ts` analyses the whole recording again, looking ahead and behind
(state 2026-12-18):

1. Frames every 4 ms with a level and an attack measure (high-passed first difference).
2. A gate from the quietest stretch of the whole recording.
3. Several pitch candidates per frame (YIN dips at three window lengths, the signal halved in
   rate), and a Viterbi path over them: staying on a note is cheap, small steps are cheap, and
   jumps by an octave, a twelfth or two octaves are expensive, because they are what a strong
   harmonic does to a plain pitch tracker.
4. Repair of short runs a harmonic above their neighbours, checked in the spectrum.
5. Notes cut where the pitch moves or an attack falls inside a note.
6. A **sureness** (0 to 1) and a timing spread per note, from clarity, length, level over the gate,
   pitch spread and how contested the frames were. Notes below 0.5 are **blurred** in the Solo
   view and are **not counted**: they are never marked as wrong notes or timing problems.

The Solo view draws clear notes sharp and uncertain ones as soft patches; early or late notes get
a soft blue smear from the grid position, notes against the chord an orange glow. Click puts a
cursor (playing starts there, also while playing), drag selects bars, "Spots worth a look" lists
the bars with something to hear, keys: Space, S, arrows, N/P, R, Esc.

**Time shift.** Headphones (above all Bluetooth) delay the band, so the whole take sits late
against it. `estimateOffset` (`src/engine/analysis.ts`) searches the shift that puts most notes on
the beat or the swung offbeat; if it is clear (at least 20 ms), it is applied to the notes and to
the replay, and shown in "Timing against the band". It can be changed by hand, and "Use for this
output device" adds it to the latency stored for the device. Limit: the shift is only unique
within about ±0.48 of the smallest grid gap (about ±120 ms at 120 bpm), so the device latency
guess stays the starting point.

**Export and tuning with real recordings.** "Save sound and analysis" writes `name.wav` and
`name.take.json` (chart, tempo, band, beat anchors of the recording, judged notes).
`npm run analyse -- name.wav` reads both, lists every note with chord, sureness, timing and
verdict, and prints the shift (`--shift ms` to override); without the JSON it lists the notes only
(`--live` adds the live tracker; details in `test-audio/README.md`). Known limit: a note that rings
under the next ones (guitar, piano) is a chord for a method that follows one line (needs a
polyphonic model, see `docs/listening-band-plan.md`).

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
| intensity | soft → loud, crashes |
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

**Changes of feel** between choruses (state 2026-12-18) arrive cleanly, as after a break (`buildTimeline` in
`timeline.ts`): the band plays one chord on beat 3 of the last bar and stops, the drummer fills alone for
two beats, and the new feel (bass, drums, even or swung eighths) starts together on the downbeat with a
crash and the bass drum. A gradual mix of both feels over several bars (earlier version) sounded
unnatural. No break where the player placed a hit of their own in the last two beats, in bars shorter
than four beats and in compound metres; `arrangement.breaks = false` switches it off.

## Bass

- Swing: walking quarter notes. Root and approach-note weights follow the FiloBass corpus study of 48
  transcribed jazz bass lines (Riley and Dixon, ISMIR 2023, <https://arxiv.org/abs/2311.02023>).
- Half-time: root on 1, on 3 a chord tone leading to the next root, pickups on 4.
- Triplet drop: a descending eighth-note triplet across the strings onto the next root (towards G:
  Bb2, G2, D2, then G1), mostly at the end of two-bar phrases.

## Voicing rules and chord lens

The view **Voicings** lists every rule that chooses a voicing (`src/engine/rules.ts`):
the four kinds of voicing, the shape of one chord, the step from chord to chord, approach and passing
chords, and chance. Each can be switched off or set to 25–200 % of its built-in strength; changes apply
while playing, are kept in the browser and are written into listening marks. **Compare** plays with the
built-in rules without losing the changes. The **chord lens** shows one chord at a time: keys, notes,
the voicing as music notation, kind, the penalty points per rule (fewer is better) and the four next best voicings, each with a
**Listen** button. The points are those of the single chord and its neighbours; the choice itself is
made for a whole phrase, so an alternative can show fewer points than the played voicing. Rhythm, bass
and drums have no switches (state 2026-12-17).

## Notation

Staves are engraved with [VexFlow](https://github.com/vexflow/vexflow) 5.11 (MIT), loaded with its
fonts (about 1 MB, 475 KB compressed) when the first staff is drawn (`src/ui/notation.ts`).
`src/engine/spelling.ts` names each note by its place in the chord (the seventh of Ab7 is Gb, not F#).

## Score: melody, chords and bass as notes

The view **Score** shows one chorus and has two ways of working on it. The **lead sheet** shows the
melody as notation, in a hand-written or engraved look with adjustable size; the chord part (two
staves) and the bass (written an octave higher than it sounds, as usual for double bass) can be added.
The **note editor** is a piano roll with the chords above it: drag on an empty spot to draw a note,
drag a note to move it or its right end to stretch it, double-click to delete. Melody, chord part and
bass can be edited in both.

- **Writing in the lead sheet.** Click into a staff to write a note of the chosen length or to select one. Keys: `a`–`g`
  write and move on, `1`–`5` length (1/16 to 1/1), `.` dot, `t` triplet, `r` rest, arrows move and
  change the pitch (Shift: octave), Backspace deletes, Ctrl or Cmd + `z` undoes. In the chord staves a
  click or letter adds a note to the chord.
- **Melody.** One line over the form, played by a solo instrument (soundfont) in the chosen choruses,
  with its own mixer channel. A pickup bar before bar 1 is optional.
- **Corrections.** An edited bar of chords or bass is stored for that chorus and bar and stays as
  written; the band goes on inventing all other bars. **Restore bar** gives it back. The bar keeps the
  loudness it was generated with; lengths are those of the notation from then on.
- **Saving.** Melody and corrections belong to the piece: **Save piece**, **Copy link**. MIDI export
  includes them.
- **MusicXML** (the common exchange format of notation programs): `.musicxml`, `.xml` and zipped
  `.mxl`. Read are title, the melody (first part, first voice, top note of chords), chord symbols,
  pickup bar and transposition. Repeats and endings are not unfolded; at most four chords per
  bar; chord kinds unknown to the app are simplified. The page says what it left out.
- **Code.** `src/engine/score.ts` (notes on a grid of 12 ticks per quarter, note values),
  `src/songs/musicxml.ts` (reader), `src/ui/sheet.ts` (lead sheet), `src/ui/roll.ts` (note editor),
  `src/ui/notation.ts` (engraving).

Not done (state 2026-12-17): drums as notation, key signatures, MusicXML export, input from a MIDI
keyboard, voicings that keep the melody in view (the chord part does not listen to the melody).

## Voicings

Spots marked while listening (11 marks, 2026-12-17) set the shape rules in `shapeCost`: close voicings
in the middle register were judged good; holes between voices, doubled notes, three notes within a few
steps, a top voice above D5 and sudden changes between two and five notes were judged odd. Block chords
were removed. Over all schemes and 30 seeds, voicings with a doubled note fell from 26 % to 1.5 %, with
a top above D5 from 12 % to 0.4 %.

The voicing families are guide-tone shells, rootless four-note shapes, rich shapes (quartal stacks,
upper structures, #11, altered tensions) and two-handed spreads. None is switched on or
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
shown in the Song view.

## How it is checked

- `npm test` (91 tests): determinism of the seed, bass range, half-time vs. walking density, roots on
  chord changes, 3rd and 7th in every piano voicing and the piano range for both comping versions
  over 100 seeds, release of each chord before the next, motif repetition, spread voicings, rising
  loudness, hits played by all three musicians and the silence around them, swing mapping, MIDI header,
  triplet drops landing on the next root, redrawn curves leaving earlier bars unchanged, number, size,
  register, kicks and passing chords following the curves, fewer than 5 % identical repeated voicings,
  prepared changes of feel, colour changing harmony but never rhythm, rare colour chords at medium
  colour, low interval limits, random shapes repeatable and in range, mute and solo of the mixer, style
  sliders keeping the order of a curve, hits per chorus, note
  spelling, note values filling each bar, corrections replacing only their bar, melody ties and pickup,
  reading MusicXML, switched-off and single rhythm figures, reading and unfolding iReal charts, the repertoire, every time signature, a change of time within a piece, transposing.
- In the browser (2026-12-17, Chrome-based pane): all samples load without error (piano 226, bass 181,
  drum 42 files), playback runs through count-in, half-time chorus and swing choruses with both comping
  versions; views without horizontal overflow at 375 pixels width, light and dark theme, solo and level
  meters of the mixer. **Not yet judged by ear.**

## Open questions

1. **Ride cymbal sound.** Context: the suspended-cymbal substitute lacks the wash and stick definition
   of a jazz ride. Options: (a) keep for now, (b) find a free multisampled jazz kit (licence check
   needed), (c) record or license a kit. Decides: project owner.
2. **Comping vocabulary.** Context: `figures.ts` holds hand-written two-bar figures (swing, two-feel,
   bossa nova) with hand-set weights. Options: (a) tune figures and weights by ear, using the saved
   marks, (b) derive figure frequencies from transcriptions of comping, if a suitable source is found,
   (c) let the pianist react to a soloist or melody. Decides: project owner, after listening.
3. **Timing values.** Context: `autoSwing` and `PLACEMENT_MS` are estimates. Options: (a) tune by ear,
   (b) measure from recordings. Decides: project owner.

## Next steps

The list of open work is in [ROADMAP.md](ROADMAP.md).
