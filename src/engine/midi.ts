// Standard MIDI File export (type 1), so a performance can be opened in a
// notation program or a DAW (audio workstation) and compared with a recording.

import { eventTime } from "./timing";
import type { TimingOptions } from "./timing";
import type { DrumPiece, Instrument, NoteEvent } from "./types";

const PPQ = 480;

/** General MIDI percussion numbers (channel 10). */
export const GM_DRUMS: Record<DrumPiece, number> = {
  kick: 36,
  crossStick: 37,
  snare: 38,
  snareGhost: 38,
  hihat: 42,
  hihatFoot: 44,
  crash: 49,
  ride: 51,
  rideBell: 53,
};

const CHANNEL: Record<Instrument, number> = { piano: 0, bass: 1, drums: 9, melody: 2 };
const PROGRAM: Record<Instrument, number> = { piano: 0, bass: 32, drums: 0, melody: 11 };

function varLen(n: number): number[] {
  const bytes = [n & 0x7f];
  while ((n >>= 7) > 0) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}

function chunk(type: string, data: number[]): number[] {
  const len = data.length;
  return [...[...type].map((c) => c.charCodeAt(0)), (len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...data];
}

function trackOf(messages: { tick: number; bytes: number[] }[]): number[] {
  messages.sort((a, b) => a.tick - b.tick || (a.bytes[0] & 0xf0) - (b.bytes[0] & 0xf0));
  const data: number[] = [];
  let last = 0;
  for (const m of messages) {
    data.push(...varLen(m.tick - last), ...m.bytes);
    last = m.tick;
  }
  data.push(0, 0xff, 0x2f, 0);
  return chunk("MTrk", data);
}

function nameEvent(name: string): number[] {
  const bytes = [...name].map((c) => c.charCodeAt(0) & 0x7f);
  return [0xff, 0x03, ...varLen(bytes.length), ...bytes];
}

/** Writes the performed timing (swing and placement included) into a MIDI file at a fixed tempo. */
export function toMidi(
  events: NoteEvent[],
  opts: TimingOptions,
  /** Time signatures and the beat (count-in included) from which each holds. */
  meters: { beat: number; sig: string }[] = [{ beat: 0, sig: "4/4" }],
): Uint8Array<ArrayBuffer> {
  const ticksPerSecond = (opts.tempo / 60) * PPQ;
  const usPerQuarter = Math.round(60_000_000 / opts.tempo);
  const tempoTrack = trackOf([
    { tick: 0, bytes: nameEvent("tempo") },
    { tick: 0, bytes: [0xff, 0x51, 0x03, (usPerQuarter >> 16) & 255, (usPerQuarter >> 8) & 255, usPerQuarter & 255] },
    ...meters.map(({ beat, sig }) => {
      const [num, den] = sig.split("/").map(Number);
      return { tick: Math.round(beat * PPQ), bytes: [0xff, 0x58, 0x04, num, Math.log2(den), 24, 8] };
    }),
  ]);

  const tracks = (["piano", "bass", "drums", "melody"] as Instrument[])
    .filter((instrument) => instrument !== "melody" || events.some((e) => e.instrument === "melody"))
    .map((instrument) => {
    const ch = CHANNEL[instrument];
    const messages: { tick: number; bytes: number[] }[] = [
      { tick: 0, bytes: nameEvent(instrument) },
      { tick: 0, bytes: [0xc0 | ch, PROGRAM[instrument]] },
    ];
    for (const e of events.filter((x) => x.instrument === instrument)) {
      const { start, duration } = eventTime(e, opts);
      const note = instrument === "drums" ? GM_DRUMS[e.piece!] : e.midi!;
      const on = Math.round(start * ticksPerSecond);
      const off = Math.max(on + 1, Math.round((start + duration) * ticksPerSecond));
      messages.push({ tick: on, bytes: [0x90 | ch, note, Math.max(1, Math.min(127, e.velocity))] });
      messages.push({ tick: off, bytes: [0x80 | ch, note, 0] });
    }
    return trackOf(messages);
  });

  const header = chunk("MThd", [0, 1, 0, 1 + tracks.length, (PPQ >> 8) & 255, PPQ & 255]);
  return new Uint8Array([...header, ...tempoTrack, ...tracks.flat()]);
}
