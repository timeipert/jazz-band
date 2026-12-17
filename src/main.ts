// User interface of the listening prototype.

import { perform } from "./engine/arrange";
import { toMidi } from "./engine/midi";
import { autoSwing } from "./engine/timing";
import { PRESETS, presetCurves, spliceChorus } from "./engine/curves";
import type { Preset } from "./engine/curves";
import type { ChorusPlan, CompInstrument, Feel, Instrument } from "./engine/types";
import { compSound, Player } from "./audio/player";
import { addRating, AFTER, BEFORE, loadRatings, removeLastRating } from "./ratings";
import type { Rating } from "./ratings";
import { defaultArrangement, randomScheme, SCHEMES } from "./songs";
import { createLanes } from "./ui/lanes";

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

const schemeSelect = $<HTMLSelectElement>("scheme");
const compSelect = $<HTMLSelectElement>("comp");
for (const s of [...SCHEMES, randomScheme(0)]) schemeSelect.add(new Option(s.title, s.id));
let scheme = SCHEMES[0];
const comp = () => compSelect.value as CompInstrument;
const FEEL_NAMES: Record<Feel, string> = { swing: "swing", halftime: "half-time", bossa: "bossa" };

// The plan of the session: the feel of each chorus and the style curves over all bars.
let choruses: ChorusPlan[] = defaultArrangement(scheme).choruses;
let curves = defaultArrangement(scheme, "random").curves;
let selected = 0;
/** 0-based song bar that is sounding; negative during the count-in. */
let barNow = -1;
/** Sounding position in song beats (count-in excluded). */
let beatNow = -1;

const presetSelect = $<HTMLSelectElement>("preset");
for (const [value, label] of Object.entries(PRESETS)) presetSelect.add(new Option(label, value));
const preset = () => presetSelect.value as Preset;
/** Seed of the random shape; "New random shape" draws another. */
let shape = 1;

function current() {
  const arrangement = { ...defaultArrangement(scheme), choruses, curves };
  return perform(scheme, arrangement, Number(seedInput.value) || 0, { comp: comp() });
}

let perf = current();

/** Regenerates after a change; while playing, only notes that have not sounded yet are replaced. */
function refresh() {
  perf = current();
  player?.update(perf.events, timing());
}

// --- chorus strip and style curves ------------------------------------------

const strip = $<HTMLDivElement>("choruses");
const lanes = createLanes($<HTMLDivElement>("lanes"), {
  curves: () => curves,
  choruses: () => choruses.length,
  onEdit: () => scheduleRefresh(),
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
  $<HTMLSelectElement>("bassFeel").value = choruses[selected].bass;
  $<HTMLSelectElement>("drumFeel").value = choruses[selected].drums;
  $<HTMLButtonElement>("removeChorus").disabled = choruses.length === 1 || !!player?.playing;
  $<HTMLButtonElement>("addChorus").disabled = choruses.length >= 12 || !!player?.playing;
}

for (const [id, part] of [["bassFeel", "bass"], ["drumFeel", "drums"]] as const) {
  $<HTMLSelectElement>(id).addEventListener("change", (event) => {
    choruses[selected][part] = (event.target as HTMLSelectElement).value as Feel;
    refresh();
    renderChoruses();
  });
}
$("addChorus").addEventListener("click", () => {
  spliceChorus(curves, selected, scheme.form.length, "copy");
  choruses.splice(selected + 1, 0, structuredClone(choruses[selected]));
  selected++;
  refresh();
  renderChoruses();
  lanes.draw();
});
$("removeChorus").addEventListener("click", () => {
  spliceChorus(curves, selected, scheme.form.length, "remove");
  choruses.splice(selected, 1);
  selected = Math.min(selected, choruses.length - 1);
  refresh();
  renderChoruses();
  lanes.draw();
});
function applyPreset() {
  curves = presetCurves(preset(), choruses.length, scheme.form.length, shape);
  refresh();
  lanes.draw();
}
presetSelect.addEventListener("change", applyPreset);
$("newShape").addEventListener("click", () => {
  shape = Math.floor(Math.random() * 1e6);
  presetSelect.value = "random";
  applyPreset();
});

// Lead-sheet grid: one cell per bar of the form.
const grid = $<HTMLDivElement>("grid");
function renderGrid() {
  const hitBars = new Set(defaultArrangement(scheme).hits.map((h) => h.bar));
  grid.replaceChildren(
    ...scheme.form.map((symbols, i) => {
      const cell = document.createElement("div");
      cell.className = "cell" + (hitBars.has(i + 1) ? " hit" : "");
      cell.dataset.bar = String(i + 1);
      cell.innerHTML = `<span class="n">${i + 1}</span>${symbols.join(" &nbsp; ")}`;
      return cell;
    }),
  );
}

/** A new chord scheme brings its own feels; a new seed redraws the random chords. */
function chooseScheme() {
  player?.stop();
  const fresh = schemeSelect.value === "random" ? randomScheme(Number(seedInput.value) || 0) : SCHEMES.find((s) => s.id === schemeSelect.value)!;
  scheme = fresh;
  ({ choruses, curves } = defaultArrangement(scheme, preset(), shape));
  selected = 0;
  renderGrid();
  ended();
}

/** Loads the sound that the chosen instrument and feel need. */
async function prepareSound() {
  if (!player) return;
  const sound = compSound(comp(), choruses[0].bass === "bossa");
  status.textContent = "Loading sound …";
  try {
    await player.useSound(sound);
    status.textContent = "Ready.";
  } catch (err) {
    status.textContent = `Loading failed: ${String(err)}`;
  }
}

schemeSelect.addEventListener("change", () => {
  chooseScheme();
  void prepareSound();
});
compSelect.addEventListener("change", async () => {
  player?.stop();
  ended();
  await prepareSound();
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
  await prepareSound();
  $<HTMLButtonElement>("play").disabled = false;
  $<HTMLButtonElement>("stop").disabled = false;
  $("load").remove();
});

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
    beat: 1 + (at % 4),
    expression: bar.expression,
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
  const typing = event.target instanceof HTMLInputElement && event.target.type === "number";
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || typing) return;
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
  markButtons.forEach((b) => (b.disabled = true));
  beatNow = -1;
  barNow = -1;
  lanes.setPlayhead(-1);
  document.querySelectorAll(".cell.now").forEach((c) => c.classList.remove("now"));
  position.textContent = "";
  perf = current();
  renderChoruses();
}

$("play").addEventListener("click", () => {
  if (!player) return;
  barNow = -1;
  perf = current();
  player.onBeat = (beat) => {
    const songBeat = beat - perf.songStart;
    beatNow = songBeat;
    if (songBeat >= 0) lanes.setPlayhead(songBeat / 4);
    if (songBeat < 0) {
      position.textContent = `Count-in: ${Math.floor(beat) + 1}`;
      return;
    }
    const bar = perf.timeline.barAt(songBeat);
    if (bar.index === barNow) return;
    barNow = bar.index;
    document.querySelectorAll(".cell.now").forEach((c) => c.classList.remove("now"));
    strip.querySelectorAll("button").forEach((b, i) => b.classList.toggle("playing", i === bar.chorus));
    if (bar.isEnding) {
      position.textContent = "Ending";
      return;
    }
    const feel = FEEL_NAMES[bar.plan.drums];
    position.textContent = `Chorus ${bar.chorus + 1} of ${choruses.length} · bar ${bar.formBar} · ${feel}`;
    grid.querySelector(`[data-bar="${bar.formBar}"]`)?.classList.add("now");
  };
  player.onEnd = ended;
  markButtons.forEach((b) => (b.disabled = false));
  player.play(perf.events, timing());
  renderChoruses();
});

$("stop").addEventListener("click", () => {
  player?.stop();
  ended();
});

$("newSeed").addEventListener("click", () => {
  seedInput.value = String(Math.floor(Math.random() * 100000));
  if (scheme.id === "random") chooseScheme();
});

$("midi").addEventListener("click", () => {
  const bytes = toMidi(current().events, timing());
  const url = URL.createObjectURL(new Blob([bytes], { type: "audio/midi" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${scheme.id}_seed-${seedInput.value}_${tempoInput.value}bpm_${comp()}.mid`;
  a.click();
  URL.revokeObjectURL(url);
});

document.querySelectorAll<HTMLInputElement>(".vol").forEach((input) =>
  input.addEventListener("input", () => player?.setVolume(input.dataset.inst as Instrument, Number(input.value))),
);
for (const el of [tempoInput, swingInput, swingAuto]) el.addEventListener("input", updateSwingDisplay);
updateSwingDisplay();
renderChoruses();
renderGrid();
lanes.draw();
