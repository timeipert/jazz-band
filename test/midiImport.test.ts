import { describe, expect, it } from "vitest";
import { parseMidiToTranscription } from "../src/engine/midiImport";

/** Builds a minimal valid SMF format-0 file with two quarter notes (C4, E4) at 120 BPM. */
function makeTinyMidi(): Uint8Array {
  const header = [
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06, // length 6
    0x00, 0x00, // format 0
    0x00, 0x01, // 1 track
    0x01, 0xe0, // 480 ticks per quarter
  ];
  const trackEvents = [
    // Set tempo: 500,000 us/quarter (120 BPM)
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
    // Note On C4 (60) vel 90
    0x00, 0x90, 60, 90,
    // Delta 480 (0x83 0x60), Note Off C4
    0x83, 0x60, 0x80, 60, 0,
    // Note On E4 (64) vel 90
    0x00, 0x90, 64, 90,
    // Delta 480, Note Off E4
    0x83, 0x60, 0x80, 64, 0,
    // End of track
    0x00, 0xff, 0x2f, 0x00,
  ];
  const len = trackEvents.length;
  const trackHeader = [
    0x4d, 0x54, 0x72, 0x6b, // MTrk
    (len >>> 24) & 0xff,
    (len >>> 16) & 0xff,
    (len >>> 8) & 0xff,
    len & 0xff,
  ];
  return new Uint8Array([...header, ...trackHeader, ...trackEvents]);
}

describe("MIDI importer", () => {
  it("parses a valid SMF file into a SoloTranscription with BPM and phrases", () => {
    const res = parseMidiToTranscription(makeTinyMidi(), "Bird_Line.mid");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.bpm).toBe(120);
      expect(res.data.title).toBe("Bird Line");
      expect(res.data.phrases.length).toBeGreaterThanOrEqual(1);
      expect(res.data.phrases[0].notes.map((n) => n.midi)).toEqual([60, 64]);
    }
  });

  it("rejects non-MIDI input gracefully", () => {
    const res = parseMidiToTranscription(new Uint8Array([1, 2, 3, 4]));
    expect(res.ok).toBe(false);
  });
});
