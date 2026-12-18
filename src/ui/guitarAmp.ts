// Guitar Amp, Speaker Cabinet IR, Sample Pack & Fret-Artifact control rack inside the Mixer view.

import {
  defaultGuitarRig,
  GUITAR_CABINETS,
  GUITAR_PACKS,
  GUITAR_PRESETS,
} from "../audio/guitarAmp";
import type { GuitarAmpPreset, GuitarCabinet, GuitarRigSettings, GuitarSamplePack } from "../audio/guitarAmp";

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

interface KnobSpec {
  key: "drive" | "bass" | "mid" | "treble" | "tone" | "spring" | "chorus" | "artifacts";
  label: string;
  min: number;
  max: number;
  unit: string;
  help?: string;
}

const KNOBS: KnobSpec[] = [
  { key: "drive", label: "Drive", min: 0, max: 100, unit: "%" },
  { key: "bass", label: "Bass", min: -12, max: 12, unit: " dB" },
  { key: "mid", label: "Mid", min: -12, max: 12, unit: " dB" },
  { key: "treble", label: "Treble", min: -12, max: 12, unit: " dB" },
  { key: "tone", label: "Tone knob", min: 0, max: 100, unit: "%" },
  { key: "spring", label: "Spring", min: 0, max: 100, unit: "%" },
  { key: "chorus", label: "Chorus", min: 0, max: 100, unit: "%" },
  { key: "artifacts", label: "Fret & slide noise", min: 0, max: 100, unit: "%", help: "Finger slides & muted strums" },
];

export function createGuitarAmpPanel(
  container: HTMLElement,
  settings: GuitarRigSettings,
  onChange: () => void,
  onPackChange: () => void,
) {
  function formatVal(spec: KnobSpec, v: number): string {
    const prefix = spec.min < 0 && v > 0 ? "+" : "";
    return `${prefix}${v}${spec.unit}`;
  }

  function render() {
    const card = element("div", "card amp-rack");

    const head = element("div", "amp-head");
    head.append(element("h3", "", "Guitar Amp, Cabinet & Playing Noise"));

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
    const packLabel = element("label", "", "Samples ");
    packLabel.append(packSel);

    const cabSel = element("select");
    for (const [id, label] of Object.entries(GUITAR_CABINETS)) {
      cabSel.add(new Option(label, id, false, settings.cab === id));
    }
    cabSel.addEventListener("change", () => {
      settings.cab = cabSel.value as GuitarCabinet;
      onChange();
    });
    const cabLabel = element("label", "", "Cabinet ");
    cabLabel.append(cabSel);

    routing.append(packLabel, cabLabel);

    const grid = element("div", "amp-knobs");
    const fallback = defaultGuitarRig();
    for (const spec of KNOBS) {
      const box = element("label", "amp-knob");
      if (spec.help) box.title = spec.help;
      const top = element("span", "amp-knob-top");
      const val = element("output", "", formatVal(spec, settings[spec.key]));
      top.append(element("span", "", spec.label), val);

      const input = element("input");
      input.type = "range";
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = "1";
      input.value = String(settings[spec.key]);
      input.addEventListener("input", () => {
        settings[spec.key] = Number(input.value);
        val.textContent = formatVal(spec, settings[spec.key]);
        onChange();
      });
      input.addEventListener("dblclick", () => {
        input.value = String(fallback[spec.key]);
        input.dispatchEvent(new Event("input"));
      });
      box.append(top, input);
      grid.append(box);
    }

    const hint = element(
      "p",
      "hint",
      "Live Tube Drive, 3-band EQ, synthetic Speaker Cabinet IR, Spring Reverb, Chorus, and fretboard slide/ghost-strum noises. Applies automatically to Jazz Guitar.",
    );

    card.append(head, routing, grid, hint);
    container.replaceChildren(card);
  }

  render();
  return { render };
}
