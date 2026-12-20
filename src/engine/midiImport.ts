// Zero-dependency Standard MIDI File (SMF Format 0 & 1) importer.
// Converts monophonic or melodic MIDI tracks directly into SoloTranscription chunks
// for Practice Hub TAB rendering, tempo-ladder drills, and live band play-along.

import { chunkNotesIntoPhrases } from "./transcriptions";
import type { SoloNote, SoloTranscription } from "./transcriptions";

interface RawMidiNote {
  tick: number;
  endTick: number;
  midi: number;
  channel: number;
}

interface ParsedTrack {
  name: string;
  notes: RawMidiNote[];
}

function readU16(bytes: Uint8Array, pos: number): number {
  return (bytes[pos] << 8) | bytes[pos + 1];
}

function readU32(bytes: Uint8Array, pos: number): number {
  return ((bytes[pos] << 24) >>> 0) + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
}

function readAscii(bytes: Uint8Array, pos: number, len: number): string {
  let s = "";
  for (let i = 0; i < len && pos + i < bytes.length; i++) {
    s += String.fromCharCode(bytes[pos + i]);
  }
  return s;
}

function readVlq(bytes: Uint8Array, state: { pos: number }, end: number): number {
  let value = 0;
  for (let i = 0; i < 4 && state.pos < end; i++) {
    const b = bytes[state.pos++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return value;
}

/**
 * Parses a Standard MIDI File buffer (`.mid`) into a `SoloTranscription`
 * split into 4-bar practice chunks. Selects the richest non-percussion track automatically.
 */
export function parseMidiToTranscription(
  buffer: ArrayBuffer | Uint8Array,
  filename = "Imported Solo.mid",
): { ok: true; data: SoloTranscription } | { ok: false; error: string } {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 14 || readAscii(bytes, 0, 4) !== "MThd") {
    return { ok: false, error: "Not a valid Standard MIDI file (missing MThd header)." };
  }

  const headerLen = readU32(bytes, 4);
  const trackCount = readU16(bytes, 10);
  const division = readU16(bytes, 12);
  if ((division & 0x8000) !== 0 || division === 0) {
    return { ok: false, error: "SMPTE timecode MIDI files are not supported (use ticks-per-beat)." };
  }
  const tpq = division;

  let pos = 8 + headerLen;
  let bpm = 132;
  let beatsPerBar = 4;
  const tracks: ParsedTrack[] = [];

  for (let t = 0; t < trackCount && pos + 8 <= bytes.length; t++) {
    const chunkId = readAscii(bytes, pos, 4);
    const chunkLen = readU32(bytes, pos + 4);
    pos += 8;
    const end = Math.min(bytes.length, pos + chunkLen);
    if (chunkId !== "MTrk") {
      pos = end;
      continue;
    }

    const st = { pos };
    let tick = 0;
    let runningStatus = 0;
    let name = "";
    const active = new Map<string, number>();
    const notes: RawMidiNote[] = [];

    while (st.pos < end) {
      tick += readVlq(bytes, st, end);
      if (st.pos >= end) break;
      let status = bytes[st.pos];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        st.pos++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const metaType = bytes[st.pos++] ?? 0;
        const len = readVlq(bytes, st, end);
        if (metaType === 0x51 && len === 3 && st.pos + 3 <= end) {
          const usPerQuarter = (bytes[st.pos] << 16) | (bytes[st.pos + 1] << 8) | bytes[st.pos + 2];
          if (usPerQuarter > 0) bpm = Math.round(60_000_000 / usPerQuarter);
        } else if (metaType === 0x58 && len >= 1 && st.pos < end) {
          const num = bytes[st.pos];
          if (num >= 1 && num <= 12) beatsPerBar = num;
        } else if (metaType === 0x03 && len > 0) {
          name = readAscii(bytes, st.pos, len).trim();
        }
        st.pos = Math.min(end, st.pos + len);
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        const len = readVlq(bytes, st, end);
        st.pos = Math.min(end, st.pos + len);
        continue;
      }

      const type = status & 0xf0;
      const channel = status & 0x0f;
      if (type === 0x90 || type === 0x80) {
        const note = bytes[st.pos++] ?? 0;
        const vel = bytes[st.pos++] ?? 0;
        const key = `${channel}:${note}`;
        if (type === 0x90 && vel > 0) {
          if (channel !== 9) active.set(key, tick);
        } else {
          const startTick = active.get(key);
          if (startTick !== undefined) {
            notes.push({ tick: startTick, endTick: Math.max(startTick + Math.round(tpq / 4), tick), midi: note, channel });
            active.delete(key);
          }
        }
      } else if (type === 0xc0 || type === 0xd0) {
        st.pos = Math.min(end, st.pos + 1);
      } else if (type === 0xa0 || type === 0xb0 || type === 0xe0) {
        st.pos = Math.min(end, st.pos + 2);
      }
    }

    // Close any hanging notes at track end
    for (const [key, startTick] of active.entries()) {
      const [chStr, noteStr] = key.split(":");
      notes.push({ tick: startTick, endTick: startTick + tpq, midi: Number(noteStr), channel: Number(chStr) });
    }

    if (notes.length > 0) tracks.push({ name, notes });
    pos = end;
  }

  if (tracks.length === 0) {
    return { ok: false, error: "No melodic MIDI notes found in this file." };
  }

  // Pick the track with the most notes (usually the solo/melody track)
  const best = [...tracks].sort((a, b) => b.notes.length - a.notes.length)[0];
  best.notes.sort((a, b) => a.tick - b.tick || b.midi - a.midi);

  // Convert to monophonic line (keep top note when simultaneous) quantized to 16ths
  const soloNotes: SoloNote[] = [];
  const stepTick = tpq / 4;
  let lastBeatAbs = -1;
  for (const n of best.notes) {
    const beatAbs = Math.round(n.tick / stepTick) / 4;
    if (beatAbs === lastBeatAbs) continue;
    lastBeatAbs = beatAbs;
    const durBeats = Math.max(0.25, Math.min(4, Math.round((n.endTick - n.tick) / stepTick) / 4));
    const bar = Math.floor(beatAbs / beatsPerBar) + 1;
    const beat = Number((beatAbs % beatsPerBar).toFixed(3));
    soloNotes.push({ bar, beat, dur: durBeats, midi: n.midi });
  }

  const baseTitle = filename.replace(/\.(mid|midi)$/i, "").replace(/[_-]+/g, " ").trim() || "MIDI Solo";
  const title = best.name && best.name.length > 2 ? `${baseTitle} (${best.name})` : baseTitle;
  const id = `mid:${baseTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${soloNotes.length}`;
  const maxBar = soloNotes.reduce((m, n) => Math.max(m, n.bar), 1);
  const form = Array.from({ length: maxBar }, () => ["NC"]);
  const phrases = chunkNotesIntoPhrases(id, soloNotes, 4, form);

  return {
    ok: true,
    data: {
      id,
      title,
      artist: "MIDI Import",
      instrument: best.name || "Solo",
      style: "Swing",
      bpm: Math.max(40, Math.min(320, bpm)),
      key: "C",
      source: "import",
      license: "Local MIDI import",
      form,
      phrases,
    },
  };
}
