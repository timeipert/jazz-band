// Practice panel for the Play view and dedicated Practice Hub:
// - Voice-led connecting patterns across real chord transitions ("Akkordübergänge")
// - Melodic Minor & Fusion Scales Lab with functional cadences & 4/5/6-string bass TABs
// - Solo transcription chunk trainer (WJD / MIDI / Quick Lick) & Guided Session Planner

import { inferFeelFromStyle } from "../audio/player";
import type { Soloist } from "../audio/player";
import { FUSION_FLAVORS, FUSION_PROGRESSIONS, generateFusionLine } from "../engine/fusionGen";
import type { FusionFlavor, FusionProgressionId } from "../engine/fusionGen";
import { parseLickText } from "../engine/lickText";
import {
  buildChallengeMotif,
  buildLabProgressionForm,
  buildScaleExercise,
  describeMode,
  IMPROV_CHALLENGES,
  LAB_PROGRESSIONS,
  MELODIC_MINOR_MODES,
  PITCH_NAMES,
  SCALE_PATTERNS,
} from "../engine/melodicMinor";
import type { LabProgressionId, ScalePatternKind } from "../engine/melodicMinor";
import { parseMidiToTranscription } from "../engine/midiImport";
import { extractPieceScales, extractTransitions } from "../engine/practice";
import { normalize, TICKS } from "../engine/score";
import type { BarEntry, Bars, Melody } from "../engine/score";
import { buildSessionPlan, formatDueLabel, formatTimer, rateReview } from "../engine/sessionPlan";
import type { ReviewRating, ReviewState, SessionBlock } from "../engine/sessionPlan";
import { buildTransitionExercise, splitBarChords, TRANSITION_PATTERNS } from "../engine/transitionPatterns";
import type { TransitionPatternKind } from "../engine/transitionPatterns";
import {
  DEMO_TRANSCRIPTIONS,
  INSTRUMENT_MODES,
  nextPracticePhrase,
  nextTempoStep,
  parseTranscriptionJson,
  transposePhrase,
} from "../engine/transcriptions";
import type { InstrumentTabMode, PhraseProgress, SoloPhrase, SoloTranscription } from "../engine/transcriptions";
import type { Setlists } from "../songs/library";
import { parseChart } from "../songs/piece";
import type { Piece } from "../songs/piece";
import { phraseStaff } from "./notation";
import { playPhrasePreview } from "./phrasePlayer";
import type { PhrasePlayerHandle } from "./phrasePlayer";
import { readJsonStorage, writeJsonStorage } from "./storage";
import { prettyChord } from "./symbols";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const SOLO_IMPORT_KEY = "jazz-band-transcriptions";
const SOLO_PROGRESS_KEY = "jazz-band-solo-progress";
const SOLO_INST_KEY = "jazz-band-practice-inst";
const SESSION_REVIEWS_KEY = "jazz-band-session-reviews";

function readSavedInst(): InstrumentTabMode {
  const saved = readJsonStorage<string>(SOLO_INST_KEY, "guitar");
  return INSTRUMENT_MODES.some((m) => m.id === saved) ? (saved as InstrumentTabMode) : "guitar";
}

function prettyBarChords(raw: string): string {
  const syms = splitBarChords(raw);
  return syms.length ? syms.map(prettyChord).join(" / ") : "–";
}

export interface PracticeCallbacks {
  getForm: () => string[][];
  onLoopBars: (fromBar: number, toBar: number) => void;
  onClearLoop: () => void;
  isLooping: () => boolean;
}

export function createPracticePanel(container: HTMLElement, callbacks: PracticeCallbacks) {
  let expandedKey = "";
  let pattern: TransitionPatternKind = "guide-tones";
  let previewHandle: PhrasePlayerHandle | null = null;
  let playingId = "";

  function stopInlinePreview() {
    container.querySelectorAll<HTMLElement>(".phrase-bar-svg").forEach((b) => b.classList.remove("is-playing"));
    if (previewHandle) {
      const h = previewHandle;
      previewHandle = null;
      playingId = "";
      h.stop();
    }
  }

  function render() {
    const form = callbacks.getForm();
    const transitions = extractTransitions(form, 8);
    const scales = extractPieceScales(form, 8);
    const instMode = readSavedInst();

    const head = el("div", "practice-head");
    head.append(el("span", "hint", "One-tap loops, voice-led chord-transition TABs & scales derived from this piece."));
    if (callbacks.isLooping()) {
      const clear = el("button", "practice-clear", "Stop loop");
      clear.type = "button";
      clear.addEventListener("click", () => {
        callbacks.onClearLoop();
        render();
      });
      head.append(clear);
    }

    const transSection = el("div", "practice-section");
    transSection.append(el("h3", "", "Chord transitions & connecting patterns"));
    const transGrid = el("div", "practice-grid");
    for (const tr of transitions) {
      const tKey = `${tr.fromBar}-${tr.toBar}:${tr.label}`;
      const isOpen = expandedKey === tKey;
      const card = el("div", isOpen ? "practice-card practice-card-wide" : "practice-card");
      const titleRow = el("div", "practice-card-top");
      titleRow.append(
        el("span", "practice-badge", tr.kind),
        el("span", "practice-bars", tr.fromBar === tr.toBar ? `Bar ${tr.fromBar}` : `Bars ${tr.fromBar}–${tr.toBar}`),
      );
      const chordLine = el("div", "practice-chords", tr.chords.map(prettyChord).join(" → "));
      const guideLine = el("div", "practice-guide", `3/7: ${tr.guideLine}`);

      const btnRow = el("div", "solo-actions");
      const loopBtn = el("button", "practice-loop-btn", "Loop");
      loopBtn.type = "button";
      loopBtn.addEventListener("click", () => {
        stopInlinePreview();
        callbacks.onLoopBars(tr.fromBar, tr.toBar);
        render();
      });
      const tabBtn = el("button", "solo-opt-btn", isOpen ? "Hide TAB" : "Pattern & TAB");
      tabBtn.type = "button";
      tabBtn.setAttribute("aria-pressed", String(isOpen));
      tabBtn.addEventListener("click", () => {
        stopInlinePreview();
        expandedKey = isOpen ? "" : tKey;
        render();
      });
      btnRow.append(loopBtn, tabBtn);
      card.append(titleRow, chordLine, guideLine, btnRow);

      if (isOpen) {
        const subForm = form.slice(Math.max(0, tr.fromBar - 1), Math.max(tr.fromBar, tr.toBar));
        const phrase = buildTransitionExercise({
          id: `inline:${tKey}:${pattern}`,
          title: `${tr.chords.map(prettyChord).join(" → ")}`,
          form: subForm.length ? subForm : tr.chords.map((c) => [c]),
          pattern,
          startBar: tr.fromBar,
        });

        const patBar = el("div", "solo-ladder lab-row");
        for (const p of TRANSITION_PATTERNS) {
          const pb = el("button", "solo-tempo-chip", p.label);
          pb.type = "button";
          pb.title = p.desc;
          pb.setAttribute("aria-pressed", String(pattern === p.id));
          pb.addEventListener("click", () => {
            stopInlinePreview();
            pattern = p.id;
            render();
          });
          patBar.append(pb);
        }

        const isPlaying = playingId === phrase.id;
        const listenBtn = el("button", "solo-play-btn", isPlaying ? "■ Stop" : "▶ Listen (with chords)");
        listenBtn.type = "button";
        listenBtn.setAttribute("aria-pressed", String(isPlaying));
        listenBtn.addEventListener("click", () => {
          if (playingId === phrase.id) {
            stopInlinePreview();
            render();
            return;
          }
          stopInlinePreview();
          playingId = phrase.id;
          previewHandle = playPhrasePreview(phrase, {
            bpm: 108,
            tempoPct: 100,
            loop: true,
            click: true,
            chords: true,
            onBar: (b) => {
              card.querySelectorAll<HTMLElement>(".phrase-bar-svg").forEach((box) => {
                box.classList.toggle("is-playing", b !== null && box.dataset.bar === String(b));
              });
            },
            onStop: () => {
              if (playingId === phrase.id) {
                playingId = "";
                previewHandle = null;
                render();
              }
            },
          });
          render();
        });

        const pActions = el("div", "solo-actions");
        pActions.append(listenBtn);
        card.append(patBar, el("div", "solo-focus", phrase.focus ?? ""), phraseStaff(phrase, instMode), pActions);
      }

      transGrid.append(card);
    }
    if (transitions.length === 0) transGrid.append(el("p", "hint", "No distinct transitions detected."));
    transSection.append(transGrid);

    const scaleSection = el("div", "practice-section");
    scaleSection.append(el("h3", "", "Scales for this piece"));
    const scaleGrid = el("div", "practice-grid");
    for (const sc of scales) {
      const card = el("div", "practice-card");
      const top = el("div", "practice-card-top");
      top.append(
        el("strong", "", prettyChord(sc.symbol)),
        el("span", "practice-bars", `${sc.count}× · Bar ${sc.firstBar}`),
      );
      const name = el("div", "practice-scale-name", sc.scaleName);
      const notes = el("div", "practice-notes", sc.notes.join(" · "));
      const guide = el("div", "practice-guide", `Guide: ${sc.guideTones[0]} (3) · ${sc.guideTones[1]} (7)`);
      const btn = el("button", "practice-loop-btn", `Loop bar ${sc.firstBar}`);
      btn.type = "button";
      btn.addEventListener("click", () => {
        stopInlinePreview();
        callbacks.onLoopBars(sc.firstBar, sc.firstBar);
        render();
      });
      card.append(top, name, notes, guide, btn);
      scaleGrid.append(card);
    }
    scaleSection.append(scaleGrid);

    container.replaceChildren(head, transSection, scaleSection);
  }

  return { render };
}

export interface PracticeSourceItem {
  id: string;
  title: string;
  form: string[][];
  style?: string;
  key?: string;
  piece?: Piece;
  /** Optional Melody soloist instrument matching the active TAB/horn choice. */
  soloist?: Soloist;
}

export interface PracticeHubCallbacks {
  getLibrary: () => Piece[];
  getSetlists: () => Setlists;
  getBuiltIns: () => PracticeSourceItem[];
  getFavorites: () => Set<string>;
  toggleFavorite: (id: string) => void;
  getCurrentId: () => string;
  openAndLoop: (item: PracticeSourceItem, fromBar?: number, toBar?: number) => void;
}

type HubDrill = "session" | "lab" | "solos" | "transitions" | "scales" | "pieces";
type LabSection = "modes" | "challenge" | "fusion";

function soloistForInst(mode: InstrumentTabMode, saxFlavor = false): Soloist {
  if (mode === "bass" || mode === "bass5" || mode === "bass6") return "electric_bass_finger";
  if (mode === "guitar") return "electric_guitar_jazz";
  if (mode === "keys") return "acoustic_grand_piano";
  if (mode === "eb") return "alto_sax";
  if (mode === "bb") return "tenor_sax";
  return saxFlavor ? "alto_sax" : "tenor_sax";
}

function makeCompletePiece(
  title: string,
  form: string[][],
  style: string,
  key: string,
  tempo: number,
  melody?: Melody,
): Piece {
  const chart = form.map((b) => b.join(" ")).join(" | ");
  const feel = inferFeelFromStyle(style, "swing");
  return {
    title,
    chart,
    ending: form[0]?.[0] ?? "C",
    feels: [feel, feel, feel],
    hits: [],
    style,
    key,
    tempo,
    ...(melody ? { melody } : {}),
  };
}

/** Converts one or more phrases (optionally transposed) into a real engine `Melody`. */
function phrasesToMelody(phrases: readonly SoloPhrase[], semitones = 0): Melody {
  const byBar = new Map<number, BarEntry[]>();
  for (const phrase of phrases) {
    const view = semitones ? transposePhrase(phrase, semitones) : phrase;
    for (const n of view.notes) {
      const list = byBar.get(n.bar) ?? [];
      list.push({
        tick: Math.max(0, Math.round(n.beat * TICKS)),
        ticks: Math.max(1, Math.round(n.dur * TICKS)),
        midis: [n.midi],
      });
      byBar.set(n.bar, list);
    }
  }
  const bars: Bars = {};
  for (const [barNum, entries] of byBar.entries()) {
    bars[String(barNum)] = normalize(entries);
  }
  return { bars, choruses: [1, 2, 3, 4] };
}

function soloToMelody(solo: SoloTranscription, semitones = 0): Melody {
  return phrasesToMelody(solo.phrases, semitones);
}

function defaultProgress(): PhraseProgress {
  return { status: "new", tempoPct: 60, loopsDone: 0, lastPracticed: 0 };
}

export function createPracticeHub(container: HTMLElement, cb: PracticeHubCallbacks) {
  let source = "favorites";
  let drill: HubDrill = "lab";
  let labSection: LabSection = "modes";
  let instMode: InstrumentTabMode = readSavedInst();
  let importedSolos: SoloTranscription[] = readJsonStorage<SoloTranscription[]>(SOLO_IMPORT_KEY, []);
  let soloProgress: Record<string, PhraseProgress> = readJsonStorage<Record<string, PhraseProgress>>(SOLO_PROGRESS_KEY, {});
  let reviews: Record<string, ReviewState> = readJsonStorage<Record<string, ReviewState>>(SESSION_REVIEWS_KEY, {});
  let sessionMinutes = 20;
  let sessionBlocks: SessionBlock[] = [];
  let sessionIndex = 0;
  let sessionRemaining = 0;
  let sessionRunning = false;
  let sessionTimer: number | undefined;
  let activeSoloId = DEMO_TRANSCRIPTIONS[0]?.id ?? "";
  let activePhraseId = DEMO_TRANSCRIPTIONS[0]?.phrases[0]?.id ?? "";
  let importStatus = "";
  let activePlayer: PhrasePlayerHandle | null = null;
  let playingPhraseId = "";
  let phraseLoop = true;
  let phraseClick = true;
  let phraseChords = true;
  let phraseCallResp = false;
  let phraseTranspose = 0;
  let rotateMode: "off" | "4th" | "half" = "off";
  let labRootPc = 0;
  let labModeId = "lydian-dom";
  let labPattern: ScalePatternKind = "guideTones";
  let labProgression: LabProgressionId = "cadence";
  let labBpm = 104;
  let challengeIdx = 0;
  let fusionFlavor: FusionFlavor = "siding";
  let fusionProg: FusionProgressionId = "neo-soul";
  let fusionSeed = 1;
  let fusionOctave = 0;
  let songTransPattern: TransitionPatternKind = "guide-tones";
  let expandedSongTransId = "";

  function stopSessionTimer() {
    sessionRunning = false;
    if (sessionTimer !== undefined) {
      window.clearInterval(sessionTimer);
      sessionTimer = undefined;
    }
  }

  function startSessionTimer() {
    if (sessionBlocks.length === 0) return;
    stopSessionTimer();
    sessionRunning = true;
    sessionTimer = window.setInterval(() => {
      if (!sessionRunning) return;
      sessionRemaining = Math.max(0, sessionRemaining - 1);
      const clock = container.querySelector<HTMLElement>(".session-clock");
      if (clock) clock.textContent = formatTimer(sessionRemaining);
      if (sessionRemaining === 0) {
        stopSessionTimer();
        render();
      }
    }, 1000);
  }

  function applyRating(blockId: string, rating: ReviewRating) {
    reviews[blockId] = rateReview(reviews[blockId], rating);
    writeJsonStorage(SESSION_REVIEWS_KEY, reviews);
    if (sessionIndex + 1 < sessionBlocks.length) {
      sessionIndex += 1;
      sessionRemaining = sessionBlocks[sessionIndex].durationSec;
    } else {
      stopSessionTimer();
    }
    render();
  }

  async function importSoloFile(file: File) {
    const lower = file.name.toLowerCase();
    const res =
      lower.endsWith(".mid") || lower.endsWith(".midi")
        ? parseMidiToTranscription(await file.arrayBuffer(), file.name)
        : parseTranscriptionJson(await file.text());
    if (!res.ok) {
      importStatus = `Import failed: ${res.error}`;
      render();
      return;
    }
    importedSolos = [res.data, ...importedSolos.filter((s) => s.id !== res.data.id)];
    writeJsonStorage(SOLO_IMPORT_KEY, importedSolos);
    activeSoloId = res.data.id;
    activePhraseId = res.data.phrases[0]?.id ?? "";
    importStatus = `Imported “${res.data.title}” (${res.data.phrases.length} chunks, ${res.data.bpm} BPM).`;
    render();
  }

  function highlightPlayingBar(barNum: number | null) {
    container.querySelectorAll<HTMLElement>(".phrase-bar-svg").forEach((box) => {
      box.classList.toggle("is-playing", barNum !== null && box.dataset.bar === String(barNum));
    });
  }

  function stopPreview() {
    highlightPlayingBar(null);
    if (activePlayer) {
      const p = activePlayer;
      activePlayer = null;
      playingPhraseId = "";
      p.stop();
    }
  }

  const allSolos = (): SoloTranscription[] => [...DEMO_TRANSCRIPTIONS, ...importedSolos];

  function saveProgress() {
    writeJsonStorage(SOLO_PROGRESS_KEY, soloProgress);
  }

  function updatePhrase(phraseId: string, patch: Partial<PhraseProgress>) {
    const prev = soloProgress[phraseId] ?? defaultProgress();
    soloProgress[phraseId] = { ...prev, ...patch, lastPracticed: Date.now() };
    saveProgress();
  }

  function makeInstBar(): HTMLElement {
    const instBar = el("div", "solo-inst-bar lab-row");
    instBar.append(el("span", "hint solo-ladder-label", "TAB:"));
    for (const m of INSTRUMENT_MODES) {
      const btn = el("button", "phub-chip", m.short);
      btn.type = "button";
      btn.title = m.label;
      btn.setAttribute("aria-pressed", String(instMode === m.id));
      btn.addEventListener("click", () => {
        instMode = m.id;
        writeJsonStorage(SOLO_INST_KEY, instMode);
        render();
      });
      instBar.append(btn);
    }
    return instBar;
  }

  function openFormWithBand(
    title: string,
    form: string[][],
    key: string,
    bpm: number,
    style = "Swing",
    phrase?: SoloPhrase,
    saxFlavor = false,
  ) {
    stopPreview();
    cb.openAndLoop(
      {
        id: `drill:${title}`,
        title,
        form,
        style,
        key,
        ...(phrase ? { soloist: soloistForInst(instMode, saxFlavor) } : {}),
        piece: makeCompletePiece(title, form, style, key, bpm, phrase ? phrasesToMelody([phrase], 0) : undefined),
      },
      1,
      form.length,
    );
  }

  function savePhraseAsSolo(phrase: SoloPhrase, form: string[][], artist: string, key: string, bpm: number, style = "Funk") {
    const saved: SoloTranscription = {
      id: phrase.id,
      title: phrase.title,
      artist,
      instrument: "Bass 6 / Guitar",
      style,
      bpm,
      key,
      source: "import",
      license: "Generated / Original",
      form,
      phrases: [phrase],
    };
    importedSolos = [saved, ...importedSolos.filter((s) => s.id !== saved.id)];
    writeJsonStorage(SOLO_IMPORT_KEY, importedSolos);
    render();
  }

  function renderSolosTab(body: HTMLElement) {
    const solos = allSolos();
    const activeSolo = solos.find((s) => s.id === activeSoloId) ?? solos[0];
    if (activeSolo) {
      activeSoloId = activeSolo.id;
      if (!activeSolo.phrases.some((p) => p.id === activePhraseId)) {
        activePhraseId = activeSolo.phrases[0]?.id ?? "";
      }
    }

    const toolbar = el("div", "solo-toolbar");
    const instBar = makeInstBar();
    instBar.classList.remove("lab-row");

    const importLabel = el("label", "solo-import-btn", "Import WJD / MIDI / JSON");
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".json,.mid,.midi,application/json,audio/midi";
    fileInput.hidden = true;
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      void importSoloFile(file);
    });
    importLabel.append(fileInput);
    toolbar.append(instBar, importLabel);
    toolbar.addEventListener("dragover", (e) => {
      e.preventDefault();
      toolbar.classList.add("is-dragover");
    });
    toolbar.addEventListener("dragleave", () => toolbar.classList.remove("is-dragover"));
    toolbar.addEventListener("drop", (e) => {
      e.preventDefault();
      toolbar.classList.remove("is-dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) void importSoloFile(file);
    });
    body.append(toolbar);

    if (importStatus) {
      body.append(el("p", "hint solo-status", importStatus));
    } else {
      body.append(el("p", "hint solo-status", "Drop any .mid or WJD JSON file (ODbL, via scripts/export_wjd.py)."));
    }

    const lickFold = document.createElement("details");
    lickFold.className = "solo-lick-fold";
    const lickSum = el("summary", "", "Quick lick from text (e.g. F3:0.5 Ab3:0.5 Bb3:1 r:0.5 C4:1)");
    const lickRow = el("div", "solo-lick-row");
    const lickTitle = document.createElement("input");
    lickTitle.type = "text";
    lickTitle.placeholder = "Title (e.g. F minor lick)";
    const lickInput = document.createElement("input");
    lickInput.type = "text";
    lickInput.placeholder = "F3:0.5 Ab3:0.5 Bb3:1 r:0.5 C4:1";
    const lickAdd = el("button", "practice-loop-btn", "Add lick");
    lickAdd.type = "button";
    lickAdd.addEventListener("click", () => {
      const res = parseLickText(lickInput.value, lickTitle.value || "Quick Lick", 112);
      if (!res.ok) {
        importStatus = res.error;
        render();
        return;
      }
      importedSolos = [res.data, ...importedSolos.filter((s) => s.id !== res.data.id)];
      writeJsonStorage(SOLO_IMPORT_KEY, importedSolos);
      activeSoloId = res.data.id;
      activePhraseId = res.data.phrases[0]?.id ?? "";
      importStatus = `Added lick “${res.data.title}”.`;
      render();
    });
    lickRow.append(lickTitle, lickInput, lickAdd);
    lickFold.append(lickSum, lickRow);
    body.append(lickFold);

    const nextUp = nextPracticePhrase(solos, soloProgress);
    if (nextUp) {
      const totalChunks = solos.reduce((acc, s) => acc + s.phrases.length, 0);
      const learnedChunks = solos.reduce((acc, s) => acc + s.phrases.filter((p) => soloProgress[p.id]?.status === "learned").length, 0);
      const sessionCard = el("div", "solo-session-card");
      const targetBpm = Math.round((nextUp.transcription.bpm * nextUp.state.tempoPct) / 100);
      const info = el("div", "solo-session-info");
      info.append(
        el("span", "practice-badge", "Next in session"),
        el("strong", "", `${nextUp.transcription.title} — ${nextUp.phrase.title}`),
        el("span", "hint", `${nextUp.state.status} · target ${nextUp.state.tempoPct}% (${targetBpm} BPM) · ${learnedChunks}/${totalChunks} learned`),
      );
      const goBtn = el("button", "practice-loop-btn", "Open chunk");
      goBtn.type = "button";
      goBtn.addEventListener("click", () => {
        activeSoloId = nextUp.transcription.id;
        activePhraseId = nextUp.phrase.id;
        render();
      });
      sessionCard.append(info, goBtn);
      body.append(sessionCard);
    }

    const soloBar = el("div", "phub-sources");
    for (const s of solos) {
      const done = s.phrases.filter((p) => soloProgress[p.id]?.status === "learned").length;
      const chip = el("button", "phub-chip", `${s.title} (${done}/${s.phrases.length})`);
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(s.id === activeSoloId));
      chip.addEventListener("click", () => {
        stopPreview();
        activeSoloId = s.id;
        activePhraseId = s.phrases[0]?.id ?? "";
        render();
      });
      soloBar.append(chip);
    }
    body.append(soloBar);

    if (!activeSolo) return;

    const meta = el("div", "solo-meta");
    meta.append(
      el("strong", "", activeSolo.title),
      el("span", "hint", `${activeSolo.artist} · ${activeSolo.key} · ${activeSolo.bpm} BPM · ${activeSolo.license}`),
    );
    if (activeSolo.source !== "demo") {
      const del = el("button", "solo-del-btn", "Remove import");
      del.type = "button";
      del.addEventListener("click", () => {
        stopPreview();
        importedSolos = importedSolos.filter((s) => s.id !== activeSolo.id);
        writeJsonStorage(SOLO_IMPORT_KEY, importedSolos);
        activeSoloId = DEMO_TRANSCRIPTIONS[0]?.id ?? "";
        importStatus = "";
        render();
      });
      meta.append(del);
    }
    body.append(meta);

    const list = el("div", "solo-chunk-list");
    for (const phrase of activeSolo.phrases) {
      const st = soloProgress[phrase.id] ?? defaultProgress();
      const isActive = phrase.id === activePhraseId;
      const targetBpm = Math.round((activeSolo.bpm * st.tempoPct) / 100);
      const card = el("div", isActive ? "solo-chunk is-active" : "solo-chunk");

      const top = el("div", "solo-chunk-head");
      const titleBtn = el("button", "solo-chunk-toggle", phrase.title);
      titleBtn.type = "button";
      titleBtn.addEventListener("click", () => {
        stopPreview();
        activePhraseId = phrase.id;
        render();
      });
      const badge = el("span", `solo-status-badge status-${st.status}`, st.status);
      const tempoTxt = el("span", "practice-bars", `${st.tempoPct}% · ${targetBpm} BPM`);
      top.append(titleBtn, badge, tempoTxt);

      const activeViewPhrase = isActive ? transposePhrase(phrase, phraseTranspose) : phrase;
      const chordsRow = el("div", "practice-guide", `Changes: ${activeViewPhrase.chords.map(prettyBarChords).join(" → ")}`);
      card.append(top, chordsRow);
      if (phrase.focus) card.append(el("div", "solo-focus", phrase.focus));

      if (isActive) {
        card.append(phraseStaff(activeViewPhrase, instMode));

        const ladderRow = el("div", "solo-ladder");
        ladderRow.append(el("span", "hint solo-ladder-label", "Tempo:"));
        for (const pct of [60, 70, 80, 90, 100]) {
          const chip = el("button", "solo-tempo-chip", `${pct}%`);
          chip.type = "button";
          chip.setAttribute("aria-pressed", String(st.tempoPct === pct));
          chip.title = `${Math.round((activeSolo.bpm * pct) / 100)} BPM`;
          chip.addEventListener("click", () => {
            stopPreview();
            updatePhrase(phrase.id, { tempoPct: pct });
            render();
          });
          ladderRow.append(chip);
        }

        const keySep = el("span", "hint solo-ladder-label solo-key-label", `Key ${phraseTranspose === 0 ? "orig" : `${phraseTranspose > 0 ? "+" : ""}${phraseTranspose} st`}:`);
        ladderRow.append(keySep);
        for (const [label, delta, title] of [
          ["−1", -1, "Down half-step"],
          ["+1", 1, "Up half-step"],
          ["+4th", 5, "Up a fourth (circle of fourths)"],
        ] as const) {
          const kBtn = el("button", "solo-tempo-chip", label);
          kBtn.type = "button";
          kBtn.title = title;
          kBtn.addEventListener("click", () => {
            stopPreview();
            phraseTranspose = ((phraseTranspose + delta + 18) % 24) - 12;
            render();
          });
          ladderRow.append(kBtn);
        }
        if (phraseTranspose !== 0) {
          const rst = el("button", "solo-tempo-chip", "0");
          rst.type = "button";
          rst.title = "Reset to original key";
          rst.addEventListener("click", () => {
            stopPreview();
            phraseTranspose = 0;
            render();
          });
          ladderRow.append(rst);
        }
        card.append(ladderRow);

        const actions = el("div", "solo-actions");

        const isPlaying = playingPhraseId === phrase.id;
        const playBtn = el("button", "solo-play-btn", isPlaying ? "■ Stop line" : "▶ Listen");
        playBtn.type = "button";
        playBtn.setAttribute("aria-pressed", String(isPlaying));
        const startPhrasePlayback = () => {
          const viewNow = transposePhrase(phrase, phraseTranspose);
          playingPhraseId = phrase.id;
          activePlayer = playPhrasePreview(viewNow, {
            bpm: activeSolo.bpm,
            tempoPct: st.tempoPct,
            loop: phraseLoop,
            click: phraseClick,
            chords: phraseChords,
            callResponse: phraseCallResp,
            onBar: highlightPlayingBar,
            onCycleEnd: () => {
              if (rotateMode === "off") return false;
              const delta = rotateMode === "4th" ? 5 : 1;
              phraseTranspose = ((phraseTranspose + delta + 18) % 24) - 12;
              window.setTimeout(() => {
                render();
                startPhrasePlayback();
              }, 0);
              return true;
            },
            onStop: () => {
              highlightPlayingBar(null);
              if (playingPhraseId === phrase.id) {
                playingPhraseId = "";
                activePlayer = null;
                render();
              }
            },
          });
        };
        playBtn.addEventListener("click", () => {
          if (playingPhraseId === phrase.id) {
            stopPreview();
            render();
            return;
          }
          stopPreview();
          startPhrasePlayback();
          render();
        });

        const loopToggle = el("button", "solo-opt-btn", phraseLoop ? "↻ Loop on" : "↻ Loop off");
        loopToggle.type = "button";
        loopToggle.setAttribute("aria-pressed", String(phraseLoop));
        loopToggle.addEventListener("click", () => {
          phraseLoop = !phraseLoop;
          if (playingPhraseId === phrase.id) stopPreview();
          render();
        });

        const chordsToggle = el("button", "solo-opt-btn", phraseChords ? "Chords on" : "Chords off");
        chordsToggle.type = "button";
        chordsToggle.title = "Play warm guide-tone chord voicings underneath the line";
        chordsToggle.setAttribute("aria-pressed", String(phraseChords));
        chordsToggle.addEventListener("click", () => {
          phraseChords = !phraseChords;
          if (playingPhraseId === phrase.id) stopPreview();
          render();
        });

        const rotateLabel = rotateMode === "off" ? "12-key: off" : rotateMode === "4th" ? "12-key: +4th" : "12-key: +1";
        const rotateBtn = el("button", "solo-opt-btn", rotateLabel);
        rotateBtn.type = "button";
        rotateBtn.title = "Auto-transpose up a fourth or half-step on each loop repeat";
        rotateBtn.setAttribute("aria-pressed", String(rotateMode !== "off"));
        rotateBtn.addEventListener("click", () => {
          rotateMode = rotateMode === "off" ? "4th" : rotateMode === "4th" ? "half" : "off";
          if (rotateMode !== "off") phraseLoop = true;
          render();
        });

        const clickToggle = el("button", "solo-opt-btn", phraseClick ? "Click on" : "Click off");
        clickToggle.type = "button";
        clickToggle.setAttribute("aria-pressed", String(phraseClick));
        clickToggle.addEventListener("click", () => {
          phraseClick = !phraseClick;
          if (playingPhraseId === phrase.id) stopPreview();
          render();
        });

        const callRespBtn = el("button", "solo-opt-btn", phraseCallResp ? "Call & Resp on" : "Call & Resp");
        callRespBtn.type = "button";
        callRespBtn.title = "Plays the phrase, then leaves equal bars of chords + click for your answer";
        callRespBtn.setAttribute("aria-pressed", String(phraseCallResp));
        callRespBtn.addEventListener("click", () => {
          phraseCallResp = !phraseCallResp;
          if (playingPhraseId === phrase.id) stopPreview();
          render();
        });

        const loopBtn = el("button", "practice-loop-btn", "Play with band");
        loopBtn.type = "button";
        loopBtn.disabled = activeSolo.form.length === 0;
        loopBtn.title = "Loads the solo line as the Melody track inside the full jazz band (with Mute/Solo in Mixer)";
        loopBtn.addEventListener("click", () => {
          stopPreview();
          updatePhrase(phrase.id, { status: st.status === "new" ? "learning" : st.status, loopsDone: st.loopsDone + 1 });
          const melody = soloToMelody(activeSolo, phraseTranspose);
          cb.openAndLoop(
            {
              id: activeSolo.id,
              title: activeSolo.title,
              form: activeSolo.form,
              style: activeSolo.style,
              key: activeSolo.key,
              soloist: soloistForInst(instMode, /sax/i.test(activeSolo.instrument)),
              piece: makeCompletePiece(activeSolo.title, activeSolo.form, activeSolo.style, activeSolo.key, targetBpm, melody),
            },
            phrase.barStart,
            phrase.barEnd,
          );
        });

        const ladderBtn = el("button", "", st.tempoPct >= 100 ? "Reset 60%" : `Tempo → ${nextTempoStep(st.tempoPct)}%`);
        ladderBtn.type = "button";
        ladderBtn.addEventListener("click", () => {
          stopPreview();
          updatePhrase(phrase.id, { tempoPct: st.tempoPct >= 100 ? 60 : nextTempoStep(st.tempoPct) });
          render();
        });

        const learnBtn = el("button", "", st.status === "learning" ? "✓ Learning" : "Mark learning");
        learnBtn.type = "button";
        learnBtn.addEventListener("click", () => {
          updatePhrase(phrase.id, { status: "learning" });
          render();
        });

        const doneBtn = el("button", "", st.status === "learned" ? "★ Learned" : "Mark learned");
        doneBtn.type = "button";
        doneBtn.addEventListener("click", () => {
          updatePhrase(phrase.id, { status: st.status === "learned" ? "learning" : "learned" });
          render();
        });

        const studyRow = el("div", "solo-actions solo-actions-secondary");
        actions.append(playBtn, loopToggle, chordsToggle, callRespBtn, clickToggle, loopBtn);
        studyRow.append(rotateBtn, ladderBtn, learnBtn, doneBtn);
        card.append(actions, studyRow);
      }

      list.append(card);
    }
    body.append(list);
  }

  function itemsForSource(setlists: Setlists, library: Piece[], favs: Set<string>): PracticeSourceItem[] {
    const byTitle = new Map(library.map((p) => [p.title, p]));
    const wrapOwn = (p: Piece): PracticeSourceItem => ({
      id: `my:${p.title}`,
      title: p.title,
      form: parseChart(p.chart),
      style: p.style,
      key: p.key,
      piece: p,
    });
    const builtIns = cb.getBuiltIns();
    const all = [...builtIns, ...library.map(wrapOwn)];

    if (source === "favorites") return all.filter((item) => favs.has(item.id) || favs.has(item.title));
    if (source === "built-in") return builtIns;
    if (source === "all") return all;
    if (source.startsWith("set:")) {
      const name = source.slice(4);
      const titles = setlists[name] ?? [];
      return titles.flatMap((t) => {
        const p = byTitle.get(t);
        return p ? [wrapOwn(p)] : [];
      });
    }
    return [];
  }

  function render() {
    const library = cb.getLibrary();
    const setlists = cb.getSetlists();
    const favs = cb.getFavorites();
    const setlistNames = Object.keys(setlists).sort();

    if (source.startsWith("set:") && !setlists[source.slice(4)]) source = "favorites";
    const items = itemsForSource(setlists, library, favs);

    const sourceBar = el("div", "phub-sources");
    const addSource = (id: string, label: string, count?: number) => {
      const btn = el("button", "phub-chip", count !== undefined ? `${label} (${count})` : label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(source === id));
      btn.addEventListener("click", () => {
        stopPreview();
        source = id;
        render();
      });
      sourceBar.append(btn);
    };
    const realFavCount = [...cb.getBuiltIns(), ...library.map((p) => ({ id: `my:${p.title}`, title: p.title }))].filter(
      (i) => favs.has(i.id) || favs.has(i.title),
    ).length;
    addSource("favorites", "★ Favorites", realFavCount);
    for (const name of setlistNames) addSource(`set:${name}`, name, setlists[name]?.length ?? 0);
    addSource("built-in", "Built-in", cb.getBuiltIns().length);
    if (library.length > 0) addSource("all", "All library", library.length + cb.getBuiltIns().length);

    const transList: { item: PracticeSourceItem; tr: ReturnType<typeof extractTransitions>[number] }[] = [];
    const scaleAgg = new Map<
      string,
      { symbol: string; scaleName: string; notes: string[]; guideTones: [string, string]; count: number; songs: number; first: { item: PracticeSourceItem; bar: number } }
    >();

    for (const item of items) {
      for (const tr of extractTransitions(item.form, 4)) transList.push({ item, tr });
      for (const sc of extractPieceScales(item.form, 6)) {
        const key = `${sc.symbol}:${sc.scaleName}`;
        const prev = scaleAgg.get(key);
        if (prev) {
          prev.count += sc.count;
          prev.songs += 1;
        } else {
          scaleAgg.set(key, {
            symbol: sc.symbol,
            scaleName: sc.scaleName,
            notes: sc.notes,
            guideTones: sc.guideTones,
            count: sc.count,
            songs: 1,
            first: { item, bar: sc.firstBar },
          });
        }
      }
    }
    const sortedScales = [...scaleAgg.values()].sort((a, b) => b.songs - a.songs || b.count - a.count);

    const stats = el("div", "phub-stats");
    const currId = cb.getCurrentId();
    const currFav = favs.has(currId);
    const favCurrent = el("button", "phub-star-btn", currFav ? "★ Favorited current" : "☆ Favorite current");
    favCurrent.type = "button";
    favCurrent.setAttribute("aria-pressed", String(currFav));
    favCurrent.addEventListener("click", () => {
      cb.toggleFavorite(currId);
      render();
    });
    stats.append(
      favCurrent,
      el("span", "hint", `${items.length} pieces · ${transList.length} transitions · ${sortedScales.length} scales`),
    );

    const tabs = el("div", "phub-tabs");
    tabs.setAttribute("role", "tablist");
    const isSongsTab = drill === "transitions" || drill === "scales" || drill === "pieces";
    const mainTabs: [HubDrill, string][] = [
      ["session", "Today"],
      ["lab", "Scales & Fusion"],
      ["solos", "Solos & TABs"],
      ["transitions", "From Songs"],
    ];
    for (const [id, label] of mainTabs) {
      const selected = id === "transitions" ? isSongsTab : drill === id;
      const b = el("button", "phub-tab", label);
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(selected));
      b.addEventListener("click", () => {
        stopPreview();
        drill = id;
        render();
      });
      tabs.append(b);
    }

    let songsSubBar: HTMLElement | null = null;
    if (isSongsTab) {
      songsSubBar = el("div", "phub-subtabs");
      for (const [id, label] of [
        ["transitions", `Transitions (${transList.length})`],
        ["scales", `Scales (${sortedScales.length})`],
        ["pieces", `Songs (${items.length})`],
      ] as const) {
        const sb = el("button", "phub-chip", label);
        sb.type = "button";
        sb.setAttribute("aria-pressed", String(drill === id));
        sb.addEventListener("click", () => {
          stopPreview();
          drill = id;
          render();
        });
        songsSubBar.append(sb);
      }
    }

    const body = el("div", "phub-body");

    function buildPlayControls(
      phrase: SoloPhrase,
      form: string[][],
      key: string,
      artist: string,
      bandStyle = "Swing",
      saxFlavor = false,
    ): HTMLElement {
      const row1 = el("div", "solo-actions");
      const isPlaying = playingPhraseId === phrase.id;
      const playBtn = el("button", "solo-play-btn", isPlaying ? "■ Stop" : `▶ Listen (${labBpm} BPM)`);
      playBtn.type = "button";
      playBtn.setAttribute("aria-pressed", String(isPlaying));
      playBtn.addEventListener("click", () => {
        if (playingPhraseId === phrase.id) {
          stopPreview();
          render();
          return;
        }
        stopPreview();
        playingPhraseId = phrase.id;
        activePlayer = playPhrasePreview(phrase, {
          bpm: labBpm,
          tempoPct: 100,
          loop: phraseLoop,
          click: phraseClick,
          chords: phraseChords,
          callResponse: phraseCallResp,
          onBar: highlightPlayingBar,
          onStop: () => {
            highlightPlayingBar(null);
            if (playingPhraseId === phrase.id) {
              playingPhraseId = "";
              activePlayer = null;
              render();
            }
          },
        });
        render();
      });

      const chordsBtn = el("button", "solo-opt-btn", phraseChords ? "Chords on" : "Chords off");
      chordsBtn.type = "button";
      chordsBtn.title = "Hear voice-led chord transitions underneath the line";
      chordsBtn.setAttribute("aria-pressed", String(phraseChords));
      chordsBtn.addEventListener("click", () => {
        phraseChords = !phraseChords;
        if (playingPhraseId === phrase.id) stopPreview();
        render();
      });

      const callRespBtn = el("button", "solo-opt-btn", phraseCallResp ? "Call & Resp on" : "Call & Resp");
      callRespBtn.type = "button";
      callRespBtn.title = "Plays the phrase, then leaves equal bars of chords + click for your answer";
      callRespBtn.setAttribute("aria-pressed", String(phraseCallResp));
      callRespBtn.addEventListener("click", () => {
        phraseCallResp = !phraseCallResp;
        if (playingPhraseId === phrase.id) stopPreview();
        render();
      });

      const slowBtn = el("button", "solo-opt-btn", `${labBpm} BPM`);
      slowBtn.type = "button";
      slowBtn.title = "Cycle tempo: 80 → 104 → 128 BPM";
      slowBtn.addEventListener("click", () => {
        stopPreview();
        labBpm = labBpm === 80 ? 104 : labBpm === 104 ? 128 : 80;
        render();
      });

      const next4th = el("button", "solo-opt-btn", "Key +4th");
      next4th.type = "button";
      next4th.addEventListener("click", () => {
        stopPreview();
        labRootPc = (labRootPc + 5) % 12;
        render();
      });

      const bandLoopBtn = el("button", "solo-opt-btn", "Loop chords in Play");
      bandLoopBtn.type = "button";
      bandLoopBtn.title = "Loop these chord changes in Play so you can improvise freely";
      bandLoopBtn.addEventListener("click", () => openFormWithBand(phrase.title, form, key, labBpm, bandStyle));

      const bandMelodyBtn = el("button", "practice-loop-btn", "Play line + Band");
      bandMelodyBtn.type = "button";
      bandMelodyBtn.title = "Play this voice-led line as Melody over the full rhythm section";
      bandMelodyBtn.addEventListener("click", () => openFormWithBand(phrase.title, form, key, labBpm, bandStyle, phrase, saxFlavor));

      const alreadySaved = importedSolos.some((s) => s.id === phrase.id);
      const saveBtn = el("button", "solo-opt-btn", alreadySaved ? "★ Saved" : "☆ Save to Solos");
      saveBtn.type = "button";
      saveBtn.disabled = alreadySaved;
      saveBtn.addEventListener("click", () => savePhraseAsSolo(phrase, form, artist, key, labBpm, bandStyle));

      row1.append(playBtn, chordsBtn, callRespBtn, slowBtn, next4th, bandLoopBtn, bandMelodyBtn, saveBtn);
      return row1;
    }

    function renderSessionTab() {
      const lengthRow = el("div", "session-length-row");
      lengthRow.append(el("span", "hint", "Session length:"));
      for (const mins of [10, 20, 30]) {
        const btn = el("button", "phub-chip", `${mins} min`);
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(sessionMinutes === mins));
        btn.addEventListener("click", () => {
          stopSessionTimer();
          sessionMinutes = mins;
          sessionBlocks = [];
          render();
        });
        lengthRow.append(btn);
      }
      const regen = el("button", "solo-opt-btn", "Build plan");
      regen.type = "button";
      regen.addEventListener("click", () => {
        stopSessionTimer();
        sessionBlocks = [];
        render();
      });
      lengthRow.append(regen);
      body.append(lengthRow);

      if (sessionBlocks.length === 0) {
        sessionBlocks = buildSessionPlan({
          minutes: sessionMinutes,
          scales: sortedScales.map((sc) => ({
            id: `scale:${sc.symbol}:${sc.scaleName}`,
            title: `${prettyChord(sc.symbol)} (${sc.scaleName})`,
            detail: `${sc.notes.join(" · ")} — guide ${sc.guideTones[0]}/${sc.guideTones[1]}`,
            pieceId: sc.first.item.id,
            bar: sc.first.bar,
          })),
          transitions: transList.map(({ item, tr }) => ({
            id: `trans:${item.id}:${tr.label}`,
            title: tr.chords.map(prettyChord).join(" → "),
            detail: `${item.title} · 3/7: ${tr.guideLine}`,
            pieceId: item.id,
            fromBar: tr.fromBar,
            toBar: tr.toBar,
          })),
          solos: allSolos(),
          reviews,
        });
        sessionIndex = 0;
        sessionRemaining = sessionBlocks[0]?.durationSec ?? 0;
      }

      const active = sessionBlocks[sessionIndex];
      if (active) {
        const hero = el("div", "session-hero");
        const top = el("div", "session-hero-top");
        top.append(
          el("span", "practice-badge", `${active.kind} · ${sessionIndex + 1}/${sessionBlocks.length}`),
          el("span", "practice-bars", active.dueLabel),
          el("span", "session-clock", formatTimer(sessionRemaining)),
        );
        hero.append(top, el("strong", "session-hero-title", active.title), el("div", "hint", active.detail));

        const ctrl = el("div", "solo-actions");
        const startPause = el("button", "solo-play-btn", sessionRunning ? "⏸ Pause" : "▶ Start timer");
        startPause.type = "button";
        startPause.setAttribute("aria-pressed", String(sessionRunning));
        startPause.addEventListener("click", () => {
          if (sessionRunning) stopSessionTimer();
          else startSessionTimer();
          render();
        });
        ctrl.append(startPause);

        if (active.soloId && active.phraseId) {
          const openBtn = el("button", "practice-loop-btn", "Open Solo TAB");
          openBtn.type = "button";
          openBtn.addEventListener("click", () => {
            activeSoloId = active.soloId!;
            activePhraseId = active.phraseId!;
            drill = "solos";
            render();
          });
          ctrl.append(openBtn);
        } else if (active.pieceId) {
          const found = items.find((i) => i.id === active.pieceId);
          if (found) {
            const openBtn = el("button", "practice-loop-btn", "Open Transition TAB");
            openBtn.type = "button";
            openBtn.addEventListener("click", () => {
              if (active.kind === "transition" && active.fromBar !== undefined && active.toBar !== undefined) {
                expandedSongTransId = `${found.id}:${active.fromBar}-${active.toBar}`;
                drill = "transitions";
                render();
              } else {
                cb.openAndLoop(found, active.fromBar, active.toBar);
              }
            });
            ctrl.append(openBtn);
          }
        }

        const rateRow = el("div", "session-rate-row");
        rateRow.append(el("span", "hint", "Mark & schedule next review:"));
        for (const [rating, label] of [
          ["again", "Again (10m)"],
          ["good", "Good"],
          ["easy", "Easy"],
        ] as const) {
          const rb = el("button", `session-rate-btn rate-${rating}`, label);
          rb.type = "button";
          rb.addEventListener("click", () => applyRating(active.id, rating));
          rateRow.append(rb);
        }
        hero.append(ctrl, rateRow);
        body.append(hero);
      }

      const queue = el("div", "session-queue");
      sessionBlocks.forEach((b, idx) => {
        const row = el("div", idx === sessionIndex ? "session-row is-active" : "session-row");
        row.addEventListener("click", () => {
          stopSessionTimer();
          sessionIndex = idx;
          sessionRemaining = b.durationSec;
          render();
        });
        row.append(
          el("span", "practice-badge", b.kind),
          el("span", "session-row-title", b.title),
          el("span", "practice-bars", `${formatTimer(b.durationSec)} · ${formatDueLabel(reviews[b.id])}`),
        );
        queue.append(row);
      });
      body.append(queue);
    }

    function renderLabTab() {
      const mode = MELODIC_MINOR_MODES.find((m) => m.id === labModeId) ?? MELODIC_MINOR_MODES[3];
      const info = describeMode(mode, labRootPc);
      const labForm = buildLabProgressionForm(mode, labRootPc, labProgression);
      const instBar = makeInstBar();

      const labSubBar = el("div", "phub-subtabs");
      for (const [id, label] of [
        ["modes", "Melodic Minor & Cadences"],
        ["challenge", "Improv Challenge"],
        ["fusion", "Sax-Fusion Gen"],
      ] as const) {
        const sb = el("button", "phub-chip", label);
        sb.type = "button";
        sb.setAttribute("aria-pressed", String(labSection === id));
        sb.addEventListener("click", () => {
          stopPreview();
          labSection = id;
          render();
        });
        labSubBar.append(sb);
      }

      const rootBar = el("div", "phub-sources");
      rootBar.append(el("span", "hint solo-ladder-label", "Key:"));
      PITCH_NAMES.forEach((name, pc) => {
        const btn = el("button", "solo-tempo-chip", name);
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(labRootPc === pc));
        btn.addEventListener("click", () => {
          stopPreview();
          labRootPc = pc;
          render();
        });
        rootBar.append(btn);
      });

      const progBar = el("div", "solo-ladder lab-row");
      progBar.append(el("span", "hint solo-ladder-label", "Changes:"));
      for (const pr of LAB_PROGRESSIONS) {
        const pb = el("button", "phub-chip", pr.label);
        pb.type = "button";
        pb.title = pr.desc;
        pb.setAttribute("aria-pressed", String(labProgression === pr.id));
        pb.addEventListener("click", () => {
          stopPreview();
          labProgression = pr.id;
          render();
        });
        progBar.append(pb);
      }

      const modeBar = el("div", "lab-mode-grid");
      for (const m of MELODIC_MINOR_MODES) {
        const btn = el("button", "lab-mode-card");
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(m.id === mode.id));
        btn.append(
          el("span", "practice-badge", `${m.degree} · ${m.chords}`),
          el("strong", "", m.name),
          el("span", "hint", m.parentHint),
        );
        btn.addEventListener("click", () => {
          stopPreview();
          labModeId = m.id;
          render();
        });
        modeBar.append(btn);
      }

      const patBar = el("div", "solo-ladder lab-row");
      patBar.append(el("span", "hint solo-ladder-label", "Connecting pattern:"));
      for (const p of SCALE_PATTERNS) {
        const btn = el("button", "phub-chip", p.label);
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(labPattern === p.id));
        btn.addEventListener("click", () => {
          stopPreview();
          labPattern = p.id;
          render();
        });
        patBar.append(btn);
      }

      const introText =
        labSection === "modes"
          ? "Voice-led Melodic Minor patterns across real chord transitions (instead of restarting from the root on every bar)."
          : labSection === "challenge"
            ? "Anti-scale constraints with sparse voice-led motifs resolving across chord changes."
            : "Generate 4-bar Neo-Soul / alto-sax fusion lines voice-led across real chord progressions.";

      const nodes: HTMLElement[] = [el("p", "hint", introText), labSubBar, instBar, rootBar];

      // Choose idiomatic band style: static/Lydian-Dom modal drills groove in Fusion/Funk, functional ii–V–I cadences swing!
      const labBandStyle = labProgression === "vamp" || (labProgression === "cadence" && mode.id === "lydian-dom") ? "Fusion" : "Swing";

      if (labSection === "modes") {
        const phrase = buildScaleExercise(mode, labRootPc, labPattern, labProgression);
        const card = el("div", "solo-chunk is-active lab-card");
        card.append(
          el("strong", "session-hero-title", phrase.title),
          el("div", "practice-chords", phrase.chords.map(prettyBarChords).join(" → ")),
          el("div", "practice-notes", `Mode notes (${info.rootName}): ${info.notes.join(" · ")}`),
          el("div", "practice-guide", `Parent: ${info.parentScale} · Triad Pair: ${info.triadPairLabel}`),
          el("div", "solo-focus", phrase.focus ?? mode.tip),
          phraseStaff(phrase, instMode),
          buildPlayControls(phrase, labForm, info.rootName, "Melodic Minor Lab", labBandStyle, false),
        );
        nodes.push(modeBar, progBar, patBar, card);
      } else if (labSection === "challenge") {
        const challenge = IMPROV_CHALLENGES[challengeIdx % IMPROV_CHALLENGES.length];
        const motif = buildChallengeMotif(challenge, mode, labRootPc, labProgression);
        const chalCard = el("div", "solo-chunk is-active lab-card");
        const chalHead = el("div", "chal-head");
        chalHead.append(el("span", "practice-badge", "Anti-scale Improv Challenge"), el("strong", "", challenge.title));
        const rollBtn = el("button", "solo-opt-btn", "Roll challenge");
        rollBtn.type = "button";
        rollBtn.addEventListener("click", () => {
          stopPreview();
          challengeIdx = (challengeIdx + 1) % IMPROV_CHALLENGES.length;
          render();
        });
        chalHead.append(rollBtn);

        const ruleChips = el("div", "chal-rules");
        for (const rule of challenge.rules) ruleChips.append(el("span", "chal-rule-chip", rule));

        chalCard.append(
          chalHead,
          el("div", "practice-chords", motif.chords.map(prettyBarChords).join(" → ")),
          ruleChips,
          el("div", "solo-focus", challenge.tip),
          phraseStaff(motif, instMode),
          buildPlayControls(motif, labForm, info.rootName, "Improv Challenge", labBandStyle, false),
        );
        nodes.push(modeBar, progBar, chalCard);
      } else {
        const fusionPhrase = generateFusionLine({
          rootPc: labRootPc,
          flavor: fusionFlavor,
          progression: fusionProg,
          seed: fusionSeed,
          octaveShift: fusionOctave,
        });
        const fusForm = fusionPhrase.chords.map((c) => splitBarChords(c));
        const fusCard = el("div", "solo-chunk is-active lab-card");
        const fusHead = el("div", "chal-head");
        fusHead.append(el("span", "practice-badge", "Sax-Fusion Generator (6-str ready)"), el("strong", "", fusionPhrase.title));
        const genBtn = el("button", "solo-opt-btn", "Generate new line");
        genBtn.type = "button";
        genBtn.addEventListener("click", () => {
          stopPreview();
          fusionSeed += 1;
          render();
        });
        fusHead.append(genBtn);

        const fusProgRow = el("div", "solo-ladder lab-row");
        fusProgRow.append(el("span", "hint solo-ladder-label", "Changes:"));
        for (const fp of FUSION_PROGRESSIONS) {
          const pb = el("button", "phub-chip", fp.label);
          pb.type = "button";
          pb.title = fp.desc;
          pb.setAttribute("aria-pressed", String(fusionProg === fp.id));
          pb.addEventListener("click", () => {
            stopPreview();
            fusionProg = fp.id;
            render();
          });
          fusProgRow.append(pb);
        }

        const flavorRow = el("div", "solo-ladder lab-row");
        flavorRow.append(el("span", "hint solo-ladder-label", "Style:"));
        for (const fl of FUSION_FLAVORS) {
          const fb = el("button", "phub-chip", fl.label);
          fb.type = "button";
          fb.title = fl.desc;
          fb.setAttribute("aria-pressed", String(fusionFlavor === fl.id));
          fb.addEventListener("click", () => {
            stopPreview();
            fusionFlavor = fl.id;
            render();
          });
          flavorRow.append(fb);
        }

        const octRow = el("div", "solo-ladder lab-row");
        octRow.append(el("span", "hint solo-ladder-label", "Register:"));
        for (const [val, label] of [
          [-12, "−12 (Bass)"],
          [0, "0 (Mid)"],
          [12, "+12 (Sax / High C)"],
        ] as const) {
          const ob = el("button", "solo-tempo-chip", label);
          ob.type = "button";
          ob.setAttribute("aria-pressed", String(fusionOctave === val));
          ob.addEventListener("click", () => {
            stopPreview();
            fusionOctave = val;
            render();
          });
          octRow.append(ob);
        }

        fusCard.append(
          fusHead,
          el("div", "practice-chords", fusionPhrase.chords.map(prettyBarChords).join(" → ")),
          el("div", "solo-focus", fusionPhrase.focus ?? ""),
          fusProgRow,
          flavorRow,
          octRow,
          phraseStaff(fusionPhrase, instMode),
          buildPlayControls(fusionPhrase, fusForm, PITCH_NAMES[labRootPc], "Fusion Generator", "Neo-Soul", true),
        );
        nodes.push(fusCard);
      }

      body.replaceChildren(...nodes);
    }

    if (drill === "session") {
      renderSessionTab();
    } else if (drill === "lab") {
      renderLabTab();
    } else if (drill === "solos") {
      renderSolosTab(body);
    } else if (items.length === 0) {
      const empty = el("div", "card phub-empty");
      empty.append(
        el("strong", "", source === "favorites" ? "No favorites yet" : "No pieces in this selection"),
        el("p", "hint", source === "favorites" ? "Tap “☆ Favorite current” above or pick “Built-in” / a playlist to generate scale & transition drills." : "Add pieces to this playlist in Library first."),
      );
      body.append(empty);
    } else if (drill === "transitions") {
      // Instrument + Connecting Pattern selector for all song chord transitions!
      const instBar = makeInstBar();
      const patBar = el("div", "solo-ladder lab-row");
      patBar.append(el("span", "hint solo-ladder-label", "Pattern:"));
      for (const p of TRANSITION_PATTERNS) {
        const pb = el("button", "phub-chip", p.label);
        pb.type = "button";
        pb.title = p.desc;
        pb.setAttribute("aria-pressed", String(songTransPattern === p.id));
        pb.addEventListener("click", () => {
          stopPreview();
          songTransPattern = p.id;
          render();
        });
        patBar.append(pb);
      }
      body.append(instBar, patBar);

      const grid = el("div", "practice-grid");
      for (const { item, tr } of transList.slice(0, 24)) {
        const transId = `${item.id}:${tr.fromBar}-${tr.toBar}:${tr.label}`;
        const isOpen = expandedSongTransId === transId || expandedSongTransId === `${item.id}:${tr.fromBar}-${tr.toBar}`;
        const card = el("div", isOpen ? "practice-card practice-card-wide" : "practice-card");
        const top = el("div", "practice-card-top");
        top.append(el("span", "practice-badge", tr.kind), el("span", "practice-bars", `${item.title} · ${tr.fromBar === tr.toBar ? `B${tr.fromBar}` : `B${tr.fromBar}–${tr.toBar}`}`));
        const chords = el("div", "practice-chords", tr.chords.map(prettyChord).join(" → "));
        const guide = el("div", "practice-guide", `3/7: ${tr.guideLine}`);

        const btnRow = el("div", "solo-actions");
        const loopBtn = el("button", "practice-loop-btn", "Loop in Play");
        loopBtn.type = "button";
        loopBtn.addEventListener("click", () => {
          stopPreview();
          cb.openAndLoop(item, tr.fromBar, tr.toBar);
        });
        const expandBtn = el("button", "solo-opt-btn", isOpen ? "Hide TAB" : "Pattern & TAB");
        expandBtn.type = "button";
        expandBtn.setAttribute("aria-pressed", String(isOpen));
        expandBtn.addEventListener("click", () => {
          stopPreview();
          expandedSongTransId = isOpen ? "" : transId;
          render();
        });
        btnRow.append(loopBtn, expandBtn);
        card.append(top, chords, guide, btnRow);

        if (isOpen) {
          const sliceForm = item.form.slice(Math.max(0, tr.fromBar - 1), Math.max(tr.fromBar, tr.toBar));
          const exPhrase = buildTransitionExercise({
            id: `songtr:${transId}:${songTransPattern}`,
            title: `${item.title} (B${tr.fromBar}–${tr.toBar}) — ${tr.chords.map(prettyChord).join(" → ")}`,
            form: sliceForm.length ? sliceForm : tr.chords.map((c) => [c]),
            pattern: songTransPattern,
            startBar: tr.fromBar,
          });

          const exActions = el("div", "solo-actions solo-actions-secondary");
          const isPlaying = playingPhraseId === exPhrase.id;
          const listenBtn = el("button", "solo-play-btn", isPlaying ? "■ Stop" : "▶ Listen (with chords)");
          listenBtn.type = "button";
          listenBtn.setAttribute("aria-pressed", String(isPlaying));
          listenBtn.addEventListener("click", () => {
            if (playingPhraseId === exPhrase.id) {
              stopPreview();
              render();
              return;
            }
            stopPreview();
            playingPhraseId = exPhrase.id;
            activePlayer = playPhrasePreview(exPhrase, {
              bpm: item.piece?.tempo ?? labBpm,
              tempoPct: 100,
              loop: phraseLoop,
              click: phraseClick,
              chords: phraseChords,
              callResponse: phraseCallResp,
              onBar: highlightPlayingBar,
              onStop: () => {
                highlightPlayingBar(null);
                if (playingPhraseId === exPhrase.id) {
                  playingPhraseId = "";
                  activePlayer = null;
                  render();
                }
              },
            });
            render();
          });

          const crBtn = el("button", "solo-opt-btn", phraseCallResp ? "Call & Resp on" : "Call & Resp");
          crBtn.type = "button";
          crBtn.setAttribute("aria-pressed", String(phraseCallResp));
          crBtn.addEventListener("click", () => {
            phraseCallResp = !phraseCallResp;
            if (playingPhraseId === exPhrase.id) stopPreview();
            render();
          });

          const playWithBandBtn = el("button", "practice-loop-btn", "Play line + Band");
          playWithBandBtn.type = "button";
          playWithBandBtn.title = "Opens the song, loops these bars, and plays this voice-led exercise as Melody";
          playWithBandBtn.addEventListener("click", () => {
            stopPreview();
            const chart = item.form.map((b) => b.join(" ")).join(" | ");
            const feel = inferFeelFromStyle(item.style, "swing");
            cb.openAndLoop(
              {
                ...item,
                soloist: soloistForInst(instMode),
                piece: {
                  ...(item.piece ?? {
                    title: item.title,
                    style: item.style ?? "Swing",
                    key: item.key ?? "C",
                    tempo: labBpm,
                    chart,
                    ending: item.form[0]?.[0] ?? "C",
                    feels: [feel, feel, feel],
                    hits: [],
                  }),
                  chart,
                  melody: phrasesToMelody([exPhrase], 0),
                },
              },
              tr.fromBar,
              tr.toBar,
            );
          });

          exActions.append(listenBtn, crBtn, playWithBandBtn);
          card.append(el("div", "solo-focus", exPhrase.focus ?? ""), phraseStaff(exPhrase, instMode), exActions);
        }

        grid.append(card);
      }
      body.append(grid);
    } else if (drill === "scales") {
      const grid = el("div", "practice-grid");
      for (const sc of sortedScales.slice(0, 24)) {
        const card = el("div", "practice-card");
        const top = el("div", "practice-card-top");
        top.append(el("strong", "", prettyChord(sc.symbol)), el("span", "practice-bars", `${sc.songs} ${sc.songs === 1 ? "song" : "songs"} · ${sc.count}×`));
        const name = el("div", "practice-scale-name", sc.scaleName);
        const notes = el("div", "practice-notes", sc.notes.join(" · "));
        const guide = el("div", "practice-guide", `Guide: ${sc.guideTones[0]} (3) · ${sc.guideTones[1]} (7) · e.g. ${sc.first.item.title}`);
        const btn = el("button", "practice-loop-btn", "Practice bar");
        btn.type = "button";
        btn.addEventListener("click", () => cb.openAndLoop(sc.first.item, sc.first.bar, sc.first.bar));
        card.append(top, name, notes, guide, btn);
        grid.append(card);
      }
      body.append(grid);
    } else {
      const grid = el("div", "practice-grid");
      for (const item of items) {
        const card = el("div", "practice-card");
        const top = el("div", "practice-card-top");
        const star = el("button", "phub-star-inline", favs.has(item.id) || favs.has(item.title) ? "★" : "☆");
        star.type = "button";
        star.title = "Toggle favorite";
        star.addEventListener("click", () => {
          cb.toggleFavorite(item.id);
          render();
        });
        top.append(el("strong", "", item.title), star);
        const meta = el("div", "practice-guide", [item.style, item.key, `${item.form.length} bars`].filter(Boolean).join(" · "));
        const btn = el("button", "practice-loop-btn", "Open");
        btn.type = "button";
        btn.addEventListener("click", () => cb.openAndLoop(item));
        card.append(top, meta, btn);
        grid.append(card);
      }
      body.append(grid);
    }

    const children: HTMLElement[] = [tabs];
    if (isSongsTab && songsSubBar) children.push(sourceBar, stats, songsSubBar);
    else if (drill === "session") children.push(sourceBar, stats);
    children.push(body);
    container.replaceChildren(...children);
  }

  return {
    render,
    reload() {
      importedSolos = readJsonStorage<SoloTranscription[]>(SOLO_IMPORT_KEY, []);
      soloProgress = readJsonStorage<Record<string, PhraseProgress>>(SOLO_PROGRESS_KEY, {});
      reviews = readJsonStorage<Record<string, ReviewState>>(SESSION_REVIEWS_KEY, {});
      instMode = readSavedInst();
      sessionBlocks = [];
      render();
    },
  };
}
