// Practice panel for the Play view: derives scale exercises and isolated
// chord-transition loops directly from the currently loaded piece.

import { extractPieceScales, extractTransitions } from "../engine/practice";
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
