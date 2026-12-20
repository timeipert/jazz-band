// Parses compact text licks like "F3:0.5 Ab3:0.5 Bb3:1 r:0.5 C4:1"
// into playable SoloTranscription chunks for instant TAB rendering & looping.

import { chunkNotesIntoPhrases } from "./transcriptions";
import type { SoloNote, SoloTranscription } from "./transcriptions";

const NOTE_BASE: Record<string, number> = {
  c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11,
};

function parsePitchToken(token: string): number | null {
  const m = token.trim().match(/^([a-gA-G])([#b♭♯]?)(-?\d)?$/);
  if (!m) return null;
  const letter = m[1].toLowerCase();
  const acc = m[2];
  const octave = m[3] !== undefined ? Number(m[3]) : 3; // sensible bass/mid default
  let pc = NOTE_BASE[letter];
  if (acc === "#" || acc === "♯") pc += 1;
  else if (acc === "b" || acc === "♭") pc -= 1;
  return (octave + 1) * 12 + pc;
}

/**
 * Parses whitespace-separated tokens `<pitch>[:<beats>]` (e.g. `C3:0.5 Eb3:0.5 G3:1 r:0.5 Bb3:1`).
 * Rests are written as `r:<beats>` or `-:<beats>`. Default duration is `0.5` beats (eighth note).
 */
export function parseLickText(
  raw: string,
  title = "Quick Lick",
  bpm = 112,
): { ok: true; data: SoloTranscription } | { ok: false; error: string } {
  const tokens = raw
    .split(/[\s,|]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return { ok: false, error: "Enter at least one note, e.g. F3:0.5 Ab3:0.5 Bb3:1." };

  const notes: SoloNote[] = [];
  let cursorBeats = 0;

  for (const tok of tokens) {
    const [pitchPart, durPart] = tok.split(":");
    const dur = durPart !== undefined ? Number(durPart) : 0.5;
    if (!Number.isFinite(dur) || dur <= 0 || dur > 8) {
      return { ok: false, error: `Invalid duration in “${tok}”.` };
    }
    if (pitchPart.toLowerCase() === "r" || pitchPart === "-") {
      cursorBeats += dur;
      continue;
    }
    const midi = parsePitchToken(pitchPart);
    if (midi === null || midi < 20 || midi > 96) {
      return { ok: false, error: `Could not read note “${tok}”. Use e.g. F3:0.5 or r:1.` };
    }
    const bar = Math.floor(cursorBeats / 4) + 1;
    const beat = Number((cursorBeats % 4).toFixed(3));
    notes.push({ bar, beat, dur, midi });
    cursorBeats += dur;
  }

  if (notes.length === 0) return { ok: false, error: "No playable notes found (only rests)." };

  const maxBar = notes.reduce((m, n) => Math.max(m, n.bar), 1);
  const form = Array.from({ length: maxBar }, () => ["NC"]);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "lick";
  const id = `lick:${slug}:${notes.length}:${notes[0].midi}`;
  const phrases = chunkNotesIntoPhrases(id, notes, 4, form);

  return {
    ok: true,
    data: {
      id,
      title: title.trim() || "Quick Lick",
      artist: "Quick Lick",
      instrument: "Bass / Solo",
      style: "Swing",
      bpm: Math.max(40, Math.min(260, bpm)),
      key: "C",
      source: "import",
      license: "Local entry",
      form,
      phrases,
    },
  };
}
