// Amp, Speaker Cabinet IR, Guitar Sample Pack, Playing Noise, and Mastering controls inside Mixer.

import {
  computeAutoGainDb,
  defaultGuitarRig,
  GUITAR_CABINETS,
  GUITAR_PACKS,
  GUITAR_PRESETS,
} from "../audio/guitarAmp";
import type { GuitarAmpPreset, GuitarCabinet, GuitarRigSettings, GuitarSamplePack } from "../audio/guitarAmp";
import { defaultBassRig } from "../audio/bassAmp";
import type { BassRigSettings } from "../audio/bassAmp";
import { defaultMastering, MASTERING_PRESETS } from "../audio/mastering";
import type { MasteringPreset, MasteringSettings } from "../audio/mastering";

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

interface KnobSpec<K extends string> {
  key: K;
  label: string;
  min: number;
  max: number;
  step?: number;
  unit: string;
  help?: string;
}

function formatVal(min: number, v: number, unit: string): string {
  const prefix = min < 0 && v > 0 ? "+" : "";
  const text = Number.isInteger(v) ? String(v) : v.toFixed(1);
  return `${prefix}${text}${unit}`;
}

function buildKnobGrid<K extends string>(
  specs: KnobSpec<K>[],
  values: Record<K, number>,
  defaults: Record<K, number>,
  onChange: () => void,
): HTMLDivElement {
  const grid = element("div", "amp-knobs");
  for (const spec of specs) {
    const box = element("label", "amp-knob");
    if (spec.help) box.title = spec.help;
    const top = element("span", "amp-knob-top");
    const val = element("output", "", formatVal(spec.min, values[spec.key], spec.unit));
    top.append(element("span", "", spec.label), val);

    const input = element("input");
    input.type = "range";
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step ?? 1);
    input.value = String(values[spec.key]);
    input.addEventListener("input", () => {
      values[spec.key] = Number(input.value);
      val.textContent = formatVal(spec.min, values[spec.key], spec.unit);
      onChange();
    });
    input.addEventListener("dblclick", () => {
      input.value = String(defaults[spec.key]);
      input.dispatchEvent(new Event("input"));
    });
    box.append(top, input);
    grid.append(box);
  }
  return grid;
}

const AMP_SECTIONS: { title: string; knobs: KnobSpec<"drive" | "bass" | "mid" | "treble" | "tone" | "wah" | "phaser" | "spring" | "chorus" | "artifacts">[] }[] = [
  {
    title: "Amp & Tone",
    knobs: [
      { key: "drive", label: "Drive", min: 0, max: 100, unit: "%" },
      { key: "bass", label: "Bass", min: -12, max: 12, unit: " dB" },
      { key: "mid", label: "Mid", min: -12, max: 12, unit: " dB" },
      { key: "treble", label: "Treble", min: -12, max: 12, unit: " dB" },
      { key: "tone", label: "Tone knob", min: 0, max: 100, unit: "%" },
    ],
  },
  {
    title: "Pedals & Space",
    knobs: [
      { key: "wah", label: "Auto-Wah", min: 0, max: 100, unit: "%", help: "Mu-Tron style envelope wah sweep on each stab" },
      { key: "phaser", label: "Phaser", min: 0, max: 100, unit: "%" },
      { key: "chorus", label: "Chorus", min: 0, max: 100, unit: "%" },
      { key: "spring", label: "Spring", min: 0, max: 100, unit: "%" },
    ],
  },
  {
    title: "Playing Detail",
    knobs: [
      { key: "artifacts", label: "Fret & slide noise", min: 0, max: 100, unit: "%", help: "Finger slides & muted strums (guitars only)" },
    ],
  },
];

function buildSections<K extends string>(
  sections: { title: string; knobs: KnobSpec<K>[] }[],
  values: Record<K, number>,
  defaults: Record<K, number>,
  onChange: () => void,
): HTMLDivElement {
  const wrap = element("div", "amp-sections");
  for (const sec of sections) {
    const box = element("div", "amp-section");
    box.append(element("div", "amp-sec-title", sec.title), buildKnobGrid(sec.knobs, values, defaults, onChange));
    wrap.append(box);
  }
  return wrap;
}

export function createGuitarAmpPanel(
  container: HTMLElement,
  settings: GuitarRigSettings,
  onChange: () => void,
  onPackChange: () => void,
) {
  function render() {
    const card = element("div", "card amp-rack");

    const head = element("div", "amp-head");
    head.append(element("h3", "", "Amp, Speaker Cabinet & Playing Noise"));

    const presets = element("div", "amp-presets");
    for (const [id, info] of Object.entries(GUITAR_PRESETS) as [GuitarAmpPreset, (typeof GUITAR_PRESETS)[GuitarAmpPreset]][]) {
      const btn = element("button", "preset-chip", info.label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(settings.preset === id));
      btn.addEventListener("click", () => {
        Object.assign(settings, { preset: id, ...info.values });
        render();
        onChange();
      });
      presets.append(btn);
    }
    head.append(presets);

    const routing = element("div", "amp-routing");

    const packSel = element("select");
    for (const [id, info] of Object.entries(GUITAR_PACKS)) {
      packSel.add(new Option(info.label, id, false, settings.pack === id));
    }
    packSel.addEventListener("change", () => {
      settings.pack = packSel.value as GuitarSamplePack;
      onChange();
      onPackChange();
    });
    const packLabel = element("label", "", "Guitar samples ");
    packLabel.append(packSel);

    const cabSel = element("select");
    for (const [id, label] of Object.entries(GUITAR_CABINETS)) {
      cabSel.add(new Option(label, id, false, settings.cab === id));
    }

    const keysBox = element("input");
    keysBox.type = "checkbox";
    keysBox.checked = settings.ampForKeys;
    keysBox.addEventListener("change", () => {
      settings.ampForKeys = keysBox.checked;
      onChange();
    });
    const keysLabel = element("label", "check");
    keysLabel.append(keysBox, " Use amp & speaker for E-Piano, CP80 & Organ");

    const autoBox = element("input");
    autoBox.type = "checkbox";
    autoBox.checked = settings.autoGain;
    const autoText = element("span");
    const syncAutoLabel = () => {
      const db = settings.autoGain ? computeAutoGainDb(settings) : 0;
      const sign = db > 0.05 ? "+" : "";
      autoText.textContent = settings.autoGain ? ` Auto gain (${sign}${db.toFixed(1)} dB)` : " Auto gain (off)";
    };
    syncAutoLabel();

    const ampChange = () => {
      syncAutoLabel();
      onChange();
    };

    cabSel.addEventListener("change", () => {
      settings.cab = cabSel.value as GuitarCabinet;
      ampChange();
    });
    const cabLabel = element("label", "", "Cabinet ");
    cabLabel.append(cabSel);

    autoBox.addEventListener("change", () => {
      settings.autoGain = autoBox.checked;
      ampChange();
    });
    const autoLabel = element("label", "check");
    autoLabel.title = "Automatically matches perceived output loudness across Drive, Tone, EQ, and Cabinet changes";
    autoLabel.append(autoBox, autoText);

    routing.append(packLabel, cabLabel, autoLabel, keysLabel);

    const sections = buildSections(AMP_SECTIONS, settings, defaultGuitarRig(), ampChange);

    const hint = element(
      "p",
      "hint",
      "Live Tube Drive, 3-band EQ, Auto-Wah, 4-stage Phaser, Speaker Cabinet IR, Spring & Chorus for Guitars and Keys.",
    );

    card.append(head, routing, sections, hint);
    container.replaceChildren(card);
  }

  render();
  return { render };
}

const MASTER_SECTIONS: { title: string; knobs: KnobSpec<"glue" | "tape" | "drumPunch" | "warmth" | "air" | "width" | "room">[] }[] = [
  {
    title: "Bus & Dynamics",
    knobs: [
      { key: "glue", label: "Bus Glue", min: 0, max: 100, unit: "%", help: "Master bus compression" },
      { key: "tape", label: "Tape Warmth", min: 0, max: 100, unit: "%", help: "Subtle analog tape saturation" },
      { key: "drumPunch", label: "Drum Punch", min: 0, max: 100, unit: "%", help: "Drum bus FET compression & snare/kick transient snap" },
    ],
  },
  {
    title: "Tone & Room",
    knobs: [
      { key: "warmth", label: "Low Warmth", min: -6, max: 6, step: 0.5, unit: " dB" },
      { key: "air", label: "Air", min: -6, max: 6, step: 0.5, unit: " dB" },
      { key: "width", label: "Stereo Width", min: 0, max: 150, unit: "%", help: "Mid/Side stereo width (keeps bass centered)" },
      { key: "room", label: "Room Mic", min: 0, max: 100, unit: "%", help: "Short stereo early-reflection studio ambience" },
    ],
  },
];

export function createMasteringPanel(
  container: HTMLElement,
  settings: MasteringSettings,
  onChange: () => void,
) {
  function render() {
    const card = element("div", "card amp-rack");
    const head = element("div", "amp-head");
    head.append(element("h3", "", "Mastering & Stereo Bus"));

    const presets = element("div", "amp-presets");
    for (const [id, info] of Object.entries(MASTERING_PRESETS) as [MasteringPreset, (typeof MASTERING_PRESETS)[MasteringPreset]][]) {
      const btn = element("button", "preset-chip", info.label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(settings.preset === id));
      btn.addEventListener("click", () => {
        Object.assign(settings, { preset: id, ...info.values });
        render();
        onChange();
      });
      presets.append(btn);
    }
    head.append(presets);

    const sections = buildSections(MASTER_SECTIONS, settings, defaultMastering(), onChange);
    const hint = element(
      "p",
      "hint",
      "Applies across the whole band: <30 Hz sub-cut, M/S stereo width, stereo room mic, drum punch, master glue, tape saturation & safety limiter.",
    );

    card.append(head, sections, hint);
    container.replaceChildren(card);
  }

  render();
  return { render };
}

const BASS_SECTIONS: { title: string; knobs: KnobSpec<keyof BassRigSettings>[] }[] = [
  {
    title: "Amp & Cabinet",
    knobs: [
      { key: "punch", label: "Low punch", min: -6, max: 9, unit: " dB", help: "The weight around 105 Hz" },
      { key: "growl", label: "Growl", min: -6, max: 9, unit: " dB", help: "The bite around 780 Hz" },
      { key: "drive", label: "Tube drive", min: 0, max: 100, unit: "%" },
      { key: "cabinet", label: "Cabinet top end", min: 1800, max: 6500, step: 100, unit: " Hz", help: "Lower is rounder and darker" },
    ],
  },
  {
    title: "Playing Detail",
    knobs: [
      { key: "pluck", label: "Pluck brightness", min: 50, max: 150, unit: "%", help: "How bright a plucked note starts; softer notes stay darker" },
      { key: "thump", label: "Finger thump", min: 0, max: 200, unit: "%", help: "The knock of the finger at the start of a note" },
      { key: "snap", label: "Slap & pop snap", min: 0, max: 250, unit: "%", help: "The knock of the thumb and the crack of the pulled string on slap bass" },
      { key: "dead", label: "Dead notes", min: 0, max: 250, unit: "%", help: "Level of the muted strokes (\"tk\") that ghost notes are played as; 0 leaves them out" },
    ],
  },
];

/** The knobs of the electric bass (Electric, Pick and Fretless sounds; the upright has none). */
export function createBassAmpPanel(container: HTMLElement, settings: BassRigSettings, onChange: () => void) {
  function render() {
    const card = element("div", "card amp-rack");
    card.style.borderTopColor = "var(--bass-accent)";
    const head = element("div", "amp-head");
    head.append(element("h3", "", "Bass Amp"));
    const reset = element("button", "preset-chip", "Reset");
    reset.type = "button";
    reset.addEventListener("click", () => {
      Object.assign(settings, defaultBassRig());
      render();
      onChange();
    });
    head.append(reset);
    const sections = buildSections(BASS_SECTIONS, settings, defaultBassRig(), onChange);
    const hint = element("p", "hint", "Shapes the electric bass sounds (Electric, Pick, Fretless, Slap, Acoustic); the upright is left as it is. Double-click a knob to reset it.");
    card.append(head, sections, hint);
    container.replaceChildren(card);
  }
  render();
  return { render };
}
