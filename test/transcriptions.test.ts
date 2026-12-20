import { describe, expect, it } from "vitest";
import {
  assignMonophonicTab,
  chunkNotesIntoPhrases,
  DEMO_TRANSCRIPTIONS,
  nextPracticePhrase,
  nextTempoStep,
  parseTranscriptionJson,
  transposePhrase,
} from "../src/engine/transcriptions";

describe("transcriptions engine", () => {
  it("assigns playable monophonic TAB positions for guitar and bass", () => {
    const notes = DEMO_TRANSCRIPTIONS[0].phrases[0].notes;
    const gTab = assignMonophonicTab(notes, "guitar");
    const bTab = assignMonophonicTab(notes, "bass");
    expect(gTab).toHaveLength(notes.length);
    expect(bTab).toHaveLength(notes.length);
    for (const pos of gTab) {
      expect(pos.str).toBeGreaterThanOrEqual(1);
      expect(pos.str).toBeLessThanOrEqual(6);
      expect(pos.fret).toBeGreaterThanOrEqual(0);
      expect(pos.fret).toBeLessThanOrEqual(17);
    }
    for (const pos of bTab) {
      expect(pos.str).toBeGreaterThanOrEqual(1);
      expect(pos.str).toBeLessThanOrEqual(4);
      expect(pos.fret).toBeGreaterThanOrEqual(0);
      expect(pos.fret).toBeLessThanOrEqual(15);
    }
  });

  it("chunks notes into bar groups and prioritizes learning phrases in the session queue", () => {
    const phrases = chunkNotesIntoPhrases(
      "test",
      [
        { bar: 1, beat: 0, dur: 1, midi: 60 },
        { bar: 2, beat: 0, dur: 1, midi: 62 },
        { bar: 5, beat: 0, dur: 1, midi: 64 },
      ],
      4,
      [["Cm7"], ["F7"], ["Bbmaj7"], ["Bbmaj7"], ["Ebmaj7"]],
    );
    expect(phrases).toHaveLength(2);
    expect(phrases[0].barStart).toBe(1);
    expect(phrases[0].barEnd).toBe(4);
    expect(phrases[1].barStart).toBe(5);

    const p1 = DEMO_TRANSCRIPTIONS[0].phrases[0].id;
    const p2 = DEMO_TRANSCRIPTIONS[0].phrases[1].id;
    const next = nextPracticePhrase(DEMO_TRANSCRIPTIONS, {
      [p1]: { status: "learned", tempoPct: 100, loopsDone: 4, lastPracticed: 10 },
      [p2]: { status: "learning", tempoPct: 70, loopsDone: 1, lastPracticed: 20 },
    });
    expect(next?.phrase.id).toBe(p2);
    expect(nextTempoStep(60)).toBe(70);
    expect(nextTempoStep(100)).toBe(100);
  });

  it("validates imported WJD-style JSON safely", () => {
    const ok = parseTranscriptionJson(
      JSON.stringify({
        title: "Test Solo",
        artist: "Tester",
        source: "wjd",
        notes: [
          { bar: 1, beat: 0, dur: 0.5, midi: 60, chord: "C7" },
          { bar: 1, beat: 0.5, dur: 0.5, midi: 64, chord: "C7" },
        ],
      }),
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.source).toBe("wjd");
      expect(ok.data.phrases).toHaveLength(1);
    }

    const bad = parseTranscriptionJson("{not json");
    expect(bad.ok).toBe(false);
  });

  it("transposes phrase notes and chords cleanly by semitones", () => {
    const p = DEMO_TRANSCRIPTIONS[0].phrases[0];
    const up = transposePhrase(p, 5);
    expect(up.notes[0].midi).toBe(p.notes[0].midi + 5);
    expect(up.chords[0]).toBe("Eb7");
    expect(transposePhrase(p, 0)).toBe(p);
  });
});
