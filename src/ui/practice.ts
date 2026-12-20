// Practice panel for the Play view: derives scale exercises and isolated
// chord-transition loops directly from the currently loaded piece.

import { FUSION_FLAVORS, generateFusionLine } from "../engine/fusionGen";
import type { FusionFlavor } from "../engine/fusionGen";
import { parseLickText } from "../engine/lickText";
import {
  buildChallengeMotif,
  buildScaleExercise,
  describeMode,
  IMPROV_CHALLENGES,
  MELODIC_MINOR_MODES,
  PITCH_NAMES,
  SCALE_PATTERNS,
} from "../engine/melodicMinor";
import type { ScalePatternKind } from "../engine/melodicMinor";
import { parseMidiToTranscription } from "../engine/midiImport";
import { extractPieceScales, extractTransitions } from "../engine/practice";
import { normalize, TICKS } from "../engine/score";
import type { BarEntry, Bars, Melody } from "../engine/score";
import { buildSessionPlan, formatDueLabel, formatTimer, rateReview } from "../engine/sessionPlan";
import type { ReviewRating, ReviewState, SessionBlock } from "../engine/sessionPlan";
import {
  DEMO_TRANSCRIPTIONS,
  INSTRUMENT_MODES,
  nextPracticePhrase,
  nextTempoStep,
  parseTranscriptionJson,
  transposePhrase,
} from "../engine/transcriptions";
import type { InstrumentTabMode, PhraseProgress, SoloTranscription } from "../engine/transcriptions";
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

export interface PracticeCallbacks {
  getForm: () => string[][];
  onLoopBars: (fromBar: number, toBar: number) => void;
  onClearLoop: () => void;
  isLooping: () => boolean;
}

export function createPracticePanel(container: HTMLElement, callbacks: PracticeCallbacks) {
  function render() {
    const form = callbacks.getForm();
    const transitions = extractTransitions(form, 8);
    const scales = extractPieceScales(form, 8);

    const head = el("div", "practice-head");
    head.append(el("span", "hint", "One-tap loops & chord-scale drills derived from this piece."));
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
    transSection.append(el("h3", "", "Chord transitions"));
    const transGrid = el("div", "practice-grid");
    for (const tr of transitions) {
      const card = el("div", "practice-card");
      const titleRow = el("div", "practice-card-top");
      titleRow.append(
        el("span", "practice-badge", tr.kind),
        el("span", "practice-bars", tr.fromBar === tr.toBar ? `Bar ${tr.fromBar}` : `Bars ${tr.fromBar}–${tr.toBar}`),
      );
      const chordLine = el("div", "practice-chords", tr.chords.map(prettyChord).join(" → "));
      const guideLine = el("div", "practice-guide", `3/7: ${tr.guideLine}`);
      const btn = el("button", "practice-loop-btn", "Loop");
      btn.type = "button";
      btn.addEventListener("click", () => {
        callbacks.onLoopBars(tr.fromBar, tr.toBar);
        render();
      });
      card.append(titleRow, chordLine, guideLine, btn);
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

const SOLO_IMPORT_KEY = "jazz-band-transcriptions";
const SOLO_PROGRESS_KEY = "jazz-band-solo-progress";
const SOLO_INST_KEY = "jazz-band-practice-inst";
const SESSION_REVIEWS_KEY = "jazz-band-session-reviews";

function defaultProgress(): PhraseProgress {
  return { status: "new", tempoPct: 60, loopsDone: 0, lastPracticed: 0 };
}

/** Converts a SoloTranscription's notes (optionally transposed) into a real engine `Melody`. */
function soloToMelody(solo: SoloTranscription, semitones = 0): Melody {
  const byBar = new Map<number, BarEntry[]>();
  for (const phrase of solo.phrases) {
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

export function createPracticeHub(container: HTMLElement, cb: PracticeHubCallbacks) {
  let source = "favorites";
  let drill: HubDrill = "lab";
  let labSection: LabSection = "modes";
  let instMode: InstrumentTabMode = (() => {
    const saved = readJsonStorage<string>(SOLO_INST_KEY, "guitar");
    return INSTRUMENT_MODES.some((m) => m.id === saved) ? (saved as InstrumentTabMode) : "guitar";
  })();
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
  let phraseCallResp = false;
  let phraseTranspose = 0;
  let rotateMode: "off" | "4th" | "half" = "off";
  let labRootPc = 0;
  let labModeId = "lydian-dom";
  let labPattern: ScalePatternKind = "triadPair";
  let labBpm = 104;
  let challengeIdx = 0;
  let fusionFlavor: FusionFlavor = "siding";
  let fusionSeed = 1;
  let fusionOctave = 0;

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

  function renderSolosTab(body: HTMLElement) {
    const solos = allSolos();
    const activeSolo = solos.find((s) => s.id === activeSoloId) ?? solos[0];
    if (activeSolo) {
      activeSoloId = activeSolo.id;
      if (!activeSolo.phrases.some((p) => p.id === activePhraseId)) {
        activePhraseId = activeSolo.phrases[0]?.id ?? "";
      }
    }

    // Instrument switcher + WJD/JSON import row
    const toolbar = el("div", "solo-toolbar");
    const instBar = el("div", "solo-inst-bar");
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

    // Collapsible Quick Lick text entry (stays out of the way until opened)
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

    // Planned session banner ("Next up")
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

    // Solo selector chips
    const soloBar = el("div", "phub-sources");
    for (const s of solos) {
      const done = s.phrases.filter((p) => soloProgress[p.id]?.status === "learned").length;
      const chip = el("button", "phub-chip", `${s.title} (${done}/${s.phrases.length})`);
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(s.id === activeSoloId));
      chip.addEventListener("click", () => {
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
        importedSolos = importedSolos.filter((s) => s.id !== activeSolo.id);
        writeJsonStorage(SOLO_IMPORT_KEY, importedSolos);
        activeSoloId = DEMO_TRANSCRIPTIONS[0]?.id ?? "";
        importStatus = "";
        render();
      });
      meta.append(del);
    }
    body.append(meta);

    // Chunk list (active chunk shows full VexFlow TAB/notation)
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
        activePhraseId = phrase.id;
        render();
      });
      const badge = el("span", `solo-status-badge status-${st.status}`, st.status);
      const tempoTxt = el("span", "practice-bars", `${st.tempoPct}% · ${targetBpm} BPM`);
      top.append(titleBtn, badge, tempoTxt);

      const activeViewPhrase = isActive ? transposePhrase(phrase, phraseTranspose) : phrase;
      const chordsRow = el("div", "practice-guide", `Changes: ${activeViewPhrase.chords.map((c) => prettyChord(c)).join(" | ")}`);
      card.append(top, chordsRow);
      if (phrase.focus) card.append(el("div", "solo-focus", phrase.focus));

      if (isActive) {
        card.append(phraseStaff(activeViewPhrase, instMode));

        // Direct tempo ladder chips (60% → 100%) + 12-key transpose controls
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
        const playBtn = el("button", "solo-play-btn", isPlaying ? "■ Stop line" : "▶ Listen line");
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
        callRespBtn.title = "Plays the phrase, then leaves equal bars of click-only space for your answer";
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
          const chart = activeSolo.form.map((bar) => bar.join(" ")).join(" | ");
          const melody = soloToMelody(activeSolo, phraseTranspose);
          cb.openAndLoop(
            {
              id: activeSolo.id,
              title: activeSolo.title,
              form: activeSolo.form,
              style: activeSolo.style,
              key: activeSolo.key,
              piece: {
                title: activeSolo.title,
                style: activeSolo.style,
                key: activeSolo.key,
                tempo: targetBpm,
                chart,
                melody,
              } as Piece,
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
        actions.append(playBtn, loopToggle, callRespBtn, clickToggle, loopBtn);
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

    // Auto-select a useful default if Favorites is empty and a setlist exists.
    if (source.startsWith("set:") && !setlists[source.slice(4)]) source = "favorites";
    const items = itemsForSource(setlists, library, favs);

    // Header: source chips (Favorites, Setlists, Built-in, All)
    const sourceBar = el("div", "phub-sources");
    const addSource = (id: string, label: string, count?: number) => {
      const btn = el("button", "phub-chip", count !== undefined ? `${label} (${count})` : label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(source === id));
      btn.addEventListener("click", () => {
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

    // Compute aggregated transitions & scales across the active selection.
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

    // Quick summary + drill mode tabs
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
        if (id !== "solos" && id !== "lab") stopPreview();
        drill = id;
        render();
      });
      tabs.append(b);
    }

    // Sub-tabs for "From Songs" so the main bar stays calm (4 tabs instead of 6).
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
          drill = id;
          render();
        });
        songsSubBar.append(sb);
      }
    }

    const body = el("div", "phub-body");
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
            const openBtn = el("button", "practice-loop-btn", "Open Loop in Play");
            openBtn.type = "button";
            openBtn.addEventListener("click", () => cb.openAndLoop(found, active.fromBar, active.toBar));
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
      const phrase = buildScaleExercise(mode, labRootPc, labPattern);

      // Instrument bar (including Bass 4 / 5 / 6)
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

      // Simple sub-navigation so only ONE tool is shown at a time
      const labSubBar = el("div", "phub-subtabs");
      for (const [id, label] of [
        ["modes", "Melodic Minor"],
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

      // Root key chips (all 12 keys)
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

      // 7 Melodic Minor mode chips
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

      // Pattern selector
      const patBar = el("div", "solo-ladder lab-row");
      patBar.append(el("span", "hint solo-ladder-label", "Pattern:"));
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

      // Main card with parent-scale shortcut, triad pair, live VexFlow TAB, and playback
      const card = el("div", "solo-chunk is-active lab-card");
      card.append(
        el("strong", "session-hero-title", phrase.title),
        el("div", "practice-notes", info.notes.join(" · ")),
        el("div", "practice-guide", `Parent: ${info.parentScale} · Triad Pair: ${info.triadPairLabel} · Fits: ${mode.chords}`),
        el("div", "solo-focus", mode.tip),
        phraseStaff(phrase, instMode),
      );

      const actions = el("div", "solo-actions");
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

      const slowBtn = el("button", "solo-opt-btn", labBpm === 80 ? "80 BPM" : labBpm === 104 ? "104 BPM" : `${labBpm} BPM`);
      slowBtn.type = "button";
      slowBtn.title = "Cycle tempo: 80 → 104 → 128 BPM";
      slowBtn.addEventListener("click", () => {
        stopPreview();
        labBpm = labBpm === 80 ? 104 : labBpm === 104 ? 128 : 80;
        render();
      });

      const next4th = el("button", "solo-opt-btn", "Next key (+4th)");
      next4th.type = "button";
      next4th.addEventListener("click", () => {
        stopPreview();
        labRootPc = (labRootPc + 5) % 12;
        render();
      });

      const vampBtn = el("button", "practice-loop-btn", `Vamp ${prettyChord(info.vampSymbol)} in Play`);
      vampBtn.type = "button";
      vampBtn.addEventListener("click", () => {
        stopPreview();
        const form = [[info.vampSymbol], [info.vampSymbol], [info.vampSymbol], [info.vampSymbol]];
        cb.openAndLoop(
          {
            id: `vamp:${mode.id}:${labRootPc}`,
            title: `${info.rootName} ${mode.name} Vamp`,
            form,
            style: "Funk",
            key: info.rootName,
            piece: {
              title: `${info.rootName} ${mode.name} Vamp`,
              style: "Funk",
              key: info.rootName,
              tempo: labBpm,
              chart: `${info.vampSymbol} | ${info.vampSymbol} | ${info.vampSymbol} | ${info.vampSymbol}`,
            } as Piece,
          },
          1,
          4,
        );
      });

      actions.append(playBtn, slowBtn, next4th, vampBtn);
      card.append(actions);

      // Anti-scale Improv Challenge card (sparse motivic TAB + constraint chips)
      const challenge = IMPROV_CHALLENGES[challengeIdx % IMPROV_CHALLENGES.length];
      const motif = buildChallengeMotif(challenge, mode, labRootPc);
      const chalCard = el("div", "solo-session-card chal-card");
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

      const chalActions = el("div", "solo-actions");
      const isMotifPlaying = playingPhraseId === motif.id;
      const motifPlayBtn = el("button", "solo-play-btn", isMotifPlaying ? "■ Stop motif" : "▶ Play motif");
      motifPlayBtn.type = "button";
      motifPlayBtn.setAttribute("aria-pressed", String(isMotifPlaying));
      motifPlayBtn.addEventListener("click", () => {
        if (playingPhraseId === motif.id) {
          stopPreview();
          render();
          return;
        }
        stopPreview();
        playingPhraseId = motif.id;
        activePlayer = playPhrasePreview(motif, {
          bpm: labBpm,
          tempoPct: 100,
          loop: phraseLoop,
          click: phraseClick,
          onBar: highlightPlayingBar,
          onStop: () => {
            highlightPlayingBar(null);
            if (playingPhraseId === motif.id) {
              playingPhraseId = "";
              activePlayer = null;
              render();
            }
          },
        });
        render();
      });
      chalActions.append(motifPlayBtn);

      chalCard.append(chalHead, ruleChips, el("div", "solo-focus", challenge.tip), phraseStaff(motif, instMode), chalActions);

      // Casey Benjamin / Neo-Soul Alto-Sax Fusion Line Generator (4-bar original lines)
      const fusionPhrase = generateFusionLine({
        rootPc: labRootPc,
        flavor: fusionFlavor,
        seed: fusionSeed,
        octaveShift: fusionOctave,
      });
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

      const flavorRow = el("div", "solo-ladder lab-row");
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

      const fusActions = el("div", "solo-actions");
      const isFusPlaying = playingPhraseId === fusionPhrase.id;
      const fusPlayBtn = el("button", "solo-play-btn", isFusPlaying ? "■ Stop line" : `▶ Play line (${labBpm} BPM)`);
      fusPlayBtn.type = "button";
      fusPlayBtn.setAttribute("aria-pressed", String(isFusPlaying));
      fusPlayBtn.addEventListener("click", () => {
        if (playingPhraseId === fusionPhrase.id) {
          stopPreview();
          render();
          return;
        }
        stopPreview();
        playingPhraseId = fusionPhrase.id;
        activePlayer = playPhrasePreview(fusionPhrase, {
          bpm: labBpm,
          tempoPct: 100,
          loop: phraseLoop,
          click: phraseClick,
          callResponse: phraseCallResp,
          onBar: highlightPlayingBar,
          onStop: () => {
            highlightPlayingBar(null);
            if (playingPhraseId === fusionPhrase.id) {
              playingPhraseId = "";
              activePlayer = null;
              render();
            }
          },
        });
        render();
      });

      const fusBandBtn = el("button", "practice-loop-btn", "Play with band (Melody)");
      fusBandBtn.type = "button";
      fusBandBtn.addEventListener("click", () => {
        stopPreview();
        const form = fusionPhrase.chords.map((c) => [c]);
        const tempSolo: SoloTranscription = {
          id: fusionPhrase.id,
          title: fusionPhrase.title,
          artist: "Fusion Generator",
          instrument: "Bass 6 / Alto Sax",
          style: "Funk",
          bpm: labBpm,
          key: PITCH_NAMES[labRootPc],
          source: "demo",
          license: "Generated",
          form,
          phrases: [fusionPhrase],
        };
        cb.openAndLoop(
          {
            id: tempSolo.id,
            title: tempSolo.title,
            form,
            style: "Funk",
            key: tempSolo.key,
            piece: {
              title: tempSolo.title,
              style: "Funk",
              key: tempSolo.key,
              tempo: labBpm,
              chart: fusionPhrase.chords.join(" | "),
              melody: soloToMelody(tempSolo, 0),
            } as Piece,
          },
          1,
          4,
        );
      });

      const alreadySaved = importedSolos.some((s) => s.id === fusionPhrase.id);
      const saveSoloBtn = el("button", "solo-opt-btn", alreadySaved ? "★ Saved in Solos" : "☆ Save to Solos & TABs");
      saveSoloBtn.type = "button";
      saveSoloBtn.disabled = alreadySaved;
      saveSoloBtn.addEventListener("click", () => {
        const form = fusionPhrase.chords.map((c) => [c]);
        const saved: SoloTranscription = {
          id: fusionPhrase.id,
          title: fusionPhrase.title,
          artist: "Fusion Generator",
          instrument: "Bass 6 / Alto Sax",
          style: "Funk",
          bpm: labBpm,
          key: PITCH_NAMES[labRootPc],
          source: "import",
          license: "Generated / Original",
          form,
          phrases: [fusionPhrase],
        };
        importedSolos = [saved, ...importedSolos.filter((s) => s.id !== saved.id)];
        writeJsonStorage(SOLO_IMPORT_KEY, importedSolos);
        render();
      });
      const fusCallRespBtn = el("button", "solo-opt-btn", phraseCallResp ? "Call & Resp on" : "Call & Resp");
      fusCallRespBtn.type = "button";
      fusCallRespBtn.title = "4 bars line, then 4 bars click-only space for your answer";
      fusCallRespBtn.setAttribute("aria-pressed", String(phraseCallResp));
      fusCallRespBtn.addEventListener("click", () => {
        phraseCallResp = !phraseCallResp;
        if (playingPhraseId === fusionPhrase.id) stopPreview();
        render();
      });
      fusActions.append(fusPlayBtn, fusCallRespBtn, fusBandBtn, saveSoloBtn);

      fusCard.append(fusHead, el("div", "solo-focus", fusionPhrase.focus ?? ""), flavorRow, octRow, phraseStaff(fusionPhrase, instMode), fusActions);

      const introText =
        labSection === "modes"
          ? "Pick a key, a Melodic Minor mode, and a pattern. Tap Listen or Vamp in Play."
          : labSection === "challenge"
            ? "One short rule + sparse motif to help you stop running scales."
            : "Generate 4-bar Neo-Soul / alto-sax fusion lines tailored for 6-string bass.";

      const nodes: HTMLElement[] = [el("p", "hint", introText), labSubBar, instBar, rootBar];
      if (labSection === "modes") nodes.push(modeBar, patBar, card);
      else if (labSection === "challenge") nodes.push(modeBar, chalCard);
      else nodes.push(fusCard);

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
      const grid = el("div", "practice-grid");
      for (const { item, tr } of transList.slice(0, 24)) {
        const card = el("div", "practice-card");
        const top = el("div", "practice-card-top");
        top.append(el("span", "practice-badge", tr.kind), el("span", "practice-bars", `${item.title} · ${tr.fromBar === tr.toBar ? `B${tr.fromBar}` : `B${tr.fromBar}–${tr.toBar}`}`));
        const chords = el("div", "practice-chords", tr.chords.map(prettyChord).join(" → "));
        const guide = el("div", "practice-guide", `3/7: ${tr.guideLine}`);
        const btn = el("button", "practice-loop-btn", "Practice (Loop)");
        btn.type = "button";
        btn.addEventListener("click", () => cb.openAndLoop(item, tr.fromBar, tr.toBar));
        card.append(top, chords, guide, btn);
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
      const savedInst = readJsonStorage<string>(SOLO_INST_KEY, "guitar");
      if (INSTRUMENT_MODES.some((m) => m.id === savedInst)) instMode = savedInst as InstrumentTabMode;
      sessionBlocks = [];
      render();
    },
  };
}
