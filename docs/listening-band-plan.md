# Plan: a band that listens, and analysis of the player's recording

What this is for: ideas and a work plan for using the microphone (and optionally a MIDI keyboard)
as input: the band reacts to the player, and the player gets analysis and a practice plan.
Who it is for: whoever continues work on the app. Where to start: section 1 (what is easy and what
is hard), then section 4 (steps in order). State: step 1 built (2026-12-18), steps 2 to 7 planned.
Related: `docs/comping-rhythm-plan.md` (the cell model that "the band picks up a rhythm" builds on).

Terms used here:

- **Onset:** the moment a note or hit begins. **f0:** fundamental frequency, the pitch of one note.
- **YIN, MPM:** two published algorithms that find f0 of a single melodic line (one note at a time)
  from audio; fast enough for real time without machine learning.
- **Monophonic / polyphonic:** one note at a time (voice, saxophone, trumpet, single-note guitar
  lines) / several at once (chords on piano or guitar).
- **Grid:** the beats and eighths of the band's own clock. The app plays the band, so it knows the
  grid exactly; no beat tracking is needed.
- **Bleed:** the sound of the band's own loudspeakers reaching the microphone.
- **Take:** one pass of the band, identified by its seed.

## 1. What is easy and what is hard

| task | difficulty | why |
| --- | --- | --- |
| Is the player playing or resting, and how loud | easy | signal level (RMS) with a threshold; no model |
| Onset times of a melodic instrument or voice | easy to medium | energy or spectral-flux peaks; clean with headphones |
| Pitch of a melodic line (horn, voice, single-note guitar) | easy | YIN or MPM in an AudioWorklet, about 10 ms steps; octave errors are the main fault |
| Where each onset falls against the grid (rushing, dragging, swing ratio) | easy once latency is known | the grid is known; the one unknown is the round-trip latency of the device, measured once by a calibration click |
| Notes against the chord (chord tone, tension, avoid note) | easy | pitch plus the chord at that beat, which the app has |
| Writing the played line into the Score view | medium | pitch and onsets quantised to the known grid; triplets and ornaments need care |
| Spotting a striking repeated rhythm | medium | repeated inter-onset pattern within a few bars, scored against the grid |
| Chords played on piano or guitar | hard | polyphonic; a MIDI keyboard solves it exactly, audio needs a model such as Basic Pitch |
| Playing without headphones | hard | bleed: the band's output reaches the microphone. Browser echo cancellation only removes audio that goes through its own playback path; sound produced by a Web Audio graph is not reliably removed (reports differ between browsers, to be tested). Recommendation: headphones first; later an own canceller that subtracts the known band signal |
| The band follows a changing tempo | hard | the player's pulse must be estimated live and the clock adjusted gently |

Findings of the search (2026-12-17):
[Basic Pitch](https://engineering.atspotify.com/meet-basic-pitch/) (Spotify, open source, a
TensorFlow.js build exists) tracks several notes at once and is said to run faster than real time on
modern computers; a measured browser latency was not found, so live polyphonic use stays open.
[Essentia.js](https://essentia.upf.edu/essentiajs) offers onset detection and beat tracking in the
browser through WebAssembly. Echo cancellation with a backing track:
[Chrome notes](https://developer.chrome.com/blog/more-native-echo-cancellation) and the bug reports
linked there. YIN and MPM are standard published methods (de Cheveigné and Kawahara 2002; McLeod and
Wyvill 2005); the app can ship its own short implementation.

The simplification that makes most of this feasible: **the app owns the clock and knows what the band
plays.** It needs no beat tracking and no source separation for the player's line, as long as the
player wears headphones. Everything stays in the browser; no audio is uploaded (a point worth stating
in the interface).

## 2. Ideas

### 2.1 The band listens

1. **Activity and dynamics.** While the player plays, the piano thins and the drums stay under the
   line; in the player's rests the band opens up; a loud player gets a louder drummer. This is the
   imagined soloist of step 4 of the comping plan, now real.
2. **Picking up a rhythm.** A figure that the player repeats, or a syncopation that stands out, is
   turned into a rhythm cell (see `src/engine/cells.ts`). The drummer answers it on snare and bass
   drum in the next gap, the pianist adds it to the weights for the next phrases, the bass lands on
   it. The Bayesian cell model takes it as extra counts for the current take only.
3. **Trading fours.** The band hears the player stop and plays four bars (drum solo, or the pianist
   echoing the last rhythm); a cue returns the lead. Without the microphone: fixed trading with a
   button.
4. **Ending on cue.** A held note or a stop in the last chorus makes the band take the ending (tag,
   ritardando, final chord).
5. **Following the tempo** (later, hard): rubato in ballads, the band breathes with the player.

### 2.2 Analysis of a take

6. **Timing map.** Over the chart: per beat position how early or late the player's onsets are
   (rushing after rests, dragging in busy bars), the swing ratio of the eighths, per chorus.
7. **Harmony map.** Per bar: share of chord tones on strong beats, tensions, avoid notes, notes
   outside the scale, range used. Coloured under the chord symbols; black and white by default,
   colour only where it marks a problem (project rule on the interface).
8. **Phrase shape.** Phrase lengths, where lines start and end against the bar line, rest share,
   variety against repetition ("you played the same lick four times").
9. **Lick finder.** Repeated motifs in the take, saved to a personal lick list, played back and
   transposed into the next chorus.
10. **Take recorder.** Microphone and band together to one file; markers per chorus; compare with
    earlier takes of the same piece (progress over weeks).

### 2.3 Practice plan from the analysis

11. **Weakness to exercise.** "Behind the beat after rests in bars 5–8" becomes a loop of exactly
    these bars at a slower tempo; "avoid notes on the dominant" becomes a drill on those chords.
12. **Tempo ladder.** The tempo rises by a few beats per minute after each clean chorus (clean:
    timing deviation under a threshold, chord-tone share above one), and falls after a bad one.
13. **Keys ladder.** The same piece in the next key once the tempo target is reached.
14. **Spaced repetition.** Pieces not played for a while return; the history stays in the browser
    and travels with the backup.
15. **A week plan** with a target time per day, built from the weaknesses and the repertoire.

### 2.4 Other uses of the input

16. **Solo to score.** The player's line is written into the Score view (quantised), can be edited,
    looped and kept; the band can then play it as melody or the player can study it.
17. **Chart from playing.** Chords played on a MIDI keyboard (or, harder, guitar) are turned into a
    chart for the piece.
18. **Ear training.** The band plays a short lick or an interval; the player sings or plays it
    back; the score is pitch and rhythm accuracy. Clap-back rhythm training uses onsets only.
19. **Intonation.** A tuner view for singers and horn players: cents per note against the chord.
20. **Teach the band.** A pianist plays comping on a MIDI keyboard; the played cells become counts
    for their own bar situations in the cell model, so the band learns the player's habits.
21. **Query by playing.** Play four bars of a tune; the app suggests pieces of the library whose
    chart fits (needs melodies or harmonic summaries in the library; low priority).

### Review, listening back, low notes (state 2026-12-18)

Added after the first trial with a real microphone: (1) low notes and noise, see the README;
(2) `judgeNotes`: a verdict per note (late or early from a tenth of a beat, avoid note, outside),
drawn by `Review` as one picture of the take with a row for each chorus; (3) `Recorder`: the
sound of the take in memory with the song beat of each block, so a bar of the picture can be
played again, with a click on the beats. Tested: recorder and verdicts with unit tests, low notes
(G1 to C3) with a weak fundamental, faint clicks and rustling; in the browser with the self-test
(picture, selection of bars, playback). Not tested with a real microphone. Open: listening back
plays only the player's sound, not the band with it (the player would have to start at a bar of
the chart); a region selected in the picture could also start a loop of the band.

### Fast runs: analysis of the finished recording (state 2026-12-18)

The live tracker needs a window of 43 ms to hear a pitch and two estimates in a row to accept a
new note, which puts the limit of a run at 90 to 110 ms per note. `src/engine/offline.ts` analyses
the stored recording without that limit: centred frames, pitch candidates from YIN dips at three
window lengths, a Viterbi path with extra cost for harmonic jumps (octave, twelfth), repair of
short runs a harmonic above their neighbours, and per-note sureness and timing spread. Synthetic
runs (random loudness, hiss): 98 to 100 % of the notes at 16 to 20 per second (live 70 to 90 %).
On a real recording of a low-register instrument (169 s, 2026-12-18) 534 to 543 notes, octave
jumps fell from 46 to 15 and 19-semitone jumps from 18 to 4 against the first offline version;
about 21 % of the notes are below the sureness limit 0.5 and are drawn blurred and not counted.
There is no ground truth for real instruments yet; the sureness limit is a guess.

Time shift: `estimateOffset` finds the shift of the whole take against the band (output delay) from
the notes on the grid; limited to about ±120 ms at 120 bpm by aliasing. Export: WAV plus
`*.take.json`, read by `npm run analyse`. Not solved: notes that ring under the next ones (pitch is
the louder old note); candidates are Basic Pitch (polyphonic model). Next: tune on real recordings
(`test-audio/README.md`), listening-band steps 3 to 7.

### Quiet microphones (state 2026-12-18)

A laptop microphone with browser level control switched off delivers a low level; the first
version used a fixed gate of −50 dB and no boost. Added: `AutoGain` in `src/engine/heard.ts`
(boost to a target peak, limited by the noise floor, slow slew), a gate that follows the noise
floor, a 60 Hz high-pass and 4 kHz low-pass in `src/audio/listener.ts`, and a live line with
level, boost, gate and clarity. Tested with synthetic signals only (a scale at −62 dB with hiss,
hum and hiss, room hiss alone); not yet with a real microphone. Open: weak pitch detection for
real instruments (breath noise, strong vibrato, fast decay), which needs recordings to tune the
clarity limit (0.75) and the YIN threshold (0.15).

### Latency with headphones

A player follows what is heard. With headphones, and Bluetooth ones above all, the band is heard
150 to 300 ms after it is scheduled, and the browser rarely reports this. The analysis subtracts one
latency from every played note, so a player who plays with the heard beat has no offset
(`Listener.latency`). Sources of the figure, in order: the value stored for the output device (the
latency is stored per device name); otherwise the browser's own figures, with 200 ms at least for a
Bluetooth output (recognised by its name); "Calibrate" (clicks through loudspeakers, heard by the
microphone); "Calibrate along" (the player plays or claps with clicks heard in the headphones; the
median distance is the delay of the whole chain, with the player's habit of playing slightly early
included, as in rhythm games). A Bluetooth microphone adds a delay of its own and a lower sound
quality; the built-in microphone is recommended.

## 3. Architecture

- **`src/audio/listener.ts`**: microphone through `getUserMedia` with echo cancellation, noise
  suppression and automatic gain **off**, an AudioWorklet that delivers features about every 10 ms
  (RMS, f0 with confidence, an onset flag). Round-trip latency measured once by a calibration click
  and stored per device.
- **`src/engine/heard.ts`** (pure): turns the feature stream into **played notes** (time in grid
  beats, midi, velocity) and per-bar summaries (activity, loudness, motifs). Pure functions take
  `Float32Array` in and events out, so they are tested with synthetic audio (sine tones, clicks,
  recorded fixtures) without a microphone.
- **`src/engine/analysis.ts`** (pure): timing map, harmony map, phrase shape, lick finder from played
  notes plus the performance's timeline.
- **Reaction in the engine.** `perform(...)` is a pure function of the piece, the arrangement and the
  seed, and the app plays an event list that `Player.update` can replace for the notes not yet sent.
  The reaction keeps this: `perform` takes an optional `heard` table (per bar: activity, loudness,
  motif cell). Bars before the present have fixed heard data and play exactly as before; bars after
  have none yet. After each heard bar the app calls `perform` again and updates the unsent notes. The
  same seed with the same heard data plays the same, so a take can be reproduced and tested.
  Reaction time: drums and dynamics within the bar, planned things (cells, trading) from the next
  two-bar boundary.
- **Storage.** Takes (played notes, not audio, unless the player saves the recording), analysis
  summaries and the practice history in browser storage, listed in the backup.
- **Interface.** A "Your playing" lane under the chart (small piano roll against the chord
  symbols), a record button next to Play, a results view per take, a practice view with the plan.

## 4. Steps

Each step is usable alone and is checked before the next begins; the pure parts are tested with
synthetic audio.

1. **Listener and latency.** Done 2026-12-18: `src/engine/heard.ts` (level, onsets, YIN pitch,
   notes), `src/audio/listener.ts` (microphone through an AudioWorklet on the clock of the player's
   audio context, calibration with clicks, self-test), `src/ui/lane.ts` (the lane in the Play view).
   Checked with 15 tests on synthetic audio (scale with rests and legato, 44.1 and 48 kHz, uneven
   blocks, claps, quiet room, loud and soft) and in the browser by the self-test (8 of 8 notes, mean
   timing error 2 ms against the band's clock). Not yet tried with a real microphone and a real
   instrument; vibrato, breath noise and room sound are open. The original step reads: microphone setup, level meter, calibration click, f0 and onset
   detection, "Your playing" lane. Done when a sung or played scale shows up on the lane at the right
   beats and a test with synthetic tones passes.
2. **Analysis of a take.** Done 2026-12-18 for timing, harmony, phrases and rests (`src/engine/analysis.ts`,
   `src/songs/takes.ts`, `src/ui/take.ts`; 13 tests with notes of known error, such as 30 ms late, a
   player who rushes after rests and swing 0.5 against 0.67). Timing map and harmony map under the chart,
   summary per take, history per piece. Open: the history is not in the backup file; repeated licks
   and the phrase shape against the eight-bar period are not analysed yet. Original text: timing map
   and harmony map under the chart, summary per take, history per piece. Done when the maps are right on recordings with known errors (synthetic: notes placed 30 ms
   late).
3. **Practice plan.** Weakness to loop, tempo and key ladders, spaced repetition, week plan.
4. **The band reacts, simple.** Activity and loudness (2.1 item 1): needs the `heard` table in
   `perform`. Done when a recorded player-and-rest pattern changes the piano density and the drum
   level audibly and measurably (`src/engine/measure.ts`).
5. **Picking up a rhythm and trading fours** (2.1 items 2 and 3).
6. **Solo to score** (2.4 item 16) and **MIDI keyboard input** (Web MIDI: exact notes; reaches
   chords, chart from playing and teaching the band).
7. **Research:** polyphonic audio (Basic Pitch in a Web Worker), an own canceller for use without
   headphones, tempo following.

## 5. Open questions

1. **Headphones required for the first version?** Context: it removes the bleed problem and makes
   steps 1 to 4 much simpler. Options: (a) yes, say so in the interface, (b) also try loudspeakers
   with a canceller from the start. Decides: the project owner.
2. **Which instrument first?** Context: monophonic input (voice, horn, single-note guitar) works
   with audio; piano needs a MIDI keyboard for exact notes. Options: (a) melodic instruments by
   microphone first, (b) MIDI keyboard first. Decides: the project owner, from what is played.
3. **Store recordings?** Context: audio files are large (browser storage is limited) and personal.
   Options: (a) store only the played notes and the analysis, (b) also offer the audio as a file download, never kept in the browser. Decides: the project owner.
