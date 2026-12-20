// User interface of the listening prototype.

import { perform } from "./engine/arrange";
import { toMidi } from "./engine/midi";
import { autoSwing, estimateTempo } from "./engine/timing";
import { PARAMETERS, PRESETS, presetCurves, spliceChorus } from "./engine/curves";
import type { FormShapeInfo, Preset } from "./engine/curves";
import type { ChorusPlan, CompInstrument, Feel, Hit, HitStrength, Instrument } from "./engine/types";
import { compSound, inferFeelFromStyle, Player, resolveBassSound, resolveCompInstrument, SOLOISTS } from "./audio/player";
import type { BassChoice, CompChoice, DrumKitChoice, Loop, Soloist } from "./audio/player";
import { isBluetooth, Listener } from "./audio/listener";
import { noteName } from "./engine/heard";
import { analyseTake, estimateOffset, judgeNotes, moreFeedback, snapshotTimeline } from "./engine/analysis";
import type { JudgedNote, TakeNote, TakeSummary } from "./engine/analysis";
import { analyseOffline } from "./engine/offline";
import { encodeWav } from "./audio/wav";
import type { Timeline } from "./engine/timeline";
import { Recorder } from "./audio/recorder";
import { describeProblems, Review, spotsOf } from "./ui/review";
import type { ReviewOptions, Spot } from "./ui/review";
import { snapshotBars, takesOf } from "./songs/takes";
import type { TakeBody, TakeMeta } from "./songs/takes";
import { openTakes } from "./audio/takedb";
import type { TakeStore } from "./audio/takedb";
import { barMark, describeTake, historyLine } from "./ui/take";
import { drawLane } from "./ui/lane";
import type { LaneNote, LaneSpan } from "./ui/lane";
import { addRating, AFTER, BEFORE, loadRatings, removeLastRating } from "./ratings";
import type { Rating } from "./ratings";
import { defaultArrangement, randomScheme, SCHEMES } from "./songs";
import type { Scheme } from "./songs";
import { chartBars, checkPiece, decodePiece, encodePiece, parseAlts, parseChart, parseMeters } from "./songs/piece";
import type { Piece } from "./songs/piece";
import { barRhythm } from "./ui/rhythm";
import { cycleHit, spliceHits } from "./songs/hits";
import { createLens, createRulePanel } from "./ui/rulebook";
import { DEFAULT_WEIGHTS, RULES } from "./engine/rules";
import type { RuleWeights } from "./engine/rules";
import { createLanes } from "./ui/lanes";
import { createLevels } from "./ui/levels";
import { strokeStrip } from "./ui/strip";
import { createForm, MAX_CHORUSES } from "./ui/form";
import { createSheet } from "./ui/sheet";
import { createRoll } from "./ui/roll";
import { createRhythmbook } from "./ui/rhythmbook";
import { createBassbook } from "./ui/bassbook";
import { BASS_PATTERNS, patternsOfStyle, readBassPatterns } from "./engine/bassPatterns";
import { previewBass } from "./engine/bass";
import { parseChord } from "./engine/chords";
import { prettyChord } from "./ui/symbols";
import { renderBarChords } from "./ui/chordCell";
import { createPracticeHub, createPracticePanel } from "./ui/practice";
import { readJsonStorage, readStorage, writeJsonStorage, writeStorage } from "./ui/storage";
import { readRhythm } from "./engine/figures";
import type { Stab } from "./engine/figures";
import type { Part } from "./engine/score";
import { barKey, emptyEdits, TICKS, toEntries } from "./engine/score";
import type { BarEntry, Edits, Melody } from "./engine/score";
import { meterOf } from "./engine/meter";
import { keySignature, READINGS, transposeEdits, transposeMelody, transposeSymbol } from "./engine/transpose";
import { readScoreFile } from "./songs/musicxml";
import { checkSetlists } from "./songs/library";
import type { Setlists } from "./songs/library";
import { createRepertoire } from "./ui/repertoire";
import { createMixer } from "./ui/mixer";
import { createBassAmpPanel, createGuitarAmpPanel, createMasteringPanel } from "./ui/guitarAmp";
import { normalizeBassRig } from "./audio/bassAmp";
import { createTabs, createTheme } from "./ui/views";
import { normalizeGuitarRig } from "./audio/guitarAmp";
import { MASTERING_PRESETS, normalizeMastering } from "./audio/mastering";
import { computeAutoEq, readMix } from "./audio/mix";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const tempoInput = $<HTMLInputElement>("tempo");
const seedInput = $<HTMLInputElement>("seed");
const swingInput = $<HTMLInputElement>("swing");
const swingAuto = $<HTMLInputElement>("swingAuto");
const swingOut = $<HTMLOutputElement>("swingOut");
const status = $<HTMLSpanElement>("status");
const position = $<HTMLSpanElement>("position");
const tempoSlider = $<HTMLInputElement>("tempoSlider");

let player: Player | undefined;

function timing() {
  const tempo = Math.min(320, Math.max(60, Number(tempoInput.value) || 140));
  const swing = swingAuto.checked ? autoSwing(tempo) : Number(swingInput.value) / 100;
  const driftSeed = Number(seedInput.value) || 1;
  const driftAt = (beat: number) =>
    perf ? perf.timeline.barAt(Math.max(0, beat - perf.songStart)).expression.tempoDrift : 0.25;
  return { tempo, swing, driftAt, driftSeed };
}

function updateSwingDisplay() {
  const { swing } = timing();
  swingInput.value = String(Math.round(swing * 100));
  swingInput.disabled = swingAuto.checked;
  swingOut.textContent = `${Math.round(swing * 100)} %`;
}

const schemeSelect = $<HTMLSelectElement>("scheme");
const compSelect = $<HTMLSelectElement>("comp");
const bassSoundSelect = $<HTMLSelectElement>("bassSound");
const drumKitSelect = $<HTMLSelectElement>("drumKit");
const drumKitChoice = () => drumKitSelect.value as DrumKitChoice;
let scheme: Scheme = SCHEMES[0];
/** The hits of the form, each for every chorus or for some. */
let hits: Hit[] = defaultArrangement(scheme).hits;
const compChoice = () => compSelect.value as CompChoice;
let piece: Piece | undefined;
const styleHint = () => piece?.style;
const comp = (): CompInstrument => resolveCompInstrument(compChoice(), choruses[0]?.bass ?? "swing", styleHint());
const bassChoice = () => bassSoundSelect.value as BassChoice;
const FEEL_NAMES: Record<Feel, string> = {
  swing: "swing",
  halftime: "half-time",
  bossa: "bossa",
  samba: "samba",
  ballad: "ballad",
  afro: "afro-cuban",
  funk: "funk",
  blues: "blues shuffle",
};

// The plan of the session: the feel of each chorus and the style curves over all bars.
let choruses: ChorusPlan[] = defaultArrangement(scheme).choruses;
let soloistOf: (number | undefined)[] = choruses.map((_, i) => (i > 0 && i < choruses.length - 1 ? 0 : undefined));
let curves = defaultArrangement(scheme, "random").curves;
let selected = 0;
// What was written by hand: the melody and corrected bars of chords and bass.
let melody: Melody = { bars: {}, choruses: [1, choruses.length] };
const formShapeInfo = (): FormShapeInfo => ({
  themes: melody.choruses.map((c) => c - 1),
  soloists: soloistOf,
});
let edits: Edits = emptyEdits();
/** True while there is written music that is not saved. */
let unsaved = false;
window.addEventListener("beforeunload", (event) => {
  if (unsaved) event.preventDefault();
});
/** 0-based song bar that is sounding; negative during the count-in. */
let barNow = -1;
/** Sounding position in song beats (count-in excluded). */
let beatNow = -1;

const presetSelect = $<HTMLSelectElement>("preset");
for (const [value, label] of Object.entries(PRESETS)) presetSelect.add(new Option(label, value));
const preset = () => presetSelect.value as Preset;
/** Seed of the random shape; "New random shape" draws another. */
let shape = 1;

// Voicing rules changed in the page are kept in this browser.
const RULES_KEY = "jazz-band-rules";
const weights: RuleWeights = { ...DEFAULT_WEIGHTS };
try {
  const stored = JSON.parse(localStorage.getItem(RULES_KEY) ?? "{}") as Partial<RuleWeights>;
  for (const { id } of RULES) {
    const value = stored[id];
    if (typeof value === "number" && value >= 0 && value <= 2) weights[id] = value;
  }
} catch {
  // Unreadable settings: the built-in rules apply.
}
const compare = $<HTMLInputElement>("compareRules");
const activeRules = () => (compare.checked ? DEFAULT_WEIGHTS : weights);
/** The rules that differ from the built-in strength. */
const changedRules = () => Object.fromEntries(RULES.filter((r) => activeRules()[r.id] !== 1).map((r) => [r.id, activeRules()[r.id]]));

// The pianist's figures and articulation, changed in the Rhythm view.
const RHYTHM_KEY = "jazz-band-rhythm";
let storedRhythm: unknown;
try {
  storedRhythm = JSON.parse(localStorage.getItem(RHYTHM_KEY) ?? "null");
} catch {
  // Unreadable settings: the built-in figures apply.
}
const rhythm = readRhythm(storedRhythm);
const BASS_PATTERNS_KEY = "jazz-band-bass-patterns";
let storedBassPatterns: string | null = null;
try {
  storedBassPatterns = localStorage.getItem(BASS_PATTERNS_KEY);
} catch {
  // Remembering is optional.
}
const bassPatterns = readBassPatterns(storedBassPatterns);

function current() {
  const arrangement = { ...defaultArrangement(scheme), choruses, curves, hits, melody, edits, alternatives: useAlt };
  const bassResolved = resolveBassSound(bassChoice(), choruses[0]?.bass ?? "swing", styleHint());
  return perform(scheme, arrangement, Number(seedInput.value) || 0, {
    comp: comp(),
    rules: activeRules(),
    rhythm,
    bassPatterns,
    slap: bassResolved === "slap",
  });
}

/** Whether the alternative chords of the piece are played and shown instead of the main ones. */
let useAlt = false;
let perf = current();

/** Regenerates after a change; while playing, only notes that have not sounded yet are replaced. */
function refresh() {
  perf = current();
  player?.update(perf.events, timing());
  player?.setLoop(loopSpan());
  levels.sync();
  lanes.sync();
  showLens();
  drawScore();
  showNow(Math.max(0, beatNow));
}

// --- voicing rules and chord lens -------------------------------------------

const lens = createLens($<HTMLDivElement>("lens"), {
  voicings: () => perf.voicings,
  place: (beat) => {
    const bar = perf.timeline.barAt(beat);
    const where = bar.isEnding ? "ending" : `chorus ${bar.chorus + 1}, bar ${bar.formBar}`;
    return `${where}, beat ${Math.floor(beat - bar.start) + 1}${beat % 1 ? " and" : ""}`;
  },
  listen: (notes) => {
    void ensureLoaded().then((p) => {
      void p.context.resume();
      p.audition(notes);
    });
  },
  isGuitar: () => comp() === "guitar" || comp() === "funk-guitar" || comp() === "guitar-four" || comp() === "acoustic-guitar",
});
/** The lens is only drawn while its view is shown. */
const lensVisible = () => tabs.active() === "voicings";
function showLens() {
  if (!lensVisible()) return;
  if (player?.playing && beatNow >= 0 && $<HTMLInputElement>("followLens").checked) lens.follow(beatNow);
  else lens.show();
}

function rulesChanged() {
  const changed = RULES.filter((r) => weights[r.id] !== 1).length;
  $<HTMLSpanElement>("rulesChanged").textContent = changed ? `${changed} changed` : "built-in";
  try {
    localStorage.setItem(RULES_KEY, JSON.stringify(weights));
  } catch {
    // Saving is optional.
  }
  scheduleRefresh();
}
const rulePanel = createRulePanel($<HTMLDivElement>("rulePanel"), weights, rulesChanged);
$("resetRules").addEventListener("click", () => rulePanel.reset());
compare.addEventListener("change", refresh);

// --- chorus strip and style curves ------------------------------------------

const strip = $<HTMLDivElement>("choruses");
const scopeSelect = $<HTMLSelectElement>("scope");
const styleRange = (): [number, number] => {
  const total = choruses.length * scheme.form.length;
  if (scopeSelect.value === "chorus") return [selected * scheme.form.length, (selected + 1) * scheme.form.length];
  if (scopeSelect.value === "ahead") return [Math.min(total - 1, Math.max(0, barNow)), total];
  return [0, total];
};
const lanes = createLanes($<HTMLDivElement>("lanes"), {
  curves: () => curves,
  choruses: () => choruses.length,
  range: styleRange,
  isLinked: (group) => levels.isLinked(group),
  onEdit: () => {
    levels.sync();
    scheduleRefresh();
  },
});

// Drawing fires many events; the band is re-planned once per frame at most.
let pending = false;
function scheduleRefresh() {
  if (pending) return;
  pending = true;
  setTimeout(() => {
    pending = false;
    refresh();
  }, 50);
}

function renderChoruses() {
  const loopChorus = $<HTMLSelectElement>("loopChorus");
  const keep = Math.min(Number(loopChorus.value) || 0, choruses.length - 1);
  loopChorus.replaceChildren(...choruses.map((_, i) => new Option(String(i + 1), String(i), false, i === keep)));
  strip.replaceChildren(
    ...choruses.map((c, i) => {
      const button = document.createElement("button");
      button.textContent = `${i + 1} · ${FEEL_NAMES[c.drums]}`;
      button.className = i === selected ? "selected" : "";
      button.addEventListener("click", () => {
        selected = i;
        renderChoruses();
      });
      return button;
    }),
  );
  levels.sync();
  lanes.sync();
  lanes.draw();
  form.render();
}

/** Copies or removes a chorus, with its curves, hits, melody and corrections. */
function changeChorus(index: number, action: "copy" | "remove") {
  spliceChorus(curves, index, scheme.form.length, action);
  if (action === "copy") {
    choruses.splice(index + 1, 0, structuredClone(choruses[index]));
    soloistOf.splice(index + 1, 0, soloistOf[index]);
    const wasTheme = melody.choruses.includes(index + 1);
    melody.choruses = melody.choruses.flatMap((c) => (c > index + 1 ? [c + 1] : c === index + 1 && wasTheme ? [c, c + 1] : [c]));
  } else {
    choruses.splice(index, 1);
    soloistOf.splice(index, 1);
    melody.choruses = melody.choruses.flatMap((c) => (c === index + 1 ? [] : c > index + 1 ? [c - 1] : [c]));
  }
  hits = spliceHits(hits, index, action);
  spliceWritten(index, action);
  selected = Math.min(action === "copy" ? index + 1 : index, choruses.length - 1);
}

/** Reorders choruses, soloists, theme markers, hits, and curve slices by `order`. */
function reorderChoruses(order: number[]) {
  const barsPer = scheme.form.length;
  choruses = order.map((i) => choruses[i]);
  soloistOf = order.map((i) => soloistOf[i]);
  const oldThemes = new Set(melody.choruses);
  setMelodyChoruses(order.flatMap((oldIdx, newIdx) => (oldThemes.has(oldIdx + 1) ? [newIdx + 1] : [])));
  const inv = new Map(order.map((oldIdx, newIdx) => [oldIdx + 1, newIdx + 1]));
  for (const h of hits) if (h.choruses) h.choruses = h.choruses.map((c) => inv.get(c) ?? c);
  for (const { key } of PARAMETERS) {
    const src = curves[key];
    curves[key] = order.flatMap((oldIdx) => src.slice(oldIdx * barsPer, (oldIdx + 1) * barsPer));
  }
  selected = 0;
}

function formChanged() {
  refresh();
  renderChoruses();
  lanes.draw();
  renderHitScope();
  renderGrid();
}

const setMelodyChoruses = (list: number[]) => {
  melody.choruses = list;
  unsaved ||= Object.keys(melody.bars).length > 0;
};

const form = createForm($<HTMLDivElement>("form"), {
  choruses: () => choruses,
  isTheme: (c) => melody.choruses.includes(c),
  soloist: (i) => soloistOf[i],
  bars: () => scheme.form.length,
  ending: () => prettyChord(scheme.ending),
  hasMelody: () => Object.keys(melody.bars).length > 0,
  locked: () => !!player?.playing,
  setTheme(c, theme) {
    const others = melody.choruses.filter((x) => x !== c);
    setMelodyChoruses(theme ? [...others, c].sort((a, b) => a - b) : others);
    if (!theme && soloistOf[c - 1] === undefined) soloistOf[c - 1] = 0;
    refreshBand();
    form.render();
  },
  setSoloist(index, soloist) {
    soloistOf[index] = soloist;
    form.render();
  },
  setFeel(index, part, feel) {
    if (part === "both" || part === "bass") choruses[index].bass = feel;
    if (part === "both" || part === "drums") choruses[index].drums = feel;
    refresh();
    renderChoruses();
    if (index === 0) void prepareSound();
  },
  repeat(index) {
    changeChorus(index, "copy");
    formChanged();
  },
  remove(index) {
    changeChorus(index, "remove");
    formChanged();
  },
  standard(soloists, perSolo, noHead = false) {
    const headCount = noHead ? 0 : 2;
    const total = Math.min(MAX_CHORUSES, Math.max(noHead ? 1 : 2, soloists * perSolo + headCount));
    while (choruses.length < total) changeChorus(choruses.length - 1, "copy");
    while (choruses.length > total) changeChorus(choruses.length - 1, "remove");
    setMelodyChoruses(noHead ? [] : [1, total]);
    soloistOf = choruses.map((_, i) =>
      !noHead && (i === 0 || i === total - 1) ? undefined : Math.floor((i - (noHead ? 0 : 1)) / Math.max(1, perSolo)),
    );
    // Keep a gentle half-time opener when building Head–Solos–Head if the first chorus was half-time, else swing solos.
    for (let i = 0; i < choruses.length; i++) {
      if (!noHead && i === 0) continue;
      choruses[i] = { bass: "swing", drums: "swing" };
    }
    selected = 0;
    curves = presetCurves(preset(), choruses.length, scheme.form.length, shape, formShapeInfo());
    formChanged();
  },
  addSection({ theme, soloist, count, feel }) {
    const add = Math.min(count, MAX_CHORUSES - choruses.length);
    if (add <= 0) return;
    const start = choruses.length;
    for (let k = 0; k < add; k++) {
      const idx = choruses.length - 1;
      changeChorus(idx, "copy");
      const at = start + k;
      choruses[at] = { bass: feel, drums: feel };
      soloistOf[at] = theme ? undefined : soloist;
    }
    const baseThemes = melody.choruses.filter((c) => c <= start);
    const addedThemes = theme ? Array.from({ length: add }, (_, k) => start + k + 1) : [];
    setMelodyChoruses([...baseThemes, ...addedThemes]);
    curves = presetCurves(preset(), choruses.length, scheme.form.length, shape, formShapeInfo());
    formChanged();
  },
  resizeSection(start, count, delta) {
    if (delta === 1) {
      if (choruses.length >= MAX_CHORUSES) return;
      changeChorus(start + count - 1, "copy");
    } else {
      if (choruses.length <= 1) return;
      changeChorus(start + count - 1, "remove");
    }
    formChanged();
  },
  moveSection(start, count, dir) {
    const sameSec = (a: number, b: number) => {
      const ta = melody.choruses.includes(a + 1);
      const tb = melody.choruses.includes(b + 1);
      return ta === tb && (ta || (soloistOf[a] ?? 0) === (soloistOf[b] ?? 0));
    };
    const order = Array.from({ length: choruses.length }, (_, i) => i);
    if (dir === -1 && start > 0) {
      let prevStart = start - 1;
      while (prevStart > 0 && sameSec(prevStart - 1, start - 1)) prevStart--;
      const moving = order.splice(start, count);
      order.splice(prevStart, 0, ...moving);
    } else if (dir === 1 && start + count < choruses.length) {
      let nextEnd = start + count + 1;
      while (nextEnd < choruses.length && sameSec(nextEnd, start + count)) nextEnd++;
      const moving = order.splice(start, count);
      order.splice(nextEnd - count, 0, ...moving);
    } else {
      return;
    }
    reorderChoruses(order);
    formChanged();
  },
  removeSection(start, count) {
    if (choruses.length <= count) return;
    for (let k = 0; k < count; k++) changeChorus(start, "remove");
    formChanged();
  },
  setSectionRole(start, count, theme, soloist) {
    const inRange = (c: number) => c >= start + 1 && c <= start + count;
    const kept = melody.choruses.filter((c) => !inRange(c));
    const added = theme ? Array.from({ length: count }, (_, k) => start + k + 1) : [];
    setMelodyChoruses([...kept, ...added].sort((a, b) => a - b));
    for (let i = start; i < start + count; i++) soloistOf[i] = theme ? undefined : soloist;
    form.render();
    refresh();
  },
  setSectionFeel(start, count, part, feel) {
    for (let i = start; i < start + count; i++) {
      if (part === "both" || part === "bass") choruses[i].bass = feel;
      if (part === "both" || part === "drums") choruses[i].drums = feel;
    }
    refresh();
    renderChoruses();
    if (start === 0) void prepareSound();
  },
});

function applyPreset() {
  curves = presetCurves(preset(), choruses.length, scheme.form.length, shape, formShapeInfo());
  refresh();
  lanes.draw();
}
presetSelect.addEventListener("change", applyPreset);
$("newShape").addEventListener("click", () => {
  shape = Math.floor(Math.random() * 1e6);
  presetSelect.value = "random";
  applyPreset();
});

// --- global trend deck ------------------------------------------------------

const levels = createLevels($<HTMLDivElement>("levels"), {
  curves: () => curves,
  range: styleRange,
  onEdit: () => {
    lanes.sync();
    lanes.draw();
    scheduleRefresh();
  },
});
scopeSelect.addEventListener("change", () => {
  levels.sync();
  lanes.sync();
  lanes.draw();
});

// --- mixer ------------------------------------------------------------------

const MIX_KEY = "jazz-band-mixer";
let stored: unknown;
try {
  stored = JSON.parse(localStorage.getItem(MIX_KEY) ?? "null");
} catch {
  // Unreadable settings: the built-in mix applies.
}
const mix = readMix(stored);
function saveMix() {
  try {
    localStorage.setItem(MIX_KEY, JSON.stringify(mix));
  } catch {
    // Saving is optional.
  }
}
const mixer = createMixer(
  $<HTMLDivElement>("mixer"),
  mix,
  () => {
    player?.setMix(mix);
    saveMix();
  },
  {
    onFaderReset: (id) => player?.resetAutoTracking(id),
    onResetAll: () => player?.resetAutoTracking(),
    onAutoEq: () => {
      if (player) return player.autoBalanceEq(mix);
      const feel = choruses[0]?.drums ?? "swing";
      for (const ch of Object.keys(mix.channels) as (keyof typeof mix.channels)[]) {
        mix.channels[ch].eq = computeAutoEq(ch, undefined, feel);
      }
      return 0;
    },
  },
);
const toggleAutoGain = $<HTMLButtonElement>("toggleAutoGain");
toggleAutoGain.setAttribute("aria-pressed", String(mix.autoGain));
toggleAutoGain.addEventListener("click", () => {
  const next = toggleAutoGain.getAttribute("aria-pressed") !== "true";
  toggleAutoGain.setAttribute("aria-pressed", String(next));
  mixer.setAutoGain(next);
});
$("resetMix").addEventListener("click", () => {
  mixer.reset();
  toggleAutoGain.setAttribute("aria-pressed", String(mix.autoGain));
});
const toggleKitParts = $<HTMLButtonElement>("toggleKitParts");
toggleKitParts.addEventListener("click", () => {
  const next = toggleKitParts.getAttribute("aria-pressed") !== "true";
  toggleKitParts.setAttribute("aria-pressed", String(next));
  mixer.setShowParts(next);
});

const GUITAR_RIG_KEY = "jazz-band-guitar-rig";
let storedRig: unknown;
try {
  storedRig = JSON.parse(localStorage.getItem(GUITAR_RIG_KEY) ?? "null");
} catch {
  // Invalid saved settings fall back to defaults.
}
const guitarRig = normalizeGuitarRig(storedRig);
createGuitarAmpPanel(
  $<HTMLDivElement>("guitarAmp"),
  guitarRig,
  () => {
    player?.setGuitarRig(guitarRig);
    try {
      localStorage.setItem(GUITAR_RIG_KEY, JSON.stringify(guitarRig));
    } catch {
      // Saving is optional.
    }
  },
  () => {
    const s = compSound(comp(), choruses[0].bass === "bossa" || choruses[0].bass === "samba");
    if (player && (s === "guitar" || s === "funk-guitar")) {
      void prepareSound();
    }
  },
);

const BASS_RIG_KEY = "jazz-band-bass-rig";
let storedBassRig: unknown;
try {
  storedBassRig = JSON.parse(localStorage.getItem(BASS_RIG_KEY) ?? "null");
} catch {
  // Invalid saved settings fall back to defaults.
}
const bassRig = normalizeBassRig(storedBassRig);
createBassAmpPanel($<HTMLDivElement>("bassAmp"), bassRig, () => {
  player?.setBassRig(bassRig);
  try {
    localStorage.setItem(BASS_RIG_KEY, JSON.stringify(bassRig));
  } catch {
    // Saving is optional.
  }
});

const MASTERING_KEY = "jazz-band-mastering";
let storedMastering: unknown;
try {
  storedMastering = JSON.parse(localStorage.getItem(MASTERING_KEY) ?? "null");
} catch {
  // Invalid saved settings fall back to defaults.
}
const mastering = normalizeMastering(storedMastering);
createMasteringPanel($<HTMLDivElement>("masteringPanel"), mastering, () => {
  player?.setMastering(mastering);
  try {
    localStorage.setItem(MASTERING_KEY, JSON.stringify(mastering));
  } catch {
    // Saving is optional.
  }
});

/** Level meters and auto-balanced faders move smoothly while the mixer is shown. */
function drawMeters() {
  if (tabs.active() !== "mixer") return;
  if (player) mixer.showLevels((id) => player!.level(id), (id) => player!.autoState(id), (id) => player!.channelSpectrum(id));
  else mixer.syncFaders();
  requestAnimationFrame(drawMeters);
}

// --- score: melody, chords and bass as notes --------------------------------

/** The melody and corrections follow a chorus that is copied or removed. */
function spliceWritten(index: number, action: "copy" | "remove") {
  const at = index + 1;
  const moved = (c: number) => (action === "copy" ? (c < at ? [c] : c === at ? [c, c + 1] : [c + 1]) : c === at ? [] : [c > at ? c - 1 : c]);
  melody.choruses = melody.choruses.flatMap(moved);
  for (const part of ["piano", "bass"] as const) {
    edits[part] = Object.fromEntries(
      Object.entries(edits[part]).flatMap(([name, entries]) => {
        if (name === "end") return [[name, entries]];
        const [c, bar] = name.split(":").map(Number);
        return moved(c).map((next) => [barKey(next, bar), structuredClone(entries)]);
      }),
    );
  }
}

const scoreStatus = $<HTMLParagraphElement>("scoreStatus");
/** The bar of the whole song for a bar of a chorus; form.length + 1 is the closing bar. */
const songBar = (chorus: number, formBar: number) =>
  formBar > scheme.form.length ? choruses.length * scheme.form.length : (chorus - 1) * scheme.form.length + formBar - 1;
const editName = (chorus: number, formBar: number) => barKey(chorus, formBar > scheme.form.length ? 0 : formBar);

function sheetEntries(part: Part, chorus: number, formBar: number): BarEntry[] {
  if (part === "melody") return formBar > scheme.form.length ? [] : (melody.bars[formBar] ?? []);
  if (formBar === 0) return [];
  const written = edits[part][editName(chorus, formBar)];
  if (written) return written;
  const bar = perf.timeline.bars[songBar(chorus, formBar)];
  return toEntries(perf.events.filter((e) => e.instrument === part), perf.songStart + bar.start, bar.beats * TICKS);
}

function writeEntries(part: Part, chorus: number, formBar: number, entries: BarEntry[]) {
  if (part === "melody") {
    if (formBar > scheme.form.length) return;
    if (melody.choruses.length === 0) melody.choruses = [1, choruses.length];
    if (entries.length > 0) melody.bars[formBar] = entries;
    else delete melody.bars[formBar];
  } else if (formBar > 0) edits[part][editName(chorus, formBar)] = entries;
  else return;
  unsaved = true;
  scoreStatus.textContent = "Not saved yet.";
  refreshBand();
  void prepareSoloist();
}

// Transposing: the sounding key of the piece, and what is written for B♭ or E♭ players.
const READING_KEY = "jazz-band-reading";
const readingSelect = $<HTMLSelectElement>("reading");
for (const r of READINGS) readingSelect.add(new Option(r.label, r.id));
try {
  const kept = localStorage.getItem(READING_KEY);
  if (READINGS.some((r) => r.id === kept)) readingSelect.value = kept!;
} catch {
  // Concert pitch.
}
const reading = () => READINGS.find((r) => r.id === readingSelect.value)?.shift ?? 0;
/** A chord as the person at the instrument reads it. */
const readChord = (symbol: string) => prettyChord(transposeSymbol(symbol, reading()));
/** Half steps the piece on the stand has been moved since it was opened. */
let transposed = 0;

const hasAlts = () => !!scheme.alts?.some(Boolean);
/** The chords of each bar as they are played now. */
const formNow = () => scheme.form.map((bar, i) => (useAlt && scheme.alts?.[i]) || bar);

/** The metre of a bar of the form; 0 is the pickup, one past the form the closing bar. */
const formMeter = (formBar: number) => meterOf(scheme.meters?.[Math.min(scheme.form.length, Math.max(1, formBar)) - 1]);

const sheet = createSheet($<HTMLDivElement>("score"), $<HTMLDivElement>("noteTools"), {
  signature: () => keySignature(piece?.key, transposed + reading()),
  heading: () => ({ title: scheme.title, composer: piece?.composer, style: piece?.style }),
  form: formNow,
  ending: () => scheme.ending,
  choruses: () => choruses.length,
  hasPickup: () => $<HTMLInputElement>("pickupBar").checked,
  entries: (part, chorus, formBar) => sheetEntries(part, chorus, formBar),
  isEdited: (part, chorus, formBar) => part !== "melody" && !!edits[part][editName(chorus, formBar)],
  write: (part, chorus, formBar, entries) => writeEntries(part, chorus, formBar, entries),
  restore: (part, chorus, formBar) => {
    delete edits[part][editName(chorus, formBar)];
    refreshBand();
  },
  snapshot: () => JSON.stringify({ melody, edits }),
  load: (snapshot) => {
    ({ melody, edits } = JSON.parse(snapshot) as { melody: Melody; edits: Edits });
    refreshBand();
  },
  hear: (part, midis) => hear(part, midis),
  look: () => scoreLook.value as "hand" | "print",
  zoom: () => Number(zoomInput.value),
  meter: formMeter,
  reading,
});

function hear(part: Part, midis: number[]) {
  void ensureLoaded().then((p) => {
    if (p.playing) return;
    void p.context.resume();
    p.preview(part, midis);
  });
}

const SCORE_KEY = "jazz-band-score";
const scoreLook = $<HTMLSelectElement>("scoreLook");
const zoomInput = $<HTMLInputElement>("zoom");
try {
  const kept = JSON.parse(localStorage.getItem(SCORE_KEY) ?? "{}") as { look?: string; zoom?: number };
  if (kept.look === "print" || kept.look === "hand") scoreLook.value = kept.look;
  if (typeof kept.zoom === "number") zoomInput.value = String(kept.zoom);
} catch {
  // The built-in look applies.
}
for (const el of [scoreLook, zoomInput]) {
  el.addEventListener("change", () => {
    try {
      localStorage.setItem(SCORE_KEY, JSON.stringify({ look: scoreLook.value, zoom: Number(zoomInput.value) }));
    } catch {
      // Remembering is optional.
    }
    void sheet.render();
  });
}

const roll = createRoll($<HTMLDivElement>("roll"), {
  form: formNow,
  chordsOf: (formBar) => sheet.chordsOf(formBar),
  bars: () => sheet.bars(),
  entries: (part, formBar) => sheetEntries(part, sheet.chorus(), formBar),
  write: (part, bars) => {
    sheet.remember();
    for (const [formBar, entries] of bars) writeEntries(part, sheet.chorus(), formBar, entries);
  },
  hear,
  meter: formMeter,
});
let rollMode = false;
/** Redraws whichever of the two score views is shown. */
function drawScore() {
  if (tabs.active() !== "score") return;
  if (rollMode) roll.render();
  else void sheet.render();
}
for (const [id, isRoll] of [["modeSheet", false], ["modeRoll", true]] as const) {
  $(id).addEventListener("click", () => {
    rollMode = isRoll;
    $("modeSheet").setAttribute("aria-pressed", String(!isRoll));
    $("modeRoll").setAttribute("aria-pressed", String(isRoll));
    $("sheetMode").hidden = isRoll;
    $("rollMode").hidden = !isRoll;
    drawScore();
  });
}
const partButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-roll]")];
for (const button of partButtons) {
  button.addEventListener("click", () => {
    for (const b of partButtons) b.setAttribute("aria-pressed", String(b === button));
    roll.setPart(button.dataset.roll as Part);
  });
}
$<HTMLSelectElement>("rollGrid").addEventListener("change", (event) => roll.setGrid(Number((event.target as HTMLSelectElement).value)));
$("rollUndo").addEventListener("click", () => {
  sheet.undo();
  roll.render();
});

/** Like `refresh`, without redrawing the score, which redraws itself after editing. */
function refreshBand() {
  perf = current();
  player?.update(perf.events, timing());
  player?.setLoop(loopSpan());
}

function renderScoreChoruses() {
  const make = (id: string, pressed: (c: number) => boolean, act: (c: number) => void) =>
    $<HTMLDivElement>(id).replaceChildren(
      ...choruses.map((_, i) => {
        const button = document.createElement("button");
        button.textContent = String(i + 1);
        button.setAttribute("aria-pressed", String(pressed(i + 1)));
        button.setAttribute("aria-label", `Show chorus ${i + 1}`);
        button.addEventListener("click", () => {
          act(i + 1);
          renderScoreChoruses();
          if (rollMode) roll.render();
        });
        return button;
      }),
    );
  make("scoreChorus", (c) => c === Math.min(sheet.chorus(), choruses.length), (c) => sheet.showChorus(c));
}

for (const box of document.querySelectorAll<HTMLInputElement>("[data-part]")) {
  box.addEventListener("change", () => sheet.showPart(box.dataset.part as "melody" | "piano" | "bass", box.checked));
}
$("pickupBar").addEventListener("change", () => drawScore());

const soloistSelect = $<HTMLSelectElement>("soloist");
for (const [value, label] of Object.entries(SOLOISTS)) soloistSelect.add(new Option(label, value));

/** The melody instrument is only loaded once there is a melody. */
async function prepareSoloist() {
  if (!player || Object.keys(melody.bars).length === 0) return;
  try {
    await player.useSoloist(soloistSelect.value as Soloist);
  } catch (err) {
    status.textContent = `Loading failed: ${String(err)}`;
  }
}
soloistSelect.addEventListener("change", () => void prepareSoloist());

$("saveScore").addEventListener("click", () => $("savePiece").click());
$("clearMelody").addEventListener("click", () => {
  if (Object.keys(melody.bars).length === 0 || !confirm("Delete the whole melody of this piece?")) return;
  melody.bars = {};
  unsaved = true;
  refresh();
});

const scoreFile = $<HTMLInputElement>("scoreFile");
for (const id of ["loadScore", "importPiece"]) $(id).addEventListener("click", () => scoreFile.click());
scoreFile.addEventListener("change", async () => {
  const file = scoreFile.files?.[0];
  scoreFile.value = "";
  if (!file) return;
  try {
    const score = await readScoreFile(new Uint8Array(await file.arrayBuffer()));
    if (unsaved && !confirm("The written notes are not saved. Load the file anyway?")) return;
    // Without chord symbols the melody goes over the chords that are on the stand.
    const chart = chartBars(score.chart ?? scheme.form, score.meters);
    const total = score.chart ? 3 : choruses.length;
    const next = checkPiece({
      title: score.title,
      chart: chart.join(" | "),
      ending: score.chart ? score.chart[0][0] : scheme.ending,
      hits: score.chart ? [] : hits,
      feels: score.chart ? ["swing", "swing", "swing"] : choruses.map((c) => c.drums),
      melody: { bars: score.bars, choruses: [...new Set([1, total])] },
    });
    openOwn(next);
    unsaved = true;
    tabs.show("score");
    const notes = [...score.warnings];
    if (!score.chart) notes.push("The file has no chord symbols; the chords of the previous piece were kept.");
    if (score.length > chart.length) notes.push(`Only the first ${chart.length} bars of the melody fit.`);
    scoreStatus.textContent = [`Loaded “${next.title}”, not saved yet.`, ...notes].join(" ");
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    scoreStatus.textContent = messages.textContent = `Loading failed: ${text}`;
  }
});

// --- repertoire -------------------------------------------------------------

const repertoire = createRepertoire({
  pieces: savedPieces,
  setlists: savedSetlists,
  store: (pieces, setlists) => {
    try {
      localStorage.setItem(PIECES_KEY, JSON.stringify(pieces));
      localStorage.setItem(SETLISTS_KEY, JSON.stringify(setlists));
    } catch {
      return false;
    }
    listPieces(piece ? `my:${piece.title}` : scheme.id);
    return true;
  },
  current: () => (piece && savedPieces().some((p) => p.title === piece!.title) ? piece : undefined),
  open: (next) => {
    if (unsaved && !confirm("The written notes are not saved. Leave this piece anyway?")) return;
    openOwn(structuredClone(next));
  },
  onSetlist: () => ($<HTMLSpanElement>("setlistSteps").hidden = !$<HTMLSelectElement>("setlist").value),
  favorites: () => favorites,
  toggleFavorite: (id) => toggleFavorite(id),
  onPracticeRestore: () => {
    favorites.clear();
    for (const id of readJsonStorage<string[]>(FAVORITES_KEY, [])) favorites.add(id);
    practiceHub?.reload();
  },
});
$("previousPiece").addEventListener("click", () => repertoire.step(-1));
$("nextPiece").addEventListener("click", () => repertoire.step(1));

// Lead-sheet grid: one cell per bar of the form, with its chords and hits.
const grid = $<HTMLDivElement>("grid");
function renderGrid() {
  queueMicrotask(showLoop);
  queueMicrotask(showTakes);
  $("songTitle").textContent = piece?.title ?? scheme.title;
  const key = piece?.key && transposeSymbol(piece.key, transposed + reading());
  $("songInfo").textContent = [piece?.composer, piece?.style, key].filter(Boolean).join(" · ");
  $("keyName").textContent = transposed ? `${transposed > 0 ? "+" : ""}${transposed}` : "original";
  $("altBox").hidden = !hasAlts();
  grid.replaceChildren(
    ...scheme.form.map((symbols, i) => {
      const bar = i + 1;
      const cell = document.createElement("div");
      // A thicker line opens each part of eight bars.
      cell.className = i >= 8 && scheme.form.length % 8 === 0 && i % 8 < 4 ? "cell part" : "cell";
      cell.dataset.bar = String(bar);
      const number = document.createElement("span");
      number.className = "n";
      number.textContent = String(bar);
      const meter = formMeter(bar);
      const chords = renderBarChords((useAlt && scheme.alts?.[i]) || symbols, meter, readChord);
      if (meter.sig !== (bar === 1 ? "4/4" : formMeter(bar - 1).sig)) number.textContent = `${bar} · ${meter.sig}`;
      const alt = scheme.alts?.[i];
      if (alt) {
        const other = renderBarChords(useAlt ? symbols : alt, meter, readChord, "chords alt");
        cell.append(number, chords, other, barRhythm(bar, hits.filter((h) => h.bar === bar), hitChorus, (beat) => stepHit(bar, beat), meter.beats));
        return cell;
      }
      cell.append(number, chords, barRhythm(bar, hits.filter((h) => h.bar === bar), hitChorus, (beat) => stepHit(bar, beat), meter.beats));
      return cell;
    }),
  );
}

// --- loop: a stretch of bars in one chorus repeats until the band is stopped ---

const loopOn = $<HTMLInputElement>("loopOn");
/** First and last form bar of the loop. */
let loopBars: [number, number] | null = null;
/** True after the first click on a bar: the next click sets the end. */
let loopPicking = false;

/** The loop in beats of the performance, or undefined when it is off. */
function loopSpan(): Loop | undefined {
  if (!loopOn.checked || !loopBars) return undefined;
  const chorus = Math.min(Number($<HTMLSelectElement>("loopChorus").value) || 0, choruses.length - 1);
  const first = perf.timeline.bars[chorus * scheme.form.length + loopBars[0] - 1];
  const last = perf.timeline.bars[chorus * scheme.form.length + loopBars[1] - 1];
  return { from: perf.songStart + first.start, to: perf.songStart + last.start + last.beats, lead: perf.songStart };
}

let practicePanel: ReturnType<typeof createPracticePanel> | undefined;
function showLoop() {
  $("loopWhere").hidden = !loopOn.checked || choruses.length < 2;
  $("loopRotateWrap").hidden = !loopOn.checked;
  const [a, b] = loopBars ?? [0, -1];
  grid.querySelectorAll<HTMLElement>(".cell").forEach((cell) => {
    const bar = Number(cell.dataset.bar);
    cell.classList.toggle("loop", loopOn.checked && bar >= a && bar <= b);
  });
  $("loopInfo").textContent = !loopOn.checked
    ? ""
    : loopPicking
      ? `From bar ${a}: click the last bar of the loop.`
      : `Bars ${a}–${b} repeat. Click a bar for a new start.`;
  player?.setLoop(loopSpan());
}

loopOn.addEventListener("change", () => {
  if (loopOn.checked && !loopBars) loopBars = [1, scheme.form.length];
  loopPicking = false;
  showLoop();
});
$("loopChorus").addEventListener("change", showLoop);
grid.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  if (!loopOn.checked || target.closest("button, svg")) return;
  const bar = Number(target.closest<HTMLElement>(".cell")?.dataset.bar);
  if (!bar) return;
  if (loopPicking && loopBars) loopBars = [Math.min(loopBars[0], bar), Math.max(loopBars[0], bar)];
  else loopBars = [bar, bar];
  loopPicking = !loopPicking;
  showLoop();
});

/** The chorus whose hits the lead sheet shows and edits; 0 means all together. */
let hitChorus = 0;

function renderHitScope() {
  if (hitChorus > choruses.length) hitChorus = 0;
  $<HTMLDivElement>("hitScope").replaceChildren(
    ...["Every chorus", ...choruses.map((_, i) => String(i + 1))].map((label, chorus) => {
      const button = document.createElement("button");
      button.textContent = label;
      button.setAttribute("aria-pressed", String(chorus === hitChorus));
      if (chorus) button.setAttribute("aria-label", `Chorus ${chorus}`);
      button.addEventListener("click", () => {
        hitChorus = chorus;
        renderHitScope();
        renderGrid();
        if (barNow >= 0) markBar(perf.timeline.bars[barNow].formBar);
      });
      return button;
    }),
  );
}

function stepHit(bar: number, beat: number) {
  hits = cycleHit(hits, bar, beat, hitChorus, choruses.length);
  refresh();
  renderGrid();
  if (barNow >= 0) markBar(perf.timeline.bars[barNow].formBar);
}

function markBar(formBar: number) {
  document.querySelectorAll(".cell.now").forEach((c) => c.classList.remove("now"));
  const cell = grid.querySelector(`[data-bar="${formBar}"]`);
  cell?.classList.add("now");
  if (player?.playing && matchMedia("(max-width: 640px)").matches) {
    cell?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

/** Moves the piece on the stand: chords, final chord, melody and corrected bars. */
function transposeBy(step: number) {
  scheme = {
    ...scheme,
    form: scheme.form.map((bar) => bar.map((symbol) => transposeSymbol(symbol, step))),
    alts: scheme.alts?.map((bar) => bar?.map((symbol) => transposeSymbol(symbol, step))),
    ending: transposeSymbol(scheme.ending, step),
  };
  melody = transposeMelody(melody, step);
  edits = transposeEdits(edits, step);
  // Twelve half steps are the original key again, an octave apart.
  transposed = ((transposed + step + 17) % 12) - 5;
  unsaved ||= Object.keys(melody.bars).length + Object.keys(edits.piano).length + Object.keys(edits.bass).length > 0;
  sheet.reset();
  renderGrid();
  refresh();
}
$("keyDown").addEventListener("click", () => transposeBy(-1));
$("keyUp").addEventListener("click", () => transposeBy(1));
const keyNameOut = $("keyName");
keyNameOut.title = "Click to reset to original key";
keyNameOut.style.cursor = "pointer";
keyNameOut.addEventListener("click", () => {
  if (transposed !== 0) {
    haptic(8);
    transposeBy(-transposed);
  }
});
readingSelect.addEventListener("change", () => {
  try {
    localStorage.setItem(READING_KEY, readingSelect.value);
  } catch {
    // Remembering is optional.
  }
  renderGrid();
  shownRhythm = "";
  showNow(Math.max(0, beatNow));
  drawScore();
});

// --- pieces: built-in schemes, own pieces in this browser, pieces from a link ---

const PIECES_KEY = "jazz-band-pieces";
const SETLISTS_KEY = "jazz-band-setlists";
/** The repertoire as last read; a large one is not checked again on every use. */
let cached: { text: string; pieces: Piece[] } | undefined;
function savedPieces(): Piece[] {
  try {
    const text = localStorage.getItem(PIECES_KEY) ?? "[]";
    if (cached?.text !== text) {
      const pieces = (JSON.parse(text) as unknown[]).flatMap((data) => {
        try {
          return [checkPiece(data)];
        } catch {
          return [];
        }
      });
      cached = { text, pieces };
    }
    return cached.pieces;
  } catch {
    return [];
  }
}
function savedSetlists(): Setlists {
  try {
    return checkSetlists(JSON.parse(localStorage.getItem(SETLISTS_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

/** The own piece being played, or undefined for a built-in scheme. */
const messages = $<HTMLSpanElement>("pieceStatus");

function listPieces(selectedValue: string) {
  const own = [...savedPieces()].sort((a, b) => a.title.localeCompare(b.title));
  const group = document.createElement("optgroup");
  group.label = "My pieces";
  // A repertoire of hundreds is chosen in the Library; here only the piece on the stand is listed.
  const listed = own.length > 60 ? own.filter((p) => p.title === piece?.title) : own;
  group.append(...listed.map((p) => new Option(p.title, `my:${p.title}`)));
  schemeSelect.replaceChildren(...[...SCHEMES, randomScheme(0)].map((s) => new Option(s.title, s.id)), ...(listed.length ? [group] : []));
  if (piece && !savedPieces().some((p) => p.title === piece!.title)) {
    schemeSelect.add(new Option(`Not saved: ${piece.title}`, `my:${piece.title}`));
  }
  schemeSelect.value = selectedValue;
  $<HTMLButtonElement>("deletePiece").disabled = !savedPieces().some((p) => p.title === piece?.title);
}

/** Puts a scheme or an own piece on the stand. */
let bassbook: ReturnType<typeof createBassbook> | undefined;

function openPiece(next: Scheme, nextPiece?: Piece) {
  player?.stop();
  scheme = next;
  piece = nextPiece;
  const arrangement = defaultArrangement(scheme, preset(), shape);
  choruses = nextPiece ? nextPiece.feels.map((feel) => ({ bass: feel, drums: feel })) : arrangement.choruses;
  melody = structuredClone(nextPiece?.melody ?? { bars: {}, choruses: [1, choruses.length] });
  soloistOf = choruses.map((_, i) => (melody.choruses.includes(i + 1) ? undefined : 0));
  curves = structuredClone(nextPiece?.curves ?? presetCurves(preset(), choruses.length, scheme.form.length, shape, formShapeInfo()));
  hits = nextPiece ? [...nextPiece.hits] : arrangement.hits;
  selected = 0;
  hitChorus = 0;
  try {
    localStorage.setItem("jazz-band-last", next.id);
  } catch {
    // Remembering is optional.
  }
  transposed = 0;
  useAlt = false;
  loopBars = null;
  loopPicking = false;
  loopOn.checked = false;
  $<HTMLInputElement>("useAlt").checked = false;
  edits = structuredClone(nextPiece?.edits ?? emptyEdits());
  unsaved = false;
  sheet.reset();
  $<HTMLInputElement>("pickupBar").checked = !!melody.bars[0];
  renderHitScope();
  renderGrid();
  practicePanel?.render();
  ended();
  lanes.draw();
  listPieces(nextPiece ? `my:${nextPiece.title}` : next.id);
  const explicitTempo = nextPiece?.tempo ?? next.tempo;
  const targetTempo =
    explicitTempo ??
    estimateTempo({
      feel: choruses[0]?.drums ?? "swing",
      style: nextPiece?.style,
      title: nextPiece?.title ?? next.title,
      form: next.form,
      meters: next.meters,
    });
  tempoInput.value = tempoSlider.value = String(Math.min(320, Math.max(60, targetTempo)));
  tempoInput.title = explicitTempo ? "Piece tempo" : `Estimated from style and chord density (~${targetTempo} bpm)`;
  updateSwingDisplay();

  // Always reset instrument choices, mastering, and piece-locked bass patterns BEFORE generating `perf`,
  // for BOTH built-in schemes and library pieces (so previous funk/slap overrides never leak into swing/bossa tunes).
  compSelect.value = next.defaults?.comp ?? "auto";
  bassSoundSelect.value = next.defaults?.bass ?? "auto";
  drumKitSelect.value = "auto";
  player?.setDrumKit("auto");
  const mainDrumFeel = choruses[0]?.drums ?? "swing";
  const targetPreset =
    mainDrumFeel === "funk"
      ? "funk-pump"
      : mainDrumFeel === "bossa" || mainDrumFeel === "samba" || mainDrumFeel === "afro"
        ? "studio-tape"
        : "jazz-club";
  Object.assign(mastering, { preset: targetPreset, ...MASTERING_PRESETS[targetPreset].values });
  player?.setMastering(mastering);

  const ALL_PATTERN_STYLES = ["funk", "bossa", "samba", "afro", "halftime", "ballad", "blues"] as const;
  for (const st of ALL_PATTERN_STYLES) {
    for (const p of patternsOfStyle(bassPatterns, st)) delete bassPatterns.weights[p.id];
  }
  const targetPatternId = next.defaults?.bassPattern;
  const targetPattern = targetPatternId ? BASS_PATTERNS.find((p) => p.id === targetPatternId) : undefined;
  if (targetPattern) {
    for (const p of patternsOfStyle(bassPatterns, targetPattern.style)) {
      bassPatterns.weights[p.id] = p.id === targetPattern.id ? 1 : 0;
    }
    bassPatterns.evolution = "exact-then-vary";
  }

  perf = current();
  bassbook?.render();
  messages.textContent = "";
  void prepareSound();
}

function openOwn(own: Piece, defaults?: Scheme["defaults"]) {
  const parsedForm = parseChart(own.chart);
  const baseFeel = own.feels?.[0] ?? inferFeelFromStyle(own.style);
  const feels = [baseFeel, own.feels?.[1] ?? baseFeel, own.feels?.[2] ?? baseFeel] as Scheme["feels"];
  const normalizedOwn: Piece = {
    ...own,
    ending: own.ending || parsedForm[0]?.[0] || "C",
    feels: own.feels?.length ? own.feels : [baseFeel],
    hits: own.hits ?? [],
  };
  openPiece(
    {
      id: `my:${own.title}`,
      title: own.title,
      form: parsedForm,
      meters: parseMeters(own.chart),
      alts: parseAlts(own.chart),
      ending: normalizedOwn.ending,
      feels,
      ...(defaults ? { defaults } : {}),
    },
    normalizedOwn,
  );
}

/** A new chord scheme brings its own feels; a new seed redraws the random chords. */
function chooseScheme() {
  if (unsaved && !confirm("The written notes are not saved. Leave this piece anyway?")) {
    schemeSelect.value = piece ? `my:${piece.title}` : scheme.id;
    return;
  }
  const value = schemeSelect.value;
  const own = savedPieces().find((p) => `my:${p.title}` === value);
  if (own) return openOwn(own);
  if (value === "random") return openPiece(randomScheme(Number(seedInput.value) || 0));
  const builtIn = SCHEMES.find((s) => s.id === value);
  if (builtIn) openPiece(builtIn);
}

/** What is on the stand now, as a piece that can be saved or passed on. */
function currentPiece(title: string): Piece {
  const { composer, style, tags } = piece ?? {};
  const key = piece?.key && transposeSymbol(piece.key, transposed);
  return {
    composer,
    style,
    key,
    tags,
    tempo: piece ? timing().tempo : undefined,
    title,
    chart: chartBars(scheme.form, scheme.meters, scheme.alts).join(" | "),
    ending: scheme.ending,
    hits,
    feels: choruses.map((c) => c.drums),
    curves,
    melody,
    edits,
  };
}

const editor = $<HTMLDivElement>("editor");
const titleInput = $<HTMLInputElement>("pieceTitle");
const chartInput = $<HTMLTextAreaElement>("chart");
const endingInput = $<HTMLInputElement>("ending");

function showEditor(title: string, chart: string, ending: string) {
  titleInput.value = title;
  chartInput.value = chart;
  endingInput.value = ending;
  $<HTMLParagraphElement>("editorError").textContent = "";
  editor.hidden = false;
  chartInput.focus();
}

$("editPiece").addEventListener("click", () => {
  const chart = chartBars(scheme.form, scheme.meters, scheme.alts);
  const lines = chart.flatMap((_, i) => (i % 4 === 0 ? [chart.slice(i, i + 4).join(" | ")] : []));
  showEditor(piece?.title ?? `${scheme.title} (copy)`, lines.join("\n"), scheme.ending);
});
$("newPiece").addEventListener("click", () => showEditor("New piece", "Cm7 | F7 | Bbmaj7 | Bbmaj7", "Bbmaj7"));
$("cancelPiece").addEventListener("click", () => (editor.hidden = true));
$("applyPiece").addEventListener("click", () => {
  try {
    const form = parseChart(chartInput.value);
    const meters = parseMeters(chartInput.value);
    const alts = parseAlts(chartInput.value);
    // Hits and curves stay when only chords change; curves need the same length.
    const sameLength = form.length === scheme.form.length;
    const next = checkPiece({
      ...currentPiece(titleInput.value),
      chart: chartBars(form, meters, alts).join(" | "),
      ending: endingInput.value,
      curves: sameLength ? curves : undefined,
    });
    editor.hidden = true;
    openOwn(next);
    tabs.show("play");
    messages.textContent = "Not saved yet.";
  } catch (err) {
    $<HTMLParagraphElement>("editorError").textContent = err instanceof Error ? err.message : String(err);
  }
});

$("savePiece").addEventListener("click", () => {
  const title = piece?.title ?? `${scheme.title} (copy)`;
  const own = checkPiece(currentPiece(title));
  try {
    localStorage.setItem(PIECES_KEY, JSON.stringify([...savedPieces().filter((p) => p.title !== own.title), own]));
  } catch {
    messages.textContent = "This browser does not allow saving.";
    return;
  }
  piece = own;
  unsaved = false;
  $<HTMLParagraphElement>("scoreStatus").textContent = `Saved in this browser as “${own.title}”.`;
  listPieces(`my:${own.title}`);
  messages.textContent = `Saved in this browser as “${own.title}”.`;
});
$("deletePiece").addEventListener("click", () => {
  if (!piece || !confirm(`Delete “${piece.title}” from this browser?`)) return;
  localStorage.setItem(PIECES_KEY, JSON.stringify(savedPieces().filter((p) => p.title !== piece!.title)));
  openPiece(SCHEMES[0]);
});
$("copyLink").addEventListener("click", async () => {
  const link = `${location.origin}${location.pathname}#p=${encodePiece(currentPiece(piece?.title ?? scheme.title))}`;
  try {
    await navigator.clipboard.writeText(link);
    messages.textContent = "Link copied.";
  } catch {
    history.replaceState(null, "", link);
    messages.textContent = "Copy the address from the address bar.";
  }
});

/** Opens the piece a link carries after "#p=". */
function openFromAddress() {
  if (!location.hash.startsWith("#p=")) return;
  try {
    openOwn(decodePiece(location.hash.slice(3)));
    messages.textContent = "Opened from a link; not saved.";
  } catch {
    messages.textContent = "The link does not contain a readable piece.";
  }
  history.replaceState(null, "", location.pathname);
}
window.addEventListener("hashchange", openFromAddress);

let soundReq = 0;
let soundReady: Promise<void> = Promise.resolve();

const retryLoadBtn = $<HTMLButtonElement>("retryLoad");
const themeQuickBtn = $<HTMLButtonElement>("themeQuick");
const beatDots = $<HTMLDivElement>("beatDots");
let lastBeatDot = -1;
let lastBeatDotCount = 0;

function renderBeatDots(beatInBar: number, totalBeats: number) {
  const count = Math.max(2, Math.min(7, Math.round(totalBeats)));
  if (count !== lastBeatDotCount) {
    lastBeatDotCount = count;
    beatDots.replaceChildren(
      ...Array.from({ length: count }, () => {
        const dot = document.createElement("span");
        dot.className = "beat-dot";
        return dot;
      }),
    );
  }
  const active = beatInBar >= 0 ? Math.floor(beatInBar) % count : -1;
  if (active === lastBeatDot) return;
  lastBeatDot = active;
  [...beatDots.children].forEach((node, i) => node.classList.toggle("on", i === active));
}

themeQuickBtn.addEventListener("click", () => {
  const themeSel = $<HTMLSelectElement>("theme");
  const isDark =
    themeSel.value === "dark" ||
    (themeSel.value === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  themeSel.value = isDark ? "light" : "dark";
  themeSel.dispatchEvent(new Event("change"));
});

retryLoadBtn.addEventListener("click", async () => {
  retryLoadBtn.hidden = true;
  try {
    if (!player) await ensureLoaded();
    else await prepareSound();
  } catch {
    retryLoadBtn.hidden = false;
  }
});

/** Loads the sounds that the chosen instruments and feel need, keeping playback uninterrupted until ready. */
function prepareSound(chorusIndex = 0): Promise<void> {
  if (!player) return Promise.resolve();
  const req = ++soundReq;
  const plan = choruses[Math.max(0, Math.min(choruses.length - 1, chorusIndex))] ?? choruses[0];
  const bassFeel = plan?.bass ?? "swing";
  const drumFeel = plan?.drums ?? "swing";
  player.setFeelProfile(drumFeel);
  const compInst = resolveCompInstrument(compChoice(), bassFeel, styleHint());
  const sound = compSound(compInst, bassFeel === "bossa" || bassFeel === "samba");
  const bass = resolveBassSound(bassChoice(), bassFeel, styleHint());
  const wasStatus = status.textContent;
  status.textContent = "Loading sound …";
  retryLoadBtn.hidden = true;
  document.body.classList.add("sound-loading");
  const pending = (async () => {
    try {
      await Promise.all([player!.useSound(sound), player!.useBassSound(bass), player!.prepareDrumKit(), prepareSoloist()]);
      if (req === soundReq) {
        status.textContent = "Ready.";
        retryLoadBtn.hidden = true;
        document.body.classList.remove("sound-loading");
      }
    } catch (err) {
      if (req === soundReq) {
        status.textContent = `Loading failed: ${String(err)}`;
        retryLoadBtn.hidden = false;
        document.body.classList.remove("sound-loading");
      } else {
        status.textContent = wasStatus;
      }
    }
  })();
  soundReady = pending;
  return pending;
}

schemeSelect.addEventListener("change", chooseScheme);
compSelect.addEventListener("change", async () => {
  refresh();
  await prepareSound();
});
bassSoundSelect.addEventListener("change", async () => {
  // The slap bass is played with another technique, so the notes are made again.
  refresh();
  await prepareSound();
});
drumKitSelect.addEventListener("change", async () => {
  player?.setDrumKit(drumKitChoice());
  await prepareSound();
});

let playerReady: Promise<Player> | undefined;
/** Automatically initializes the Web Audio engine and caches initial samples in the background. */
function ensureLoaded(): Promise<Player> {
  if (playerReady) return playerReady;
  playerReady = (async () => {
    const p = new Player();
    if (import.meta.env.DEV) Object.assign(window, { player: p });
    await p.load((text) => (status.textContent = text));
    p.setMix(mix);
    p.setGuitarRig(guitarRig);
    p.setBassRig(bassRig);
    p.setMastering(mastering);
    p.setDrumKit(drumKitChoice());
    player = p;
    setupListener(p);
    await prepareSound();
    return p;
  })().catch((err) => {
    playerReady = undefined;
    status.textContent = `Loading failed: ${String(err)}`;
    retryLoadBtn.hidden = false;
    document.body.classList.remove("sound-loading");
    throw err;
  });
  return playerReady;
}

// Unlock Web Audio seamlessly on the first user gesture anywhere in the app.
for (const evt of ["pointerdown", "keydown"] as const) {
  window.addEventListener(evt, () => void player?.context.resume(), { once: true, capture: true });
}

// --- your playing: the microphone, the latency and the lane --------------------


/** The latency is stored for each output device: headphones and loudspeakers differ by 100 ms and more. */
const LATENCY_KEY = "jazz-band-latency";
let outputDevice = "";
const latencyKey = () => `${LATENCY_KEY}:${outputDevice || "default"}`;
const storedLatency = () => Number(localStorage.getItem(latencyKey()) ?? (outputDevice ? NaN : localStorage.getItem(LATENCY_KEY)));
const lane = $<HTMLCanvasElement>("yourLane");
const micToggle = $<HTMLButtonElement>("micToggle");
const micTest = $<HTMLButtonElement>("micTest");
const micCalibrate = $<HTMLButtonElement>("micCalibrate");
const micAlong = $<HTMLButtonElement>("micAlong");
const micLatency = $<HTMLInputElement>("micLatency");
const micInfo = $("micInfo");
const micInfoText = micInfo.textContent ?? "";
let listener: Listener | undefined;
/** Notes of the running take, in beats from the start of the song (count-in excluded). */
let take: LaneNote[] = [];
/** The same notes in seconds on the audio clock, for the time when the band is silent. */
let recent: LaneNote[] = [];
/** The two bars that the Play view shows, in beats from the start of the song. */
let laneWindow: LaneSpan | undefined;
let levelNow = -60;
let noteNow = "";
let laneFrame = 0;

function drawNow() {
  if (!listener || !player) return;
  const time = player.context.currentTime - listener.latency;
  const sounding = listener.sounding;
  const live = (at: number) => player!.beatAt(at - listener!.latency);
  if (player.playing && laneWindow) {
    const beat = live(player.context.currentTime);
    const ongoing: LaneNote[] = sounding && beat !== undefined && live(sounding.time) !== undefined
      ? [{ from: live(sounding.time)! - perf.songStart, to: beat - perf.songStart, midi: sounding.midi, velocity: 80 }]
      : [];
    drawLane(lane, [...take, ...ongoing], laneWindow, beat === undefined ? undefined : beat - perf.songStart);
  } else {
    const ongoing: LaneNote[] = sounding ? [{ from: sounding.time - listener.latency, to: time, midi: sounding.midi, velocity: 80 }] : [];
    const from = time - 8;
    recent = recent.filter((n) => n.to > from - 1);
    drawLane(lane, [...recent, ...ongoing], { from, to: time, marks: [] }, time);
  }
  $<HTMLMeterElement>("micLevel").value = levelNow;
  $("micNote").textContent = noteNow;
  if (listener?.running) {
    const s = listener.stats;
    $("micStats").textContent = `level ${Math.round(s.levelDb)} dB · boost ${s.gainDb >= 0 ? "+" : "−"}${Math.abs(Math.round(s.gainDb))} dB · gate ${Math.round(s.gateDb)} dB · clarity ${s.clarity.toFixed(2)}${s.clipped ? " · OVERLOADED: lower the microphone input volume in the system settings" : ""}`;
  } else $("micStats").textContent = "";
}

function loopLane() {
  drawNow();
  laneFrame = listener?.running ? requestAnimationFrame(loopLane) : 0;
}

function setupListener(p: Player) {
  const stored = storedLatency();
  const ear = new Listener(p.context);
  listener = ear;
  if (stored > 0) ear.latency = stored / 1000;
  micLatency.value = String(Math.round(ear.latency * 1000));
  [micToggle, micTest, micCalibrate, micAlong].forEach((b) => (b.disabled = false));
  applyBoost();
  // Development only: the notes of the lane are reachable from the browser console for inspection.
  if (import.meta.env.DEV) Object.defineProperty(window, "lane", { configurable: true, get: () => ({ take, recent }) });
  recorder = new Recorder(p.context.sampleRate);
  ear.onBlock = (samples, time, gain) => {
    if (!micRecord.checked || !recorder) return;
    const beat = p.beatAt(time - ear.latency);
    if (beat !== undefined) recorder.push(samples, beat - perf.songStart, gain);
  };
  ear.onLevel = (db) => (levelNow = db);
  ear.onFrame = (f) => (noteNow = f.midi === undefined ? "" : noteName(f.midi, true));
  ear.onNote = (note) => {
    const mapped = (t: number) => p.beatAt(t - ear.latency);
    const [a, b] = [mapped(note.time), mapped(note.end)];
    if (a !== undefined && b !== undefined) take.push({ from: a - perf.songStart, to: b - perf.songStart, midi: note.midi, velocity: note.velocity });
    recent.push({ from: note.time - ear.latency, to: note.end - ear.latency, midi: note.midi, velocity: note.velocity });
  };
}

// --- the analysis of a take: result, marks under the chart, saved takes ---------

const pieceName = () => piece?.title ?? scheme.title;
const showAnalysis = $<HTMLInputElement>("showAnalysis");
/** The analysis of the last take of a piece, for the text in the Play view and the marks under the chart. */
let lastSummary: { piece: string; summary: TakeSummary } | undefined;

function showTakes() {
  const shown = lastSummary?.piece === pieceName() ? lastSummary.summary : undefined;
  $("takeResult").hidden = !shown;
  $("takeSummary").replaceChildren(
    ...(shown ? describeTake(shown, timing().swing) : []).map((line) => Object.assign(document.createElement("li"), { textContent: line })),
  );
  showMarks();
}

/** The marks under the chords of each bar of the chart: timing, notes over the chord. */
function showMarks() {
  grid.querySelectorAll(".stat").forEach((n) => n.remove());
  const shown = lastSummary?.piece === pieceName() && showAnalysis.checked ? lastSummary.summary : undefined;
  if (!shown) return;
  for (const stat of shown.bars) {
    const mark = barMark(stat);
    const cell = grid.querySelector(`.cell[data-bar="${stat.formBar}"]`);
    if (!mark || !cell) continue;
    const box = document.createElement("div");
    box.className = "stat";
    box.append(Object.assign(document.createElement("div"), { textContent: mark.text }));
    const bar = document.createElement("span");
    bar.className = "stat-bar";
    bar.title = `${Math.round(mark.share * 100)} % of the notes were chord tones or tensions`;
    const fill = document.createElement("i");
    fill.style.width = `${Math.round(mark.share * 100)}%`;
    bar.append(fill);
    box.append(bar);
    cell.append(box);
  }
}

/** Analyses the notes played during the take that has just ended and saves the take with its sound. */
function finishTake() {
  const played = take;
  take = [];
  if (played.filter((n) => n.midi !== undefined).length < 4) return;
  const { tempo, swing } = timing();
  const timeline = perf.timeline;
  const summary = analyseTake(played, timeline, tempo, swing);
  lastSummary = { piece: pieceName(), summary };
  showTakes();

  const now = new Date();
  const meta: TakeMeta = {
    id: now.getTime(),
    piece: pieceName(),
    date: `${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)}`,
    seed: Number(seedInput.value) || 0,
    tempo,
    swing,
    songStart: perf.songStart,
    length: timeline.length,
    summary,
    notes: judgeNotes(played, timeline, tempo, swing),
    bars: snapshotBars(timeline),
    analysis: "live",
    latencyMs: Math.round((listener?.latency ?? 0) * 1000),
    hasSound: false,
  };
  // The recording is made as loud as a take with the microphone turned up (never louder than full scale).
  let body: TakeBody | undefined;
  if (recorder && recorder.seconds > 1) {
    recorder.normalize();
    meta.hasSound = true;
    body = { id: meta.id, events: perf.events, audio: recorder.toStored() };
    liveTake = { id: meta.id, recorder };
  }
  void (async () => {
    try {
      await (await takeStore()).save(meta, body);
    } catch {
      $("soloStore").textContent = "The take could not be saved: the browser refused the storage.";
    }
    await refreshSolo(meta.id);
    $("openSolo").textContent = "Review the solo";
    if (body) await analysePrecisely(meta, Recorder.fromStored(body.audio));
  })();
}

// --- the Solo view: saved takes, the large picture, listening back -----------------

const micRecord = $<HTMLInputElement>("micRecord");
let recorder: Recorder | undefined;
/** The recorder that holds the sound of the take that has just ended, until the next one starts. */
let liveTake: { id: number; recorder: Recorder } | undefined;
let store: Promise<TakeStore> | undefined;
const takeStore = () => (store ??= openTakes());
let metas: TakeMeta[] = [];
let shown: TakeMeta | undefined;
/** The sound and the band of the shown take, once loaded. */
let loaded: { id: number; recorder: Recorder; events?: TakeBody["events"] } | undefined;

const review = new Review($<HTMLCanvasElement>("review"), $("reviewTip"));
const hearTake = $<HTMLButtonElement>("hearTake");
const hearBand = $<HTMLButtonElement>("hearBand");
const hearStop = $<HTMLButtonElement>("hearStop");
let hearing: { stop: () => void } | undefined;
/** What is playing, so that a jump of the cursor can start it again at the new place. */
let playingMode: "band" | "solo" | undefined;

const li = (text: string) => Object.assign(document.createElement("li"), { textContent: text });
const reviewOptions = (): ReviewOptions => ({
  perRow: Number($<HTMLSelectElement>("soloPerRow").value),
  height: Number($<HTMLSelectElement>("soloHeight").value),
  colours: $<HTMLInputElement>("soloColours").checked,
});
const beatsOfMs = (ms: number, tempo: number) => (ms * tempo) / 60000;

async function refreshSolo(select?: number) {
  const opened = await takeStore();
  metas = await opened.list();
  $("soloStore").textContent = opened.persistent ? "Kept in this browser." : "This browser does not keep them: they stay until the page is closed.";
  if (select !== undefined) shown = metas.find((m) => m.id === select);
  else if (shown) shown = metas.find((m) => m.id === shown!.id);
  renderSoloList();
}

let spots: Spot[] = [];

function renderSoloList() {
  const scope = $<HTMLSelectElement>("soloScope").value;
  const list = (scope === "piece" ? metas.filter((m) => m.piece === pieceName()) : metas).sort((a, b) => b.id - a.id);
  if (shown && !list.some((m) => m.id === shown!.id)) shown = list[0];
  if (!shown && list.length) shown = list[0];
  $("soloEmpty").hidden = list.length > 0;
  $("soloList").replaceChildren(
    ...list.map((m) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.textContent = `${historyLine(m.date, m.summary)} · ${scope === "all" ? `${m.piece} · ` : ""}${m.hasSound ? "with sound" : "notes only"}`;
      button.setAttribute("aria-current", String(m.id === shown?.id));
      button.addEventListener("click", () => {
        stopHearing();
        shown = m;
        review.select(undefined);
        review.setCursor(undefined);
        renderSoloList();
      });
      item.append(button);
      return item;
    }),
  );
  $("soloTake").hidden = !shown || !list.some((m) => m.id === shown!.id);
  if ($("soloTake").hidden || !shown) return;
  const take = shown;
  $("soloTitle").textContent = `${take.piece} · ${take.date} · ${take.tempo} bpm`;
  $("soloSummary").replaceChildren(...describeTake(take.summary, take.swing).map(li));
  $("soloMore").replaceChildren(...moreFeedback(take.notes, take.bars, take.tempo).map(li));
  $("reviewLegend").textContent = describeProblems(take.notes);
  review.draw({ notes: take.notes, bars: take.bars, options: reviewOptions(), tempo: take.tempo, selection: review.selection, cursor: review.cursor });
  spots = spotsOf(take.notes, take.bars);
  $("soloSpots").replaceChildren(
    ...(spots.length ? spots : []).slice(0, 60).map((spot) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      const strong = Object.assign(document.createElement("b"), { textContent: `Bar ${spot.bar}` });
      const small = Object.assign(document.createElement("small"), { textContent: `${spot.chord} · ${spot.reasons.join(", ")}` });
      button.append(strong, small);
      button.addEventListener("click", () => jumpToSpot(spot));
      item.append(button);
      return item;
    }),
  );
  if (!spots.length) $("soloSpots").replaceChildren(li("Nothing stands out."));
  const sound = take.hasSound;
  hearTake.disabled = hearBand.disabled = !sound;
  ($("soloDropSound") as HTMLButtonElement).disabled = !sound;
  $("hearInfo").textContent = sound ? "" : "The sound of this take was not kept.";
  $("soloAnalysis").textContent = `${take.analysis === "precise" ? "Notes from the closer analysis of the recording." : "Notes from the live tracker."} ${precise.get(take.id) ?? ""}`;
  for (const id of ["soloReanalyse", "soloWav"]) ($(id) as HTMLButtonElement).disabled = !sound;
  const shift = take.shiftMs ?? 0;
  $<HTMLInputElement>("soloShift").value = String(shift);
  $("soloShiftInfo").textContent = shift
    ? `The notes and the recorded sound were moved ${Math.abs(shift)} ms ${shift > 0 ? "earlier" : "later"}: the take sat ${Math.abs(shift)} ms ${shift > 0 ? "behind" : "ahead of"} the band, mostly the delay of the output (headphones, Bluetooth).${take.latencyMs !== undefined ? ` ${take.latencyMs} ms had already been taken off while recording.` : ""}`
    : `No shift. If the picture shows many notes late or early in the same direction, the delay of the output is not taken off yet.${take.latencyMs !== undefined ? ` ${take.latencyMs} ms were taken off while recording.` : ""}`;
}

review.onSelect = (selection) => {
  hearTake.textContent = selection ? "Selection only" : "Solo only";
  hearBand.textContent = selection ? "▶ Play the selection" : "▶ Play with the band";
};

/** Turns notes found in the recording into notes of the song: seconds into beats. */
function toTakeNotes(found: { time: number; end: number; midi?: number; velocity: number; sure?: number; timeSd?: number }[], rec: Recorder): TakeNote[] {
  return found.flatMap((n) => {
    const from = rec.beatOf(Math.round(n.time * rec.rate));
    const to = rec.beatOf(Math.min(rec.length - 1, Math.round(n.end * rec.rate)));
    return from === undefined || to === undefined ? [] : [{ from, to, midi: n.midi, velocity: n.velocity, sure: n.sure, timeSd: n.timeSd }];
  });
}

/** A take with new notes: judged again, summarised again, shift recorded. */
function withNotes(meta: TakeMeta, notes: TakeNote[], shiftMs: number): TakeMeta {
  const timeline = snapshotTimeline(meta.bars);
  const moved = notes.map((n) => ({ ...n, from: n.from - beatsOfMs(shiftMs, meta.tempo), to: n.to - beatsOfMs(shiftMs, meta.tempo) }));
  return { ...meta, notes: judgeNotes(moved, timeline, meta.tempo, meta.swing), summary: analyseTake(moved, timeline, meta.tempo, meta.swing), shiftMs };
}

async function saveMeta(meta: TakeMeta) {
  try {
    await (await takeStore()).save(meta);
  } catch {
    $("soloAnalysis").textContent = "The change could not be saved: the browser refused the storage.";
  }
}

/**
 * The second analysis of a take with sound: it looks over the whole recording, ahead and behind, so
 * it finds the notes of fast runs better than the live tracker and knows how sure it is of each.
 * It also looks for the shift of the whole take against the band (the delay of the headphones)
 * and, if one is clear, applies it. Replaces the notes of the take and saves it.
 */
async function analysePrecisely(meta: TakeMeta, rec: Recorder, keepShift = false) {
  const info = $("soloAnalysis");
  if (shown?.id === meta.id) info.textContent = "Analysing the recording more closely …";
  const found = await analyseOffline(rec.slice(0, rec.length), rec.rate, {
    progress: (done) => {
      if (shown?.id === meta.id) info.textContent = `Analysing the recording more closely … ${Math.round(done * 100)} %`;
    },
  });
  const notes = toTakeNotes(found, rec);
  let shift = keepShift ? (meta.shiftMs ?? 0) : 0;
  let how = "";
  if (!keepShift) {
    const guess = estimateOffset(notes, snapshotTimeline(meta.bars), meta.tempo, meta.swing);
    if (guess && guess.strength >= 0.12 && Math.abs(guess.ms) >= 20) {
      shift = guess.ms;
      how = ` The take sat ${Math.abs(shift)} ms ${shift > 0 ? "behind" : "ahead of"} the band; the notes were moved to fit.`;
    }
  }
  const updated: TakeMeta = { ...withNotes(meta, notes, shift), analysis: "precise" };
  await saveMeta(updated);
  const count = (list: { midi?: number; uncertain?: boolean }[]) => list.filter((n) => n.midi !== undefined && !n.uncertain).length;
  const blurred = updated.notes.filter((n) => n.uncertain).length;
  precise.set(meta.id, `The live tracker found ${count(meta.notes)} notes, the closer analysis ${count(updated.notes)} clear ones and ${blurred} blurred.${how}`);
  rawNotes.set(meta.id, notes);
  await refreshSolo(meta.id);
}
/** What the closer analysis found compared with the live one, for takes analysed in this session. */
const precise = new Map<number, string>();
/** The notes before any shift, for takes analysed in this session. */
const rawNotes = new Map<number, TakeNote[]>();

/** Moves the whole take against the band by `shiftMs` and judges it again. */
async function setShift(meta: TakeMeta, shiftMs: number) {
  const before = meta.shiftMs ?? 0;
  // The stored notes already carry the old shift; undo it and apply the new one.
  const base = (rawNotes.get(meta.id) ?? meta.notes.map((n) => ({ ...n, from: n.from + beatsOfMs(before, meta.tempo), to: n.to + beatsOfMs(before, meta.tempo) }))) as TakeNote[];
  const updated = withNotes(meta, base, shiftMs);
  await saveMeta(updated);
  await refreshSolo(meta.id);
}

async function findShift() {
  if (!shown) return;
  const meta = shown;
  const base = (rawNotes.get(meta.id) ?? meta.notes.map((n) => ({ ...n, from: n.from + beatsOfMs(meta.shiftMs ?? 0, meta.tempo), to: n.to + beatsOfMs(meta.shiftMs ?? 0, meta.tempo) }))) as TakeNote[];
  const guess = estimateOffset(base, snapshotTimeline(meta.bars), meta.tempo, meta.swing);
  if (!guess || guess.strength < 0.08) return void ($("soloShiftInfo").textContent = "No clear shift in the notes: too few notes, or they do not follow the beats.");
  await setShift(meta, guess.ms);
}

/** Adds the shift of the shown take to the latency stored for the output device. */
function useShiftAsLatency() {
  if (!shown) return;
  const base = shown.latencyMs ?? Math.round((listener?.latency ?? 0) * 1000);
  const ms = Math.max(0, base + (shown.shiftMs ?? 0));
  localStorage.setItem(latencyKey(), String(ms));
  if (listener) listener.latency = ms / 1000;
  micLatency.value = String(ms);
  $("soloShiftInfo").textContent = `Latency for “${outputDevice || "the default output"}” set to ${ms} ms: the next take starts with it taken off.`;
}

/** The sound (and the band) of the shown take; from memory if it has just been played, else from the database. */
async function loadShown(): Promise<typeof loaded> {
  if (!shown?.hasSound) return undefined;
  if (loaded?.id === shown.id) return loaded;
  const id = shown.id;
  if (liveTake?.id === id && recorder === liveTake.recorder && !recorder.empty) {
    // The recorder is cleared when the next take starts, so the body is read from the database from then on.
    const body = await (await takeStore()).body(id);
    loaded = { id, recorder: Recorder.fromStored(body?.audio ?? recorder.toStored()), events: body?.events };
    return loaded;
  }
  const body = await (await takeStore()).body(id);
  if (!body) return void ($("hearInfo").textContent = "The sound of this take is no longer stored.");
  loaded = { id, recorder: Recorder.fromStored(body.audio), events: body.events };
  return loaded;
}

function stopHearing(info?: string) {
  const was = hearing;
  hearing = undefined;
  playingMode = undefined;
  was?.stop();
  hearStop.disabled = true;
  review.showPlayhead(undefined);
  if (info !== undefined) $("hearInfo").textContent = info;
}

/** What to play: the selected bars, else from the cursor to the end, else all. */
function passage(rec: Recorder): { from: number; to: number; beats?: [number, number] } | string {
  const length = shown?.length ?? Infinity;
  const beats: [number, number] | undefined = review.beats() ?? (review.cursor !== undefined ? [review.cursor, length] : undefined);
  if (!beats) return { from: 0, to: rec.length };
  const a = rec.sampleOf(beats[0]) ?? rec.sampleOf(Math.ceil(beats[0]));
  const b = a && (rec.sampleOf(beats[1], a.index) ?? { sample: rec.length, index: a.index });
  if (!a || !b) return "That passage was not recorded.";
  return { from: a.sample, to: b.sample, beats };
}

/** A passage that ends, and the repeat box that starts it again. */
function finished() {
  const again = $<HTMLInputElement>("soloRepeat").checked && playingMode;
  const mode = playingMode;
  stopHearing("");
  if (again && mode) void (mode === "band" ? playWithBand() : hearSolo());
}

/** Plays the sound of the take alone, or of the selected bars, with a click on each beat if wished. */
async function hearSolo() {
  if (!player || !shown) return void ($("hearInfo").textContent = "Load the sounds first (Play view).");
  stopHearing();
  player.stop();
  const have = await loadShown();
  if (!have) return;
  const part = passage(have.recorder);
  if (typeof part === "string") return void ($("hearInfo").textContent = part);
  const rec = have.recorder;
  // The shift moves the sound earlier: it starts that much later in the recording.
  const lead = Math.round(((shown.shiftMs ?? 0) / 1000) * rec.rate);
  const from = Math.max(0, Math.min(rec.length - 1, part.from + lead));
  const data = rec.slice(from, Math.max(from, part.to + lead));
  if (data.length < rec.rate * 0.1) return void ($("hearInfo").textContent = "That passage is too short.");
  const ctx = player.context;
  await ctx.resume();
  const buffer = ctx.createBuffer(1, data.length, rec.rate);
  buffer.copyToChannel(data, 0);
  const out = ctx.createGain();
  out.connect(ctx.destination);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(out);
  const t0 = ctx.currentTime + 0.1;
  source.start(t0);

  if ($<HTMLInputElement>("hearClick").checked) {
    const first = rec.beatOf(part.from);
    const last = rec.beatOf(Math.max(part.from, part.to - 1));
    let index = 0;
    for (let beat = Math.ceil(first ?? 0); last !== undefined && beat < last; beat++) {
      const at = rec.sampleOf(beat, index);
      if (!at || at.sample < part.from || at.sample >= part.to) continue;
      index = at.index;
      const downbeat = shown.bars.some((b) => b.start === beat);
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      const when = t0 + (at.sample - part.from) / rec.rate;
      osc.frequency.value = downbeat ? 1500 : 1000;
      env.gain.setValueAtTime(0.15, when);
      env.gain.linearRampToValueAtTime(0, when + 0.04);
      osc.connect(env).connect(out);
      osc.start(when);
      osc.stop(when + 0.05);
    }
  }

  let frame = 0;
  const follow = () => {
    review.showPlayhead(rec.beatOf(part.from + Math.max(0, ctx.currentTime - t0) * rec.rate));
    frame = requestAnimationFrame(follow);
  };
  hearing = {
    stop: () => {
      cancelAnimationFrame(frame);
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
      out.disconnect();
    },
  };
  playingMode = "solo";
  source.onended = () => finished();
  hearStop.disabled = false;
  $("hearInfo").textContent = "Listening back …";
  follow();
}

/**
 * Plays the band of the shown take, as it was, with the recorded solo on its own channel
 * (“Your solo” in the mixer): the solo lies on the band as it did when it was played.
 */
async function playWithBand() {
  if (!player || !shown) return void ($("hearInfo").textContent = "Load the sounds first (Play view).");
  stopHearing();
  const have = await loadShown();
  if (!have?.events) return void ($("hearInfo").textContent = "The band of this take is no longer stored.");
  const part = passage(have.recorder);
  if (typeof part === "string") return void ($("hearInfo").textContent = part);
  const rec = have.recorder;
  const take = shown;
  const ctx = player.context;
  const buffer = ctx.createBuffer(1, rec.length, rec.rate);
  buffer.copyToChannel(rec.slice(0, rec.length), 0);
  // The first sample of the recording sounds at this time from the start of the count-in; the shift moves it earlier.
  const offset = (((rec.beatOf(0) ?? 0) + take.songStart) * 60) / take.tempo - (take.shiftMs ?? 0) / 1000;
  const beats = part.beats;
  const endBeat = (beats ? beats[1] : take.length) + take.songStart;
  const startBeat = beats ? Math.max(0, beats[0] + take.songStart) : 0;
  player.onBeat = (beat) => {
    review.showPlayhead(beat - take.songStart);
    if (beat >= endBeat) finished();
  };
  player.onEnd = () => finished();
  player.setMix(mix);
  player.play(have.events, { tempo: take.tempo, swing: take.swing }, undefined, { from: startBeat, track: { buffer, offset } });
  hearing = { stop: () => player?.stop() };
  playingMode = "band";
  hearStop.disabled = false;
  $("hearInfo").textContent = "Playing the band with the solo. The mixer has the channel “Your solo”.";
}

/** Puts the cursor at a beat; if something plays, it goes on from there. */
function seekTo(beat: number) {
  review.setCursor(beat);
  const mode = playingMode;
  if (mode) void (mode === "band" ? playWithBand() : hearSolo());
}

function jumpToSpot(spot: Spot) {
  if (!shown) return;
  const bar = shown.bars.find((b) => b.index === spot.barIndex);
  if (!bar) return;
  review.select([bar.index, bar.index]);
  review.setCursor(bar.start);
  if (playingMode) seekTo(bar.start);
}

/** The next (1) or previous (-1) spot worth a look from the cursor. */
function stepSpot(direction: 1 | -1) {
  if (!spots.length) return void ($("hearInfo").textContent = "Nothing stands out in this take.");
  const here = review.beats()?.[0] ?? review.cursor ?? -1;
  const found = direction > 0 ? spots.find((s) => shown!.bars.find((b) => b.index === s.barIndex)!.start > here + 0.01) : [...spots].reverse().find((s) => shown!.bars.find((b) => b.index === s.barIndex)!.start < here - 0.01);
  jumpToSpot(found ?? (direction > 0 ? spots[0] : spots[spots.length - 1]));
}

/** Moves the cursor by whole bars. */
function stepBar(direction: 1 | -1) {
  if (!shown) return;
  const here = review.cursor ?? review.beats()?.[0] ?? 0;
  const starts = shown.bars.map((b) => b.start);
  const next = direction > 0 ? starts.find((s) => s > here + 0.01) : [...starts].reverse().find((s) => s < here - 0.01);
  if (next === undefined) return;
  review.select(undefined);
  seekTo(next);
}

review.onSeek = (beat) => seekTo(beat);

hearTake.addEventListener("click", () => void hearSolo());
hearBand.addEventListener("click", () => void playWithBand());
hearStop.addEventListener("click", () => stopHearing(""));
$("soloMixer").addEventListener("click", () => tabs.show("mixer"));
$("soloPrev").addEventListener("click", () => stepSpot(-1));
$("soloNext").addEventListener("click", () => stepSpot(1));
$("openSolo").addEventListener("click", () => tabs.show("solo"));
$("soloScope").addEventListener("change", renderSoloList);
for (const id of ["soloPerRow", "soloHeight", "soloColours"]) $(id).addEventListener("change", () => review.setOptions(reviewOptions()));
$("soloDelete").addEventListener("click", async () => {
  if (!shown || !confirm(`Delete this take of “${shown.piece}” from ${shown.date}, with its sound? This cannot be undone.`)) return;
  stopHearing();
  await (await takeStore()).remove(shown.id);
  shown = undefined;
  await refreshSolo();
});
$("soloReanalyse").addEventListener("click", async () => {
  if (!shown) return;
  const meta = shown;
  const have = await loadShown();
  if (have) await analysePrecisely(meta, have.recorder);
});
$("soloShift").addEventListener("change", () => {
  if (shown) void setShift(shown, Number($<HTMLInputElement>("soloShift").value) || 0);
});
$("soloShiftLess").addEventListener("click", () => shown && void setShift(shown, (shown.shiftMs ?? 0) - 5));
$("soloShiftMore").addEventListener("click", () => shown && void setShift(shown, (shown.shiftMs ?? 0) + 5));
$("soloAutoShift").addEventListener("click", () => void findShift());
$("soloUseLatency").addEventListener("click", useShiftAsLatency);

/** Saves the sound as a WAV file and, next to it, everything the analysis used and found as JSON. */
$("soloWav").addEventListener("click", async () => {
  if (!shown) return;
  const meta = shown;
  const have = await loadShown();
  if (!have) return;
  const stored = have.recorder.toStored();
  const base = `${meta.piece.replace(/[^\w-]+/g, "-")}-${meta.date.replace(/[ :]/g, "-")}`;
  const save = (blob: Blob, name: string) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  };
  save(new Blob([encodeWav(stored.samples, stored.rate)], { type: "audio/wav" }), `${base}.wav`);
  const analysis = {
    format: "jazz-band-take",
    version: 1,
    note: "Beats are song beats (count-in excluded). `anchors` pairs a sample index of the WAV file with the song beat at that sample. `notes` are the judged notes as shown after the shift.",
    piece: meta.piece,
    date: meta.date,
    seed: meta.seed,
    tempo: meta.tempo,
    swing: meta.swing,
    songStart: meta.songStart,
    length: meta.length,
    shiftMs: meta.shiftMs ?? 0,
    latencyMs: meta.latencyMs,
    analysis: meta.analysis ?? "live",
    rate: stored.rate,
    anchors: Array.from(stored.anchors),
    bars: meta.bars,
    notes: meta.notes,
    summary: meta.summary,
    band: have.events,
  };
  setTimeout(() => save(new Blob([JSON.stringify(analysis)], { type: "application/json" }), `${base}.take.json`), 500);
});
$("soloDropSound").addEventListener("click", async () => {
  if (!shown || !confirm("Delete the sound of this take? The notes and the analysis stay. This cannot be undone.")) return;
  stopHearing();
  await (await takeStore()).dropSound(shown.id);
  loaded = undefined;
  await refreshSolo();
});

// Keys in the Solo view.
document.addEventListener("keydown", (event) => {
  if ($("view-solo").hidden || $("soloTake").hidden || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target as HTMLElement;
  if (target.closest("input, select, textarea") || (target.tagName === "BUTTON" && event.key === " ")) return;
  const key = event.key.toLowerCase();
  const handled = (action: () => void) => (event.preventDefault(), action());
  if (key === " ") handled(() => (playingMode ? stopHearing("") : void playWithBand()));
  else if (key === "s") handled(() => void hearSolo());
  else if (key === "arrowright") handled(() => stepBar(1));
  else if (key === "arrowleft") handled(() => stepBar(-1));
  else if (key === "n") handled(() => stepSpot(1));
  else if (key === "p") handled(() => stepSpot(-1));
  else if (key === "r") handled(() => ($<HTMLInputElement>("soloRepeat").checked = !$<HTMLInputElement>("soloRepeat").checked));
  else if (key === "escape") handled(() => (review.select(undefined), review.setCursor(undefined)));
});

showAnalysis.addEventListener("change", showMarks);

async function guarded(work: () => Promise<void>) {
  try {
    await work();
  } catch (err) {
    const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "NotFoundError");
    micInfo.textContent = denied ? "The microphone is not available: allow it in the browser, or connect one." : err instanceof Error ? err.message : String(err);
  }
}

micToggle.addEventListener("click", () =>
  guarded(async () => {
    if (!listener) return;
    if (listener.running) {
      listener.stop();
      micToggle.textContent = "Microphone on";
      levelNow = -60;
      noteNow = "";
      micInfo.textContent = micInfoText;
      return;
    }
    await listener.start();
    // The names of devices are known once the microphone is allowed.
    const name = await listener.outputName();
    outputDevice = name ?? "";
    const stored = storedLatency();
    listener.latency = stored > 0 ? stored / 1000 : listener.guessLatency(name);
    micLatency.value = String(Math.round(listener.latency * 1000));
    $("micDevice").textContent = isBluetooth(name)
      ? `Output: ${name}. Bluetooth adds 150 to 300 ms that the browser rarely reports: ${stored > 0 ? "the latency stored for this device is used" : "200 ms were assumed"}. Press “Calibrate along” and play or clap with the clicks to set it exactly. A Bluetooth microphone is worse still: use the built-in one.`
      : name
        ? `Output: ${name}. The latency is stored for this device.`
        : "";
    micToggle.textContent = "Microphone off";
    ($("listenFold") as HTMLDetailsElement).open = true;
    micInfo.textContent = micInfoText;
    if (!laneFrame) loopLane();
  }),
);

const BOOST_KEY = "jazz-band-boost";
const micBoost = $<HTMLSelectElement>("micBoost");
function applyBoost() {
  const value = micBoost.value;
  if (listener) listener.auto.manual = value === "auto" ? undefined : Number(value);
  localStorage.setItem(BOOST_KEY, value);
}
micBoost.value = localStorage.getItem(BOOST_KEY) ?? "auto";
if (micBoost.value === "") micBoost.value = "auto";
micBoost.addEventListener("change", applyBoost);

micLatency.addEventListener("change", () => {
  const ms = Math.min(400, Math.max(0, Number(micLatency.value) || 0));
  micLatency.value = String(ms);
  if (listener) listener.latency = ms / 1000;
  localStorage.setItem(latencyKey(), String(ms));
});

micCalibrate.addEventListener("click", () =>
  guarded(async () => {
    if (!listener) return;
    micInfo.textContent = "Listening for clicks: hold the microphone near the loudspeakers, not headphones.";
    const found = await listener.calibrate();
    micInfo.textContent = found === undefined ? "No clicks were heard. With headphones, use “Calibrate along” or set the latency by hand." : `Latency measured: ${Math.round(found * 1000)} ms.`;
    if (found === undefined) return;
    listener.latency = found;
    micLatency.value = String(Math.round(found * 1000));
    localStorage.setItem(latencyKey(), micLatency.value);
  }),
);

micAlong.addEventListener("click", () =>
  guarded(async () => {
    if (!listener) return;
    micAlong.disabled = true;
    try {
      micInfo.textContent = "Clicks are played in the headphones: play a note or clap exactly with each click, as you hear it (about ten seconds).";
      const found = await listener.calibrateAlong();
      micInfo.textContent =
        found === undefined
          ? "Too few clicks were answered. Play or clap clearly with every click, or set the latency by hand."
          : `Latency set to ${Math.round(found * 1000)} ms. It is stored for this output device.`;
      if (found === undefined) return;
      listener.latency = Math.max(0, found);
      micLatency.value = String(Math.round(listener.latency * 1000));
      localStorage.setItem(latencyKey(), micLatency.value);
    } finally {
      micAlong.disabled = false;
    }
  }),
);

micTest.addEventListener("click", () =>
  guarded(async () => {
    if (!listener) return;
    micInfo.textContent = "Self-test: a scale of eight notes is played into the analysis (about five seconds).";
    ($("listenFold") as HTMLDetailsElement).open = true;
    if (!laneFrame) laneFrame = requestAnimationFrame(function again() {
      drawNow();
      laneFrame = micTest.disabled || listener?.running ? requestAnimationFrame(again) : 0;
    });
    micTest.disabled = true;
    try {
      const r = await listener.selfTest();
      micInfo.textContent = `Self-test: ${r.heard} of ${r.expected} notes heard, mean timing error ${Math.round(r.error * 1000)} ms.`;
    } finally {
      micTest.disabled = false;
    }
  }),
);

// --- ratings while listening ------------------------------------------------

const markButtons = [...document.querySelectorAll<HTMLButtonElement>(".marks button")];
const ratingCount = $<HTMLSpanElement>("ratingCount");

function showRatings(all = loadRatings()) {
  const last = all[all.length - 1];
  ratingCount.textContent = last
    ? `${all.length} saved · last: ${last.verdict} ${last.instrument ?? ""} at chorus ${last.chorus}, bar ${last.formBar}, beat ${Math.floor(last.beat)}`
    : "No marks yet";
  $<HTMLButtonElement>("undoRating").disabled = all.length === 0;
}

/** Saves a mark at the sounding moment, with the notes around it. */
function rate(verdict: Rating["verdict"], instrument?: Instrument) {
  if (!player?.playing || beatNow < 0) return;
  const at = beatNow;
  const bar = perf.timeline.barAt(at);
  const events = perf.events
    .map((e) => ({ ...e, beat: e.beat - perf.songStart - at }))
    .filter((e) => e.beat >= -BEFORE && e.beat <= AFTER);
  addRating({
    verdict,
    instrument,
    time: new Date().toISOString(),
    seed: Number(seedInput.value) || 0,
    tempo: timing().tempo,
    piano: `${scheme.id}, ${comp()}`,
    chorus: bar.chorus + 1,
    formBar: bar.formBar,
    beat: 1 + (at - bar.start),
    expression: bar.expression,
    rules: changedRules(),
    events,
  });
  showRatings();
}
for (const button of markButtons) {
  button.addEventListener("click", () =>
    rate(button.dataset.verdict as Rating["verdict"], button.dataset.instrument as Instrument | undefined),
  );
}
document.addEventListener("keydown", (event) => {
  const typing =
    event.target instanceof HTMLTextAreaElement ||
    (event.target instanceof HTMLInputElement && (event.target.type === "number" || event.target.type === "text"));
  // In the score, the keys write notes.
  if (!typing && tabs.active() === "score" && !(event.target instanceof HTMLSelectElement)) {
    let used = false;
    if (!rollMode) used = sheet.key(event, !!player?.playing);
    else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      sheet.undo();
      roll.render();
      used = true;
    } else if (!event.metaKey && !event.ctrlKey && !event.altKey) used = roll.key(event);
    if (used) return event.preventDefault();
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || typing) return;
  if (/^[1-9]$/.test(event.key)) return void tabs.showAt(Number(event.key) - 1);
  if (event.key === "0") return void tabs.showAt(9);  // the tenth view; the eleventh (Solo) has no key
  // Space starts and stops, unless a focused control uses it itself.
  const onControl = event.target instanceof Element && event.target.closest("button:not([role=tab]), input, select, a");
  if (event.key === " " && !onControl) {
    event.preventDefault();
    const button = $<HTMLButtonElement>(player?.playing ? "stop" : "play");
    button.click();
    return;
  }
  markButtons.find((b) => b.dataset.key === event.key.toLowerCase())?.click();
});
$("undoRating").addEventListener("click", () => showRatings(removeLastRating()));
$("exportRatings").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(loadRatings(), null, 1)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "jazz-band-ratings.json";
  a.click();
  URL.revokeObjectURL(url);
});
showRatings();

function ended() {
  void keepAwake(false);
  markButtons.forEach((b) => (b.disabled = true));
  beatNow = -1;
  barNow = -1;
  lanes.setPlayhead(-1);
  sheet.setSounding(-1);
  roll.setSounding(-1);
  rhythmbook.setPlaying("");
  form.mark(-1);
  finishTake();
  document.querySelectorAll(".cell.now").forEach((c) => c.classList.remove("now"));
  position.textContent = "";
  renderBeatDots(-1, 4);
  perf = current();
  renderChoruses();
  showNow(0);
  mixer.syncFaders();
  saveMix();
}

/** Turns to the sounding chorus and marks its bar. */
let followed = -1;
function followScore(songBeat: number) {
  if (!$<HTMLInputElement>("followScore").checked) return;
  const bar = perf.timeline.barAt(songBeat);
  const chorus = Math.min(bar.chorus + 1, choruses.length);
  if (chorus !== sheet.chorus()) {
    sheet.showChorus(chorus);
    renderScoreChoruses();
    if (rollMode) roll.render();
  }
  const formBar = bar.isEnding ? scheme.form.length + 1 : bar.formBar;
  if (rollMode) roll.setSounding(formBar);
  const mark = sheet.setSounding(formBar);
  if (formBar !== followed) mark?.scrollIntoView({ block: "nearest" });
  followed = formBar;
}

let playWanted = false;
const playButton = $<HTMLButtonElement>("play");

playButton.addEventListener("click", async () => {
  haptic(12);
  playWanted = true;
  playButton.disabled = true;
  try {
    await ensureLoaded();
    await soundReady;
  } catch {
    playButton.disabled = false;
    return;
  }
  playButton.disabled = false;
  if (!player || !playWanted) return;
  await player.context.resume();
  barNow = -1;
  if (seedEachPlay.checked) useSeed(randomSeed());
  take = [];
  stopHearing();
  recorder?.clear();
  liveTake = undefined;
  perf = current();
  player.onBeat = (beat) => {
    const songBeat = beat - perf.songStart;
    beatNow = songBeat;
    if (lensVisible() && songBeat >= 0 && $<HTMLInputElement>("followLens").checked) lens.follow(songBeat);
    if (songBeat >= 0) {
      const now = perf.timeline.barAt(songBeat);
      lanes.setPlayhead(now.index + (songBeat - now.start) / now.beats);
    }
    if (songBeat >= 0 && tabs.active() === "score") followScore(songBeat);
    if (songBeat >= 0 && (tabs.active() === "play" || tabs.active() === "rhythm")) showNow(songBeat);
    if (songBeat < 0) {
      const countInBeats = perf.timeline.bars[0]?.beats ?? 4;
      position.textContent = `Count-in: ${Math.floor(beat) + 1}`;
      renderBeatDots(beat, countInBeats);
      return;
    }
    const bar = perf.timeline.barAt(songBeat);
    renderBeatDots(songBeat - bar.start, bar.beats);
    if (bar.index === barNow) return;
    const prevBar = barNow >= 0 ? perf.timeline.bars[barNow] : undefined;
    barNow = bar.index;
    player?.setFeelProfile(bar.plan.drums);
    if (prevBar && (prevBar.plan.bass !== bar.plan.bass || prevBar.plan.drums !== bar.plan.drums)) {
      void prepareSound(bar.chorus);
    }
    strip.querySelectorAll("button").forEach((b, i) => b.classList.toggle("playing", i === bar.chorus));
    form.mark(bar.chorus);
    if (bar.isEnding) {
      markBar(0);
      position.textContent = "Ending";
      return;
    }
    const feel = FEEL_NAMES[bar.plan.drums];
    position.textContent = `Chorus ${bar.chorus + 1} of ${choruses.length} · bar ${bar.formBar} · ${feel}`;
    markBar(bar.formBar);
  };
  player.onEnd = ended;
  void prepareSoloist();
  markButtons.forEach((b) => (b.disabled = false));
  player.setFeelProfile(choruses[0]?.drums ?? "swing");
  player.setOnLoopWrap(() => {
    if (!loopOn.checked) return;
    const step = Number($<HTMLSelectElement>("loopRotate").value || 0);
    if (step) transposeBy(step);
  });
  player.play(perf.events, timing(), loopSpan());
  void keepAwake(true);
  renderChoruses();
});

const tapTempoBtn = $<HTMLButtonElement>("tapTempo");
let tapTimes: number[] = [];
const haptic = (ms = 8) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Optional on unsupported devices.
  }
};
tapTempoBtn.addEventListener("click", () => {
  haptic(10);
  const now = performance.now();
  if (tapTimes.length > 0 && now - tapTimes[tapTimes.length - 1] > 2500) tapTimes = [];
  tapTimes.push(now);
  if (tapTimes.length > 6) tapTimes.shift();
  if (tapTimes.length >= 2) {
    let total = 0;
    for (let i = 1; i < tapTimes.length; i++) total += tapTimes[i] - tapTimes[i - 1];
    const bpm = Math.round(Math.max(60, Math.min(320, 60000 / (total / (tapTimes.length - 1)))));
    tempoInput.value = tempoSlider.value = String(bpm);
    tempoInput.title = "Set via Tap Tempo";
    timeChanged();
  }
});

$("stop").addEventListener("click", () => {
  haptic(8);
  playWanted = false;
  player?.stop();
  ended();
});

const FAVORITES_KEY = "jazz-band-favorites";
const favorites = new Set<string>(readJsonStorage<string[]>(FAVORITES_KEY, []));
const toggleFavorite = (id: string) => {
  if (favorites.has(id)) favorites.delete(id);
  else favorites.add(id);
  writeJsonStorage(FAVORITES_KEY, [...favorites]);
};

const practiceHub = createPracticeHub($<HTMLDivElement>("practiceHub"), {
  getLibrary: savedPieces,
  getSetlists: savedSetlists,
  getBuiltIns: () =>
    SCHEMES.map((s) => ({
      id: s.id,
      title: s.title,
      form: s.form,
      style: s.feels[0],
    })),
  getFavorites: () => favorites,
  toggleFavorite,
  getCurrentId: () => (piece ? `my:${piece.title}` : scheme.id),
  openAndLoop: (item, fromBar, toBar) => {
    haptic(8);
    if (item.soloist && Object.hasOwn(SOLOISTS, item.soloist)) {
      soloistSelect.value = item.soloist;
    }
    const builtIn = SCHEMES.find((s) => s.id === item.id);
    if (item.piece) openOwn(item.piece, builtIn?.defaults);
    else if (builtIn) openPiece(builtIn);
    tabs.show("play");
    if (fromBar !== undefined && toBar !== undefined) {
      loopBars = [Math.max(1, fromBar), Math.min(scheme.form.length, toBar)];
      loopPicking = false;
      loopOn.checked = true;
      showLoop();
      grid.querySelector(`[data-bar="${loopBars[0]}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  },
});

const practiceFold = $<HTMLDetailsElement>("practiceFold");
practicePanel = createPracticePanel($<HTMLDivElement>("practicePanel"), {
  getForm: () => scheme.form.map((bar, i) => (useAlt && scheme.alts?.[i]) || bar),
  onLoopBars: (fromBar, toBar) => {
    haptic(8);
    loopBars = [Math.max(1, fromBar), Math.min(scheme.form.length, toBar)];
    loopPicking = false;
    loopOn.checked = true;
    showLoop();
    const first = grid.querySelector(`[data-bar="${loopBars[0]}"]`);
    first?.scrollIntoView({ behavior: "smooth", block: "center" });
  },
  onClearLoop: () => {
    loopOn.checked = false;
    loopBars = null;
    loopPicking = false;
    showLoop();
  },
  isLooping: () => loopOn.checked && !!loopBars,
});
practiceFold.addEventListener("toggle", () => {
  if (practiceFold.open) practicePanel?.render();
});

// --- seed: which take the band plays; earlier takes stay in a short history ---

const SEEDS_KEY = "jazz-band-seeds";
const SEED_AUTO_KEY = "jazz-band-seed-each-play";
const seedHistory = $<HTMLSelectElement>("seedHistory");
const seedEachPlay = $<HTMLInputElement>("seedEachPlay");
/** Seeds played before, newest first, at most 20. */
let earlier: number[] = [];
try {
  earlier = (JSON.parse(localStorage.getItem(SEEDS_KEY) ?? "[]") as unknown[]).filter((x): x is number => Number.isInteger(x)).slice(0, 20);
  seedEachPlay.checked = localStorage.getItem(SEED_AUTO_KEY) === "1";
} catch {
  // A fresh history.
}

function renderSeedHistory() {
  seedHistory.replaceChildren(
    new Option(earlier.length ? "Earlier takes" : "No earlier takes", "", true, true),
    ...earlier.map((seed) => new Option(String(seed), String(seed))),
  );
  seedHistory.disabled = earlier.length === 0;
}

/** Switches to another seed; the one before goes to the top of the history. */
function useSeed(next: number) {
  const before = Number(seedInput.value) || 0;
  if (next === before) return;
  earlier = [before, ...earlier.filter((x) => x !== before && x !== next)].slice(0, 20);
  try {
    localStorage.setItem(SEEDS_KEY, JSON.stringify(earlier));
  } catch {
    // The history is optional.
  }
  seedInput.value = String(next);
  renderSeedHistory();
  if (scheme.id === "random") openPiece(randomScheme(next));
  else refresh();
}

const randomSeed = () => Math.floor(Math.random() * 100000);
$("newSeed").addEventListener("click", () => useSeed(randomSeed()));
seedHistory.addEventListener("change", () => {
  if (seedHistory.value) useSeed(Number(seedHistory.value));
});
seedEachPlay.addEventListener("change", () => {
  try {
    localStorage.setItem(SEED_AUTO_KEY, seedEachPlay.checked ? "1" : "0");
  } catch {
    // Remembering is optional.
  }
});
renderSeedHistory();

$("midi").addEventListener("click", () => {
  const { events, timeline, songStart } = current();
  const changes = timeline.bars
    .filter((bar, i) => i === 0 || bar.meter.sig !== timeline.bars[i - 1].meter.sig)
    .map((bar) => ({ beat: bar.index ? songStart + bar.start : 0, sig: bar.meter.sig }));
  const bytes = toMidi(events, timing(), changes);
  const url = URL.createObjectURL(new Blob([bytes], { type: "audio/midi" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${scheme.id}_seed-${seedInput.value}_${tempoInput.value}bpm_${comp()}.mid`;
  a.click();
  URL.revokeObjectURL(url);
});

// Tempo and swing also change while playing.
function timeChanged() {
  updateSwingDisplay();
  player?.update(perf.events, timing());
  player?.setLoop(loopSpan());
}
tempoSlider.addEventListener("input", () => {
  tempoInput.value = tempoSlider.value;
  timeChanged();
});
tempoInput.addEventListener("change", () => {
  tempoInput.value = String(timing().tempo);
  tempoSlider.value = tempoInput.value;
  timeChanged();
});
for (const el of [swingInput, swingAuto]) el.addEventListener("input", timeChanged);
seedInput.addEventListener("focus", () => (seedInput.dataset.before = seedInput.value));
seedInput.addEventListener("change", () => {
  const next = Number(seedInput.value) || 0;
  seedInput.value = seedInput.dataset.before ?? "0";
  useSeed(next);
});

// --- the chord and the rhythm of the moment ---------------------------------

const rhythmbook = createRhythmbook($<HTMLDivElement>("rhythmBook"), rhythm, () => {
  try {
    localStorage.setItem(RHYTHM_KEY, JSON.stringify(rhythm));
  } catch {
    // Saving is optional.
  }
  scheduleRefresh();
});

bassbook = createBassbook(
  $<HTMLDivElement>("bassBook"),
  bassPatterns,
  () => {
    try {
      localStorage.setItem(BASS_PATTERNS_KEY, JSON.stringify(bassPatterns));
    } catch {
      // Saving is optional.
    }
    scheduleRefresh();
  },
  (pattern, chords) => {
    void ensureLoaded().then(async (p) => {
      await p.context.resume();
      p.previewBass(previewBass(pattern, chords.map(parseChord), bassChoice() === "slap"), timing().tempo || 100);
    });
  },
  () => perf.timeline.bars.slice(0, 4).map((b) => b.slots[0].chord.symbol),
);

let shownRhythm = "";
let nowStrip: ReturnType<typeof strokeStrip> | undefined;
/** The sounding chord, the next one, and what the chord instrument plays in these two bars. */
function showNow(songBeat: number) {
  const beat = Math.max(0, Math.min(songBeat, perf.timeline.length - 1));
  const bar = perf.timeline.barAt(beat);
  const chord = perf.timeline.chordAt(beat).symbol;
  const next = perf.timeline.chordAt(perf.timeline.nextChangeAfter(beat)).symbol;
  $("nowChord").textContent = readChord(chord);
  $("nextChord").textContent = next === chord ? "" : `then ${readChord(next)}`;

  const phrase = perf.phrases.find((p) => bar.index >= p.startBar && bar.index < p.startBar + p.bars.length);
  rhythmbook.setPlaying(player?.playing && phrase ? (phrase.figures[Math.floor((bar.index - phrase.startBar) / 2)] ?? phrase.figure) : "");
  const from = perf.timeline.bars[bar.index - (phrase ? (bar.index - phrase.startBar) % 2 : 0)].start;
  const perBar = bar.beats * 2;
  // The strokes as they are played, hits included, not the figure they came from.
  const strokes = new Map<number, number>();
  for (const e of perf.events) {
    const at = e.beat - perf.songStart - from;
    // A chord pushed in just before the window is shown as held into it.
    if (e.instrument !== "piano" || at < -0.5 || at >= bar.beats * 2 - 0.25) continue;
    const eighth = Math.round(at * 2);
    strokes.set(eighth, Math.max(strokes.get(eighth) ?? 1, Math.max(1, Math.round(e.duration * 2))));
  }
  const stabs = [...strokes].sort((a, b) => a[0] - b[0]) as Stab[];
  const at = player?.playing && songBeat >= 0 ? Math.floor((beat - from) * 2) : -1;
  const key = `${from}|${JSON.stringify(stabs)}`;
  if (key !== shownRhythm) {
    shownRhythm = key;
    nowStrip = strokeStrip(stabs, perBar);
    $("nowRhythm").replaceChildren(nowStrip.root);
  }
  nowStrip?.at(at);
  laneWindow = { from, to: from + 2 * bar.beats, marks: Array.from({ length: Math.round(2 * bar.beats) + 1 }, (_, i) => from + i) };
}

// --- stage view -------------------------------------------------------------

// Only the chart and the transport, for reading from a distance.
function setStage(on: boolean) {
  if (on) document.querySelector<HTMLButtonElement>('#tabs button[data-view="play"]')!.click();
  document.body.classList.toggle("stage", on);
  $("stage").setAttribute("aria-pressed", String(on));
  $("stage").textContent = on ? "Leave stage view (Esc)" : "Stage view (F)";
  // Full screen where the browser offers it; the view works without.
  if (on) void document.documentElement.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}
$("stage").addEventListener("click", () => setStage(!document.body.classList.contains("stage")));
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement) setStage(false);
});
document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const typing = event.target instanceof HTMLElement && event.target.matches("input, textarea, select");
  const staged = document.body.classList.contains("stage");
  if (event.key === "Escape" && staged) setStage(false);
  else if (event.key.toLowerCase() === "f" && !typing) setStage(!staged);
});

// The chord rhythm is folded away; whoever opens it finds it open again.
const STRIP_KEY = "jazz-band-strip";
const rhythmFold = $<HTMLDetailsElement>("rhythmFold");
try {
  rhythmFold.open = localStorage.getItem(STRIP_KEY) === "open";
} catch {
  // Folded.
}
rhythmFold.addEventListener("toggle", () => {
  try {
    localStorage.setItem(STRIP_KEY, rhythmFold.open ? "open" : "closed");
  } catch {
    // Remembering is optional.
  }
});

$<HTMLInputElement>("useAlt").addEventListener("change", (event) => {
  useAlt = (event.target as HTMLInputElement).checked;
  sheet.reset();
  renderGrid();
  refresh();
});

// --- small controls ----------------------------------------------------------

const toolsBox = $<HTMLInputElement>("showTools");
toolsBox.addEventListener("change", () => $("sheetMode").classList.toggle("no-tools", !toolsBox.checked));

// + and − change the tempo by four beats per minute, also while playing.
document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || (event.key !== "+" && event.key !== "-")) return;
  if (event.target instanceof HTMLElement && event.target.matches("input, textarea, select")) return;
  tempoInput.value = String(timing().tempo + (event.key === "+" ? 4 : -4));
  tempoInput.dispatchEvent(new Event("change"));
});

// --- phone ------------------------------------------------------------------

// On a narrow screen only playing and choosing pieces is offered until "More" is pressed.
$("allViews").addEventListener("click", () => {
  const all = document.body.classList.toggle("all-views");
  $("allViews").setAttribute("aria-pressed", String(all));
});

// The screen stays on while the band plays.
let wake: WakeLockSentinel | undefined;
async function keepAwake(on: boolean) {
  try {
    if (!on) await wake?.release();
    else if (!wake || wake.released) wake = await navigator.wakeLock?.request("screen");
  } catch {
    // Not allowed or not supported: the screen may sleep.
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && player?.playing) void keepAwake(true);
});

// --- views, theme and keys --------------------------------------------------

const tabs = createTabs($("tabs"), (view) => {
  // Canvases and meters can only be drawn while their view is visible.
  if (view === "library") repertoire.render();
  if (view === "style") {
    levels.sync();
    lanes.sync();
    lanes.draw();
  }
  if (view === "form") form.render();
  if (view === "score") {
    renderScoreChoruses();
    drawScore();
  }
  if (view === "rhythm") rhythmbook.render();
  if (view === "bass") bassbook?.render();
  if (view === "practice") practiceHub.render();
  if (view === "voicings") showLens();
  if (view === "mixer") drawMeters();
  if (view === "solo") void refreshSolo();
});
createTheme($<HTMLSelectElement>("theme"), () => lanes.draw());
showNow(0);
updateSwingDisplay();
renderChoruses();
renderHitScope();
renderGrid();
lanes.draw();
listPieces(scheme.id);
rulesChanged();
tabs.restore();
const LAST_KEY = "jazz-band-last";
/** Opens what was on the stand when the page was left. */
function openLast() {
  try {
    const last = localStorage.getItem(LAST_KEY);
    if (!last || location.hash) return;
    const own = savedPieces().find((p) => `my:${p.title}` === last);
    if (own) return openOwn(own);
    const builtIn = SCHEMES.find((s) => s.id === last);
    if (builtIn) openPiece(builtIn);
  } catch {
    // The default piece.
  }
}
openLast();
openFromAddress();
void ensureLoaded();
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
