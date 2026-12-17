// The mixer view: one strip per sound source with fader, level meter, pan,
// reverb, mute and solo, plus the master fader.

import { CHANNELS, defaultMix, faderGain, isDrumPart } from "../audio/mix";
import type { ChannelId, ChannelSettings, MixSettings } from "../audio/mix";

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const decibels = (volume: number) => {
  if (volume === 0) return "off";
  const db = 20 * Math.log10(faderGain(volume));
  return `${db > 0.05 ? "+" : ""}${db.toFixed(1)} dB`;
};

function slider(label: string, min: number, max: number, value: number, onInput: (value: number) => void, className = "") {
  const input = element("input", className);
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.value = String(value);
  input.setAttribute("aria-label", label);
  input.addEventListener("input", () => onInput(Number(input.value)));
  return input;
}

export function createMixer(container: HTMLElement, mix: MixSettings, onChange: () => void) {
  const meters = new Map<ChannelId | "master", HTMLElement>();

  function fader(id: ChannelId | "master", name: string, value: number, set: (value: number) => void) {
    const output = element("output", "", decibels(value));
    const input = slider(`${name} volume`, 0, 150, value, (v) => {
      set(v);
      output.textContent = decibels(v);
      onChange();
    }, "fader");
    // A double click returns a control to its built-in value.
    input.addEventListener("dblclick", () => {
      input.value = "100";
      input.dispatchEvent(new Event("input"));
    });
    const meter = element("div", "meter");
    meter.append(element("div"));
    meters.set(id, meter.firstElementChild as HTMLElement);
    const column = element("div", "fader-column");
    column.append(input, meter);
    return [column, output];
  }

  function knob(name: string, channel: ChannelSettings, key: "pan" | "reverb", min: number, fallback: number) {
    const label = element("label", "knob", key === "pan" ? "Pan" : "Reverb");
    const input = slider(`${name} ${key}`, min, 100, channel[key], (v) => {
      channel[key] = v;
      onChange();
    });
    input.addEventListener("dblclick", () => {
      input.value = String(fallback);
      input.dispatchEvent(new Event("input"));
    });
    label.append(input);
    return label;
  }

  function toggle(name: string, channel: ChannelSettings, key: "mute" | "solo") {
    const button = element("button", "", key === "mute" ? "M" : "S");
    button.setAttribute("aria-pressed", String(channel[key]));
    button.setAttribute("aria-label", `${key === "mute" ? "Mute" : "Solo"} ${name}`);
    button.addEventListener("click", () => {
      channel[key] = !channel[key];
      button.setAttribute("aria-pressed", String(channel[key]));
      onChange();
    });
    return button;
  }

  function render() {
    const fallback = defaultMix();
    const strips = CHANNELS.map(({ id, label }) => {
      const channel = mix.channels[id];
      const strip = element("div", isDrumPart(id) ? "channel part" : "channel");
      const buttons = element("div", "switches");
      buttons.append(toggle(label, channel, "mute"), toggle(label, channel, "solo"));
      strip.append(
        element("h3", "", label),
        ...fader(id, label, channel.volume, (v) => (channel.volume = v)),
        buttons,
        knob(label, channel, "pan", -100, fallback.channels[id].pan),
        knob(label, channel, "reverb", 0, fallback.channels[id].reverb),
      );
      return strip;
    });
    const master = element("div", "channel master");
    master.append(element("h3", "", "Master"), ...fader("master", "Master", mix.master, (v) => (mix.master = v)));
    container.replaceChildren(...strips, master);
  }

  render();
  return {
    reset() {
      const fresh = defaultMix();
      mix.master = fresh.master;
      Object.assign(mix.channels, fresh.channels);
      render();
      onChange();
    },
    /** `level` gives the peak of a channel between 0 and 1. */
    showLevels(level: (id: ChannelId | "master") => number) {
      for (const [id, bar] of meters) {
        // Shown in decibels over a range of 48 dB.
        const height = Math.max(0, 1 + (20 * Math.log10(level(id) || 1e-6)) / 48);
        bar.style.height = `${Math.min(1, height) * 100}%`;
      }
    },
  };
}
