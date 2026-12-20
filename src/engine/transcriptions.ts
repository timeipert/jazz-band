import { transposeSymbol } from "./transpose";

// Solo transcription model, monophonic TAB position solver (guitar & bass),
// transposing instrument helpers (C / Bb / Eb), session queue helpers,
// and original built-in practice etudes.
// Compatible with exports from scripts/export_wjd.py (Weimar Jazz Database, ODbL).

export type InstrumentTabMode = "guitar" | "bass" | "bass5" | "bass6" | "keys" | "concert" | "bb" | "eb";

export interface SoloNote {
  /** 1-based bar number inside the solo/form. */
  bar: number;
  /** 0-based beat offset inside the bar (e.g. 0, 0.5, 1, 2.5). */
  beat: number;
  /** Duration in quarter-note beats (e.g. 0.5 = eighth, 1 = quarter). */
  dur: number;
  /** Concert MIDI pitch (e.g. 60 = C4). */
  midi: number;
  /** Optional chord symbol at this beat. */
  chord?: string;
}

export interface SoloPhrase {
  id: string;
  title: string;
  barStart: number;
  barEnd: number;
  chords: string[];
  focus?: string;
  notes: SoloNote[];
}

export interface SoloTranscription {
  id: string;
  title: string;
  artist: string;
  instrument: string;
  style: string;
  bpm: number;
  key: string;
  source: "demo" | "wjd" | "import";
  license: string;
  form: string[][];
  phrases: SoloPhrase[];
}

export interface TabAssignment {
  midi: number;
  /** 1-based string number (1 = highest string, N = lowest string). */
  str: number;
  fret: number;
}

export interface PhraseProgress {
  status: "new" | "learning" | "learned";
  /** Current tempo ladder target as percentage of solo BPM (60..100). */
  tempoPct: number;
  loopsDone: number;
  lastPracticed: number;
}

export interface StringDef {
  str: number;
  midi: number;
  name: string;
}

export const GUITAR_STRINGS: readonly StringDef[] = [
  { str: 6, midi: 40, name: "E" },
  { str: 5, midi: 45, name: "A" },
  { str: 4, midi: 50, name: "D" },
  { str: 3, midi: 55, name: "G" },
  { str: 2, midi: 59, name: "B" },
  { str: 1, midi: 64, name: "e" },
];

export const BASS_STRINGS: readonly StringDef[] = [
  { str: 4, midi: 28, name: "E" },
  { str: 3, midi: 33, name: "A" },
  { str: 2, midi: 38, name: "D" },
  { str: 1, midi: 43, name: "G" },
];

export const BASS5_STRINGS: readonly StringDef[] = [
  { str: 5, midi: 23, name: "B" },
  { str: 4, midi: 28, name: "E" },
  { str: 3, midi: 33, name: "A" },
  { str: 2, midi: 38, name: "D" },
  { str: 1, midi: 43, name: "G" },
];

export const BASS6_STRINGS: readonly StringDef[] = [
  { str: 6, midi: 23, name: "B" },
  { str: 5, midi: 28, name: "E" },
  { str: 4, midi: 33, name: "A" },
  { str: 3, midi: 38, name: "D" },
  { str: 2, midi: 43, name: "G" },
  { str: 1, midi: 48, name: "C" },
];

export type TabInstrument = "guitar" | "bass" | "bass5" | "bass6";

export const isBassTab = (mode: InstrumentTabMode): mode is "bass" | "bass5" | "bass6" =>
  mode === "bass" || mode === "bass5" || mode === "bass6";

export const isTabInstrument = (mode: InstrumentTabMode): mode is TabInstrument =>
  mode === "guitar" || isBassTab(mode);

export const INSTRUMENT_MODES: readonly { id: InstrumentTabMode; label: string; short: string; transpose: number }[] = [
  { id: "guitar", label: "Guitar (6-str TAB)", short: "Guitar", transpose: 0 },
  { id: "bass", label: "Bass 4-str (E–A–D–G)", short: "Bass 4", transpose: 0 },
  { id: "bass5", label: "Bass 5-str (B–E–A–D–G)", short: "Bass 5", transpose: 0 },
  { id: "bass6", label: "Bass 6-str (B–E–A–D–G–C)", short: "Bass 6", transpose: 0 },
  { id: "keys", label: "Keys / Piano (C)", short: "Keys", transpose: 0 },
  { id: "concert", label: "Concert Pitch (C)", short: "C", transpose: 0 },
  { id: "bb", label: "B♭ Horn (Trp/Tenor)", short: "B♭", transpose: 2 },
  { id: "eb", label: "E♭ Horn (Alto/Bari)", short: "E♭", transpose: 9 },
];

/** Shifts a concert MIDI note into a comfortable octave inside [minMidi, maxMidi]. */
export function fitMidiToRange(midi: number, minMidi: number, maxMidi: number): number {
  let m = midi;
  while (m < minMidi) m += 12;
  while (m > maxMidi) m -= 12;
  return m;
}

/** Returns all playable (string, fret) options for a single MIDI pitch on the given tuning. */
export function candidatePositions(midi: number, strings: readonly StringDef[], maxFret = 17): TabAssignment[] {
  const low = strings[0].midi;
  const high = strings[strings.length - 1].midi + maxFret;
  const target = fitMidiToRange(midi, low, high);
  const out: TabAssignment[] = [];
  for (const s of strings) {
    const fret = target - s.midi;
    if (fret >= 0 && fret <= maxFret) {
      out.push({ midi: target, str: s.str, fret });
    }
  }
  if (out.length === 0) {
    return [{ midi: low, str: strings[0].str, fret: 0 }];
  }
  return out;
}

/**
 * Uses dynamic programming to find a smooth monophonic TAB fingering across a phrase,
 * preferring middle neck positions and minimizing left-hand position jumps.
 */
export function assignMonophonicTab(notes: readonly SoloNote[], mode: TabInstrument): TabAssignment[] {
  if (notes.length === 0) return [];
  const strings =
    mode === "bass6" ? BASS6_STRINGS : mode === "bass5" ? BASS5_STRINGS : mode === "bass" ? BASS_STRINGS : GUITAR_STRINGS;
  const maxFret = mode === "guitar" ? 17 : mode === "bass6" ? 20 : 17;
  const preferredCenter = mode === "guitar" ? 7 : mode === "bass6" ? 7 : 5;

  // For horn/piano solos played on bass, shift down by octaves based on median pitch.
  const sortedPitches = [...notes].map((n) => n.midi).sort((a, b) => a - b);
  const median = sortedPitches[Math.floor(sortedPitches.length / 2)];
  let octaveShift = 0;
  if (mode === "bass6") {
    while (median + octaveShift > 64) octaveShift -= 12;
    while (median + octaveShift < 33) octaveShift += 12;
  } else if (isBassTab(mode)) {
    while (median + octaveShift > 52) octaveShift -= 12;
    while (median + octaveShift < 33) octaveShift += 12;
  } else {
    while (median + octaveShift > 76) octaveShift -= 12;
    while (median + octaveShift < 48) octaveShift += 12;
  }

  const layers = notes.map((n) => candidatePositions(n.midi + octaveShift, strings, maxFret));
  const dp: number[][] = layers.map((l) => l.map(() => Infinity));
  const prev: number[][] = layers.map((l) => l.map(() => -1));

  const singleCost = (p: TabAssignment) => {
    const openBonus = p.fret === 0 ? -0.3 : 0;
    return Math.abs(p.fret - preferredCenter) * 0.18 + openBonus;
  };
  const stepCost = (a: TabAssignment, b: TabAssignment) => {
    const fretDist = a.fret === 0 || b.fret === 0 ? 1.2 : Math.abs(a.fret - b.fret);
    const strDist = Math.abs(a.str - b.str);
    return fretDist * (fretDist <= 4 ? 0.5 : 1.35) + strDist * 0.35;
  };

  for (let j = 0; j < layers[0].length; j++) {
    dp[0][j] = singleCost(layers[0][j]);
  }
  for (let i = 1; i < layers.length; i++) {
    for (let j = 0; j < layers[i].length; j++) {
      const cur = layers[i][j];
      const base = singleCost(cur);
      for (let k = 0; k < layers[i - 1].length; k++) {
        const score = dp[i - 1][k] + stepCost(layers[i - 1][k], cur) + base;
        if (score < dp[i][j]) {
          dp[i][j] = score;
          prev[i][j] = k;
        }
      }
    }
  }

  let bestLast = 0;
  for (let j = 1; j < layers[layers.length - 1].length; j++) {
    if (dp[layers.length - 1][j] < dp[layers.length - 1][bestLast]) bestLast = j;
  }

  const out: TabAssignment[] = new Array(notes.length);
  let idx = bestLast;
  for (let i = notes.length - 1; i >= 0; i--) {
    out[i] = layers[i][idx];
    idx = prev[i][idx];
  }
  return out;
}

/** Splits a sorted note list into fixed-size bar phrases (e.g. 2 or 4 bars each). */
export function chunkNotesIntoPhrases(
  soloId: string,
  notes: readonly SoloNote[],
  barsPerChunk = 4,
  chordsByBar: string[][] = [],
): SoloPhrase[] {
  if (notes.length === 0) return [];
  const sorted = [...notes].sort((a, b) => a.bar - b.bar || a.beat - b.beat);
  const minBar = sorted[0].bar;
  const maxBar = sorted[sorted.length - 1].bar;
  const phrases: SoloPhrase[] = [];
  for (let start = minBar; start <= maxBar; start += barsPerChunk) {
    const end = Math.min(maxBar, start + barsPerChunk - 1);
    const slice = sorted.filter((n) => n.bar >= start && n.bar <= end);
    if (slice.length === 0) continue;
    const chords: string[] = [];
    for (let b = start; b <= end; b++) {
      const barChords = chordsByBar[b - 1];
      if (barChords && barChords.length) chords.push(barChords.join(" / "));
      else {
        const found = slice.find((n) => n.bar === b && n.chord)?.chord;
        chords.push(found ?? "–");
      }
    }
    phrases.push({
      id: `${soloId}:b${start}-${end}`,
      title: `Bars ${start}–${end}`,
      barStart: start,
      barEnd: end,
      chords,
      notes: slice,
    });
  }
  return phrases;
}

/** Returns the next phrase to practice in a planned session queue (learning → new → oldest learned). */
export function nextPracticePhrase(
  transcriptions: readonly SoloTranscription[],
  progress: Record<string, PhraseProgress>,
): { transcription: SoloTranscription; phrase: SoloPhrase; state: PhraseProgress } | null {
  const candidates: { transcription: SoloTranscription; phrase: SoloPhrase; state: PhraseProgress; rank: number }[] = [];
  for (const t of transcriptions) {
    for (const p of t.phrases) {
      const st: PhraseProgress = progress[p.id] ?? { status: "new", tempoPct: 60, loopsDone: 0, lastPracticed: 0 };
      const rank = st.status === "learning" ? 0 : st.status === "new" ? 1 : 2;
      candidates.push({ transcription: t, phrase: p, state: st, rank });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.rank - b.rank || a.state.lastPracticed - b.state.lastPracticed);
  const { transcription, phrase, state } = candidates[0];
  return { transcription, phrase, state };
}

/** Advances the tempo ladder step (60 → 70 → 80 → 90 → 100%). */
export function nextTempoStep(currentPct: number): number {
  const steps = [60, 70, 80, 90, 100];
  for (const s of steps) {
    if (s > currentPct) return s;
  }
  return 100;
}

/** Transposes a phrase's notes and bar chord symbols by `semitones` for 12-key practice. */
export function transposePhrase(phrase: SoloPhrase, semitones: number): SoloPhrase {
  if (!semitones) return phrase;
  return {
    ...phrase,
    chords: phrase.chords.map((c) =>
      c
        .split("/")
        .map((part) => {
          const sym = part.trim();
          if (!sym || sym === "–" || sym === "NC") return sym;
          try {
            return transposeSymbol(sym, semitones);
          } catch {
            return sym;
          }
        })
        .join(" / "),
    ),
    notes: phrase.notes.map((n) => ({
      ...n,
      midi: n.midi + semitones,
    })),
  };
}

/** Validates and parses a JSON solo transcription (e.g. from scripts/export_wjd.py). */
export function parseTranscriptionJson(raw: string): { ok: true; data: SoloTranscription } | { ok: false; error: string } {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" };
  }
  if (!obj || typeof obj !== "object") return { ok: false, error: "Expected a JSON object." };
  const rec = obj as Record<string, unknown>;
  if (typeof rec.title !== "string" || !rec.title.trim()) return { ok: false, error: "Missing title." };
  const form = Array.isArray(rec.form) ? (rec.form as string[][]) : [];
  const rawNotes = Array.isArray(rec.notes) ? (rec.notes as SoloNote[]) : null;
  const rawPhrases = Array.isArray(rec.phrases) ? (rec.phrases as SoloPhrase[]) : null;
  const id = typeof rec.id === "string" && rec.id ? rec.id : `imp:${rec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const phrases =
    rawPhrases && rawPhrases.length > 0
      ? rawPhrases
      : rawNotes && rawNotes.length > 0
        ? chunkNotesIntoPhrases(id, rawNotes, 4, form)
        : [];
  if (phrases.length === 0) return { ok: false, error: "No phrases or notes found." };
  return {
    ok: true,
    data: {
      id,
      title: rec.title,
      artist: typeof rec.artist === "string" ? rec.artist : "Unknown",
      instrument: typeof rec.instrument === "string" ? rec.instrument : "Solo",
      style: typeof rec.style === "string" ? rec.style : "Swing",
      bpm: typeof rec.bpm === "number" && Number.isFinite(rec.bpm) ? rec.bpm : 140,
      key: typeof rec.key === "string" ? rec.key : "C",
      source: rec.source === "wjd" ? "wjd" : "import",
      license: typeof rec.license === "string" ? rec.license : "Local import",
      form,
      phrases,
    },
  };
}

/** Original built-in jazz-vocabulary etudes for instant chunk-by-chunk practice. */
export const DEMO_TRANSCRIPTIONS: SoloTranscription[] = [
  {
    id: "demo-bb-blues",
    title: "B♭ Blues Vocabulary Etude",
    artist: "Jazz Band Etudes",
    instrument: "Tenor / Guitar",
    style: "Swing",
    bpm: 132,
    key: "B♭",
    source: "demo",
    license: "Original / CC0",
    form: [
      ["Bb7"], ["Eb7"], ["Bb7"], ["Bb7"],
      ["Eb7"], ["Eb7"], ["Bb7"], ["G7"],
      ["Cm7"], ["F7"], ["Bb7", "G7"], ["Cm7", "F7"],
    ],
    phrases: [
      {
        id: "demo-bb-blues:p1",
        title: "Bars 1–4 · Blues Call",
        barStart: 1,
        barEnd: 4,
        chords: ["Bb7", "Eb7", "Bb7", "Bb7"],
        focus: "Minor-to-major 3rd blues inflection & guide tones",
        notes: [
          { bar: 1, beat: 0, dur: 0.5, midi: 58 },
          { bar: 1, beat: 0.5, dur: 0.5, midi: 61 },
          { bar: 1, beat: 1, dur: 0.5, midi: 62 },
          { bar: 1, beat: 1.5, dur: 0.5, midi: 65 },
          { bar: 1, beat: 2, dur: 1, midi: 68 },
          { bar: 1, beat: 3, dur: 0.5, midi: 67 },
          { bar: 1, beat: 3.5, dur: 0.5, midi: 65 },
          { bar: 2, beat: 0, dur: 1, midi: 63 },
          { bar: 2, beat: 1, dur: 0.5, midi: 61 },
          { bar: 2, beat: 1.5, dur: 0.5, midi: 58 },
          { bar: 2, beat: 2, dur: 1, midi: 55 },
          { bar: 2, beat: 3, dur: 1, midi: 58 },
          { bar: 3, beat: 0, dur: 0.5, midi: 62 },
          { bar: 3, beat: 0.5, dur: 0.5, midi: 65 },
          { bar: 3, beat: 1, dur: 0.5, midi: 68 },
          { bar: 3, beat: 1.5, dur: 0.5, midi: 67 },
          { bar: 3, beat: 2, dur: 1, midi: 65 },
          { bar: 4, beat: 0, dur: 0.5, midi: 61 },
          { bar: 4, beat: 0.5, dur: 0.5, midi: 62 },
          { bar: 4, beat: 1, dur: 1, midi: 58 },
        ],
      },
      {
        id: "demo-bb-blues:p2",
        title: "Bars 5–8 · IV7 & VI7 Setup",
        barStart: 5,
        barEnd: 8,
        chords: ["Eb7", "Eb7", "Bb7", "G7"],
        focus: "Arpeggio approach into G7♭9 (B → A♭)",
        notes: [
          { bar: 5, beat: 0, dur: 0.5, midi: 67 },
          { bar: 5, beat: 0.5, dur: 0.5, midi: 70 },
          { bar: 5, beat: 1, dur: 0.5, midi: 73 },
          { bar: 5, beat: 1.5, dur: 0.5, midi: 72 },
          { bar: 5, beat: 2, dur: 1, midi: 70 },
          { bar: 6, beat: 0, dur: 0.5, midi: 67 },
          { bar: 6, beat: 0.5, dur: 0.5, midi: 65 },
          { bar: 6, beat: 1, dur: 0.5, midi: 63 },
          { bar: 6, beat: 1.5, dur: 0.5, midi: 61 },
          { bar: 6, beat: 2, dur: 1, midi: 58 },
          { bar: 7, beat: 0, dur: 0.5, midi: 62 },
          { bar: 7, beat: 0.5, dur: 0.5, midi: 65 },
          { bar: 7, beat: 1, dur: 1, midi: 67 },
          { bar: 8, beat: 0, dur: 0.5, midi: 68 },
          { bar: 8, beat: 0.5, dur: 0.5, midi: 65 },
          { bar: 8, beat: 1, dur: 0.5, midi: 62 },
          { bar: 8, beat: 1.5, dur: 0.5, midi: 59 },
          { bar: 8, beat: 2, dur: 1, midi: 60 },
        ],
      },
      {
        id: "demo-bb-blues:p3",
        title: "Bars 9–12 · ii–V Turnaround",
        barStart: 9,
        barEnd: 12,
        chords: ["Cm7", "F7", "Bb7 / G7", "Cm7 / F7"],
        focus: "Classic bebop enclosure on F7 → B♭",
        notes: [
          { bar: 9, beat: 0, dur: 0.5, midi: 60 },
          { bar: 9, beat: 0.5, dur: 0.5, midi: 63 },
          { bar: 9, beat: 1, dur: 0.5, midi: 67 },
          { bar: 9, beat: 1.5, dur: 0.5, midi: 70 },
          { bar: 9, beat: 2, dur: 1, midi: 69 },
          { bar: 10, beat: 0, dur: 0.5, midi: 67 },
          { bar: 10, beat: 0.5, dur: 0.5, midi: 65 },
          { bar: 10, beat: 1, dur: 0.5, midi: 63 },
          { bar: 10, beat: 1.5, dur: 0.5, midi: 61 },
          { bar: 10, beat: 2, dur: 1, midi: 62 },
          { bar: 11, beat: 0, dur: 0.5, midi: 65 },
          { bar: 11, beat: 0.5, dur: 0.5, midi: 63 },
          { bar: 11, beat: 1, dur: 0.5, midi: 62 },
          { bar: 11, beat: 1.5, dur: 0.5, midi: 59 },
          { bar: 12, beat: 0, dur: 0.5, midi: 60 },
          { bar: 12, beat: 0.5, dur: 0.5, midi: 63 },
          { bar: 12, beat: 1, dur: 1, midi: 65 },
        ],
      },
    ],
  },
  {
    id: "demo-minor-251",
    title: "Minor ii–V–i Bebop Study",
    artist: "Jazz Band Etudes",
    instrument: "Guitar / Keys",
    style: "Swing",
    bpm: 120,
    key: "G min",
    source: "demo",
    license: "Original / CC0",
    form: [
      ["Am7b5"], ["D7alt"], ["Gm7"], ["Gm7"],
      ["Cm7"], ["F7"], ["Bbmaj7"], ["D7alt"],
    ],
    phrases: [
      {
        id: "demo-minor-251:p1",
        title: "Bars 1–4 · Am7♭5 → D7alt → Gm7",
        barStart: 1,
        barEnd: 4,
        chords: ["Am7b5", "D7alt", "Gm7", "Gm7"],
        focus: "Locrian arpeggio into altered ♭9/#9 resolution",
        notes: [
          { bar: 1, beat: 0, dur: 0.5, midi: 57 },
          { bar: 1, beat: 0.5, dur: 0.5, midi: 60 },
          { bar: 1, beat: 1, dur: 0.5, midi: 63 },
          { bar: 1, beat: 1.5, dur: 0.5, midi: 67 },
          { bar: 1, beat: 2, dur: 1, midi: 66 },
          { bar: 2, beat: 0, dur: 0.5, midi: 65 },
          { bar: 2, beat: 0.5, dur: 0.5, midi: 63 },
          { bar: 2, beat: 1, dur: 0.5, midi: 62 },
          { bar: 2, beat: 1.5, dur: 0.5, midi: 60 },
          { bar: 2, beat: 2, dur: 1, midi: 58 },
          { bar: 3, beat: 0, dur: 0.5, midi: 55 },
          { bar: 3, beat: 0.5, dur: 0.5, midi: 58 },
          { bar: 3, beat: 1, dur: 0.5, midi: 62 },
          { bar: 3, beat: 1.5, dur: 0.5, midi: 65 },
          { bar: 3, beat: 2, dur: 1, midi: 67 },
        ],
      },
      {
        id: "demo-minor-251:p2",
        title: "Bars 5–8 · Relative Major II–V–I",
        barStart: 5,
        barEnd: 8,
        chords: ["Cm7", "F7", "Bbmaj7", "D7alt"],
        focus: "Smooth stepwise guide-tone connection (E♭ → D → C → B♭)",
        notes: [
          { bar: 5, beat: 0, dur: 0.5, midi: 63 },
          { bar: 5, beat: 0.5, dur: 0.5, midi: 67 },
          { bar: 5, beat: 1, dur: 0.5, midi: 70 },
          { bar: 5, beat: 1.5, dur: 0.5, midi: 69 },
          { bar: 5, beat: 2, dur: 1, midi: 65 },
          { bar: 6, beat: 0, dur: 0.5, midi: 63 },
          { bar: 6, beat: 0.5, dur: 0.5, midi: 60 },
          { bar: 6, beat: 1, dur: 0.5, midi: 61 },
          { bar: 6, beat: 1.5, dur: 0.5, midi: 62 },
          { bar: 7, beat: 0, dur: 1, midi: 62 },
          { bar: 7, beat: 1, dur: 0.5, midi: 65 },
          { bar: 7, beat: 1.5, dur: 0.5, midi: 69 },
          { bar: 8, beat: 0, dur: 0.5, midi: 66 },
          { bar: 8, beat: 0.5, dur: 0.5, midi: 63 },
          { bar: 8, beat: 1, dur: 1, midi: 60 },
        ],
      },
    ],
  },
  {
    id: "demo-feraud-lydian-dom",
    title: "Modern Fusion Transitions (C7#11 → F7#11 → ii–Valt–I)",
    artist: "Modern Fusion Study",
    instrument: "Bass 5/6 / Guitar",
    style: "Funk",
    bpm: 112,
    key: "C",
    source: "demo",
    license: "Original / CC0",
    form: [["C7#11"], ["F7#11"], ["Dm9", "G7alt"], ["Cmaj9#11"]],
    phrases: [
      {
        id: "demo-feraud-lydian-dom:p1",
        title: "Bars 1–2 · Triad Pairs Voice-Led C7#11 → F7#11",
        barStart: 1,
        barEnd: 2,
        chords: ["C7#11", "F7#11"],
        focus: "C+D triads on C7#11 pivoting by half-step (B♭ → A) into F+G triads on F7#11",
        notes: [
          { bar: 1, beat: 0, dur: 0.5, midi: 48, chord: "C7#11" },
          { bar: 1, beat: 0.5, dur: 0.5, midi: 52, chord: "C7#11" },
          { bar: 1, beat: 1, dur: 0.5, midi: 55, chord: "C7#11" },
          { bar: 1, beat: 1.5, dur: 0.5, midi: 54, chord: "C7#11" },
          { bar: 1, beat: 2, dur: 0.5, midi: 50, chord: "C7#11" },
          { bar: 1, beat: 2.5, dur: 0.5, midi: 54, chord: "C7#11" },
          { bar: 1, beat: 3, dur: 0.5, midi: 57, chord: "C7#11" },
          { bar: 1, beat: 3.5, dur: 0.5, midi: 58, chord: "C7#11" },
          { bar: 2, beat: 0, dur: 0.5, midi: 57, chord: "F7#11" },
          { bar: 2, beat: 0.5, dur: 0.5, midi: 60, chord: "F7#11" },
          { bar: 2, beat: 1, dur: 0.5, midi: 65, chord: "F7#11" },
          { bar: 2, beat: 1.5, dur: 0.5, midi: 62, chord: "F7#11" },
          { bar: 2, beat: 2, dur: 0.5, midi: 59, chord: "F7#11" },
          { bar: 2, beat: 2.5, dur: 0.5, midi: 55, chord: "F7#11" },
          { bar: 2, beat: 3, dur: 0.5, midi: 53, chord: "F7#11" },
          { bar: 2, beat: 3.5, dur: 0.5, midi: 51, chord: "F7#11" },
        ],
      },
      {
        id: "demo-feraud-lydian-dom:p2",
        title: "Bars 3–4 · Quartal Dm9 → G7alt → Cmaj9#11",
        barStart: 3,
        barEnd: 4,
        chords: ["Dm9 / G7alt", "Cmaj9#11"],
        focus: "Quartal stack on Dm9 → A♭ Melodic Minor over G7alt → #11 landing on Cmaj9#11",
        notes: [
          { bar: 3, beat: 0, dur: 0.5, midi: 52, chord: "Dm9" },
          { bar: 3, beat: 0.5, dur: 0.5, midi: 57, chord: "Dm9" },
          { bar: 3, beat: 1, dur: 0.5, midi: 60, chord: "Dm9" },
          { bar: 3, beat: 1.5, dur: 0.5, midi: 64, chord: "Dm9" },
          { bar: 3, beat: 2, dur: 0.5, midi: 63, chord: "G7alt" },
          { bar: 3, beat: 2.5, dur: 0.5, midi: 59, chord: "G7alt" },
          { bar: 3, beat: 3, dur: 0.5, midi: 56, chord: "G7alt" },
          { bar: 3, beat: 3.5, dur: 0.5, midi: 53, chord: "G7alt" },
          { bar: 4, beat: 0, dur: 1.0, midi: 54, chord: "Cmaj9#11" },
          { bar: 4, beat: 1, dur: 0.5, midi: 59, chord: "Cmaj9#11" },
          { bar: 4, beat: 1.5, dur: 0.5, midi: 62, chord: "Cmaj9#11" },
          { bar: 4, beat: 2, dur: 1.5, midi: 55, chord: "Cmaj9#11" },
        ],
      },
    ],
  },
];
