# Test audio

Recordings used to tune the note recognition (`src/engine/heard.ts` for the live tracker,
`src/engine/offline.ts` for the analysis of a finished recording). State 2026-12-18.

**Audio files in this folder are not committed** (`.gitignore`), because a recording can hold a
voice, a room or a private performance and the repository is public. Only this file is kept.

## How to make a file

1. Play with the microphone on in the Play view (the box "Keep the sound for listening back" is
   on), stop, open the **Solo** view.
2. Press **Save sound and analysis**. The browser saves a mono 16-bit WAV and, next to it, `name.take.json` (keep both in `test-audio/`).
3. Put the file here. Fast passages are the most useful: say in a line what was played, for
   example `take-1.wav: alto sax, bars 5-8 are eighth-note runs at 160 bpm`.

## Optional: what was meant

A file `take-1.truth.txt` next to `take-1.wav` lists the notes that were played, one per line:
seconds from the start of the file, then the MIDI note number (60 = middle C; 69 = A4 = 440 Hz).

```
1.250 62
1.375 64
1.500 65
```

Even a handful of lines for one fast run is enough: the script then reports how many of them
were found in time and with the right pitch, for the live tracker and for the offline analysis.

## How to run the analysis

```
npm run analyse -- test-audio/take-1.wav --live
npm run analyse -- test-audio/take-1.wav --from 3.5 --to 9 --frames
```

Options: `--from` and `--to` (seconds), `--live` (also run the live tracker), `--frames` (print
level, pitch and attack of every 4 ms frame, for tuning), `--json out.json` (write the result).
