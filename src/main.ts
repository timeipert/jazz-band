// User interface of the listening prototype.

import { perform } from "./engine/arrange";
import type { PianoStyle } from "./engine/arrange";
import { toMidi } from "./engine/midi";
import { autoSwing } from "./engine/timing";
import type { ChorusPlan, Expression, Feel, Instrument, Override } from "./engine/types";
import { Player } from "./audio/player";
import { addRating, loadRatings } from "./ratings";
import { F_BLUES, F_BLUES_ARRANGEMENT } from "./songs/f-blues";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const tempoInput = $<HTMLInputElement>("tempo");
const seedInput = $<HTMLInputElement>("seed");
const swingInput = $<HTMLInputElement>("swing");
const swingAuto = $<HTMLInputElement>("swingAuto");
const swingOut = $<HTMLOutputElement>("swingOut");
const status = $<HTMLSpanElement>("status");
const position = $<HTMLParagraphElement>("position");

let player: Player | undefined;

function timing() {
  const tempo = Number(tempoInput.value) || 140;
  const swing = swingAuto.checked ? autoSwing(tempo) : Number(swingInput.value) / 100;
  return { tempo, swing };
}

function updateSwingDisplay() {
  const { swing } = timing();
  swingInput.value = String(Math.round(swing * 100));
  swingInput.disabled = swingAuto.checked;
  swingOut.textContent = `${Math.round(swing * 100)} %`;
}

// The plan of the session: one entry per chorus, plus changes made live while playing.
let choruses: ChorusPlan[] = structuredClone(F_BLUES_ARRANGEMENT.choruses);
let overrides: Override[] = [];
let selected = 0;
/** 0-based song bar that is sounding; negative during the count-in. */
let barNow = -1;

function current() {
  const piano = $<HTMLSelectElement>("pianoStyle").value as PianoStyle;
  const arrangement = { ...F_BLUES_ARRANGEMENT, choruses, overrides, autoArc: $<HTMLInputElement>("autoArc").checked };
  return perform(F_BLUES, arrangement, Number(seedInput.value) || 0, { piano });
}

let perf = current();

/** Regenerates after a change; while playing, only notes that have not sounded yet are replaced. */
function refresh() {
  perf = current();
  player?.update(perf.events, timing());
}

// --- chorus strip, pad and sliders -----------------------------------------

const strip = $<HTMLDivElement>("choruses");
const pad = $<HTMLDivElement>("pad");
const dot = $<HTMLDivElement>("dot");
const sliderKeys = ["kicks", "ornaments", "sustain"] as const;

/** The expression shown by pad and sliders: the sounding bar while playing, else the selected chorus. */
function shown(): Expression {
  if (player?.playing && barNow >= 0) {
    const live = overrides[overrides.length - 1]?.expression;
    return live ?? perf.timeline.barAt(barNow * 4).expression;
  }
  return choruses[selected].expression;
}

function showExpression(e: Expression = shown()) {
  dot.style.left = `${e.activity * 100}%`;
  dot.style.top = `${(1 - e.intensity) * 100}%`;
  for (const key of sliderKeys) $<HTMLInputElement>(key).value = String(Math.round(e[key] * 100));
  const live = overrides[overrides.length - 1]?.expression;
  $<HTMLButtonElement>("toPlan").hidden = !live;
  $<HTMLParagraphElement>("target").textContent = player?.playing
    ? live
      ? "Live: the band keeps this style until you return to the plan."
      : "Playing the plan. Move the dot or a slider to take over from the next bar."
    : `Editing the plan of chorus ${selected + 1}.`;
}

function renderChoruses() {
  strip.replaceChildren(
    ...choruses.map((c, i) => {
      const button = document.createElement("button");
      button.textContent = `${i + 1} · ${c.drums === "halftime" ? "half-time" : "swing"}`;
      button.className = i === selected ? "selected" : "";
      button.addEventListener("click", () => {
        selected = i;
        renderChoruses();
        showExpression(player?.playing ? shown() : choruses[i].expression);
      });
      return button;
    }),
  );
  $<HTMLSelectElement>("bassFeel").value = choruses[selected].bass;
  $<HTMLSelectElement>("drumFeel").value = choruses[selected].drums;
  $<HTMLButtonElement>("removeChorus").disabled = choruses.length === 1 || !!player?.playing;
  $<HTMLButtonElement>("addChorus").disabled = choruses.length >= 12 || !!player?.playing;
}

/** A change of pad or slider: live while playing, otherwise part of the plan. */
function setExpression(change: Partial<Expression>) {
  const next = { ...shown(), ...change };
  if (player?.playing) {
    const fromBar = Math.max(0, barNow + 1);
    overrides = [...overrides.filter((o) => o.fromBar < fromBar), { fromBar, expression: next }];
  } else {
    choruses[selected].expression = next;
  }
  refresh();
  showExpression(next);
}

function padMove(event: PointerEvent) {
  const box = pad.getBoundingClientRect();
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  setExpression({
    activity: clamp((event.clientX - box.left) / box.width),
    intensity: clamp(1 - (event.clientY - box.top) / box.height),
  });
}
pad.addEventListener("pointerdown", (event) => {
  pad.setPointerCapture(event.pointerId);
  padMove(event);
});
pad.addEventListener("pointermove", (event) => {
  if (pad.hasPointerCapture(event.pointerId)) padMove(event);
});
for (const key of sliderKeys) {
  const input = $<HTMLInputElement>(key);
  input.addEventListener("input", () => setExpression({ [key]: Number(input.value) / 100 }));
}

$("toPlan").addEventListener("click", () => {
  const fromBar = Math.max(0, barNow + 1);
  overrides = player?.playing ? [...overrides.filter((o) => o.fromBar < fromBar), { fromBar }] : [];
  refresh();
  showExpression(perf.timeline.barAt(Math.max(0, barNow + 1) * 4).expression);
});

for (const [id, part] of [["bassFeel", "bass"], ["drumFeel", "drums"]] as const) {
  $<HTMLSelectElement>(id).addEventListener("change", (event) => {
    choruses[selected][part] = (event.target as HTMLSelectElement).value as Feel;
    refresh();
    renderChoruses();
  });
}
$("addChorus").addEventListener("click", () => {
  choruses.splice(selected + 1, 0, structuredClone(choruses[selected]));
  selected++;
  refresh();
  renderChoruses();
  showExpression();
});
$("removeChorus").addEventListener("click", () => {
  choruses.splice(selected, 1);
  selected = Math.min(selected, choruses.length - 1);
  refresh();
  renderChoruses();
  showExpression();
});
$("autoArc").addEventListener("change", refresh);

// Lead-sheet grid: one cell per bar of the form.
const grid = $<HTMLDivElement>("grid");
const hitBars = new Set(F_BLUES_ARRANGEMENT.hits.map((h) => h.bar));
F_BLUES.form.forEach((symbols, i) => {
  const cell = document.createElement("div");
  cell.className = "cell" + (hitBars.has(i + 1) ? " hit" : "");
  cell.dataset.bar = String(i + 1);
  cell.innerHTML = `<span class="n">${i + 1}</span>${symbols.join(" &nbsp; ")}`;
  grid.append(cell);
});

$("load").addEventListener("click", async () => {
  $<HTMLButtonElement>("load").disabled = true;
  player = new Player();
  // Development only: the player is reachable from the browser console for inspection.
  if (import.meta.env.DEV) Object.assign(window, { player });
  try {
    await player.load((text) => (status.textContent = text));
  } catch (err) {
    status.textContent = `Loading failed: ${String(err)}`;
    return;
  }
  document.querySelectorAll<HTMLInputElement>(".vol").forEach((input) => {
    player!.setVolume(input.dataset.inst as Instrument, Number(input.value));
  });
  $<HTMLButtonElement>("play").disabled = false;
  $<HTMLButtonElement>("stop").disabled = false;
  $("load").remove();
});

// --- ratings while listening ------------------------------------------------

const ratingButtons = [$<HTMLButtonElement>("good"), $<HTMLButtonElement>("odd")];
const ratingCount = $<HTMLSpanElement>("ratingCount");
const showRatingCount = (n = loadRatings().length) => (ratingCount.textContent = `${n} saved`);

/** Marks what has just been heard: the current bar and the three before it. */
function rate(verdict: "good" | "odd") {
  if (!player?.playing || barNow < 0) return;
  const from = perf.songStart + Math.max(0, barNow - 3) * 4;
  const to = perf.songStart + (barNow + 1) * 4;
  const bar = perf.timeline.barAt(barNow * 4);
  const count = addRating({
    verdict,
    time: new Date().toISOString(),
    seed: Number(seedInput.value) || 0,
    tempo: timing().tempo,
    piano: $<HTMLSelectElement>("pianoStyle").value,
    chorus: bar.chorus + 1,
    formBar: bar.formBar,
    expression: bar.expression,
    events: perf.events.filter((e) => e.beat >= from && e.beat < to).map((e) => ({ ...e, beat: e.beat - from })),
  });
  showRatingCount(count);
}
$("good").addEventListener("click", () => rate("good"));
$("odd").addEventListener("click", () => rate("odd"));
document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.target instanceof HTMLInputElement && event.target.type === "number") return;
  if (event.key === "g") rate("good");
  if (event.key === "o") rate("odd");
});
$("exportRatings").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(loadRatings(), null, 1)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "jazz-band-ratings.json";
  a.click();
  URL.revokeObjectURL(url);
});
showRatingCount();

function ended() {
  ratingButtons.forEach((b) => (b.disabled = true));
  barNow = -1;
  overrides = [];
  document.querySelectorAll(".cell.now").forEach((c) => c.classList.remove("now"));
  position.textContent = "";
  perf = current();
  renderChoruses();
  showExpression();
}

$("play").addEventListener("click", () => {
  if (!player) return;
  overrides = [];
  barNow = -1;
  perf = current();
  player.onBeat = (beat) => {
    const songBeat = beat - perf.songStart;
    if (songBeat < 0) {
      position.textContent = `Count-in: ${Math.floor(beat) + 1}`;
      return;
    }
    const bar = perf.timeline.barAt(songBeat);
    if (bar.index === barNow) return;
    barNow = bar.index;
    document.querySelectorAll(".cell.now").forEach((c) => c.classList.remove("now"));
    strip.querySelectorAll("button").forEach((b, i) => b.classList.toggle("playing", i === bar.chorus));
    showExpression();
    if (bar.isEnding) {
      position.textContent = "Ending";
      return;
    }
    const feel = bar.plan.drums === "halftime" ? "half-time" : "swing";
    position.textContent = `Chorus ${bar.chorus + 1} of ${choruses.length} · bar ${bar.formBar} · ${feel}`;
    grid.querySelector(`[data-bar="${bar.formBar}"]`)?.classList.add("now");
  };
  player.onEnd = ended;
  ratingButtons.forEach((b) => (b.disabled = false));
  player.play(perf.events, timing());
  renderChoruses();
  showExpression();
});

$("stop").addEventListener("click", () => {
  player?.stop();
  ended();
});

$("newSeed").addEventListener("click", () => {
  seedInput.value = String(Math.floor(Math.random() * 100000));
});

$("midi").addEventListener("click", () => {
  const bytes = toMidi(current().events, timing());
  const url = URL.createObjectURL(new Blob([bytes], { type: "audio/midi" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `blues-in-f_seed-${seedInput.value}_${tempoInput.value}bpm_piano-${$<HTMLSelectElement>("pianoStyle").value}.mid`;
  a.click();
  URL.revokeObjectURL(url);
});

document.querySelectorAll<HTMLInputElement>(".vol").forEach((input) =>
  input.addEventListener("input", () => player?.setVolume(input.dataset.inst as Instrument, Number(input.value))),
);
for (const el of [tempoInput, swingInput, swingAuto]) el.addEventListener("input", updateSwingDisplay);
updateSwingDisplay();
renderChoruses();
showExpression();
