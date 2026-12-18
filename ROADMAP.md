# Roadmap

What is left to do after the first version of the play-along page, for developers and musicians who
continue the work. State: 2026-12-17. What the page does is described in [README.md](README.md),
which also holds the open questions that need a decision by the project owner.

Order within each group: most useful first. An item is done when it has a test or, for matters of
sound, has been judged by ear.

## 1. Judge by ear (project owner)

Nothing below has been judged by ear; all of it is checked only by tests on the notes.

1. Jazz waltz (3/4), 5/4, and the plain patterns of the other metres.
2. Written tensions (7b9, 7#11, 13, 7alt): audible enough, not too prominent.
3. Bars with three or four chords: piano and bass strike every chord.
4. Style curves, richer voicings, passing chords, feel transitions, bossa nova, guitar.

## 2. Check on real devices (project owner)

1. Phone and tablet: slim play view, screen staying on, "Share backup".
2. "Import the copied link" with a whole playlist (clipboard permission differs between browsers).

## 3. Practising

Plans: `docs/listening-band-plan.md` (microphone: the band listens, analysis of a take, practice plan)
and `docs/comping-rhythm-plan.md` (steps 3 to 5 of the comping model).

Done 2026-12-17: loop a stretch of bars in one chorus (Play view).

1. Raise the tempo after each chorus.
2. Move through the keys after each chorus.

## 4. Chords and charts

Done 2026-12-17: alternative chords, written in braces after the main chords of a bar
(`Dm7 G7 {Em7 A7}`), read from iReal charts, shown small, played with "Alternative chords".
Open: an intro before the first chorus (bars before the form shift the bar numbers of hits, curves
and written notes, so the engine needs an offset for them).

1. Let the piano hear the melody: avoid voicings that rub against it or lie above it.
2. Read the key and chord connections (ii–V–I) to choose scales and colour tones.
3. Codas that are played only the last time, and repeats and endings in MusicXML.

## 5. Styles and sound

1. Ballad with brushes; more Latin styles; samba and funk.
2. Own comping figures for 6/8, 12/8 and the other metres.
3. A better ride cymbal (open question 1 in the README).

## 6. Page

1. Install as an app and use without a network (progressive web app).
2. Hits as triplets and sixteenths; ties across bar lines.
3. A shorter README: split the description of the engine from the instructions for use.
