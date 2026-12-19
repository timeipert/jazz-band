// The studio mixing console: grouped channel strips, LED peak meters,
// M/S hardware switches, live Pan/Reverb readouts, and master bus fader.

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

const formatPan = (pan: number) => (pan === 0 ? "C" : pan < 0 ? `L${Math.abs(pan)}` : `R${pan}`);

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

const formatAutoBadge = (id: ChannelId | "master", enabled: boolean, state: { db: number; active: boolean }) => {
  if (!enabled) return id === "master" ? "Guard off" : "Manual";
  if (id === "master") return state.db <= -0.2 ? `Guard ${state.db.toFixed(1)} dB` : "Guard";
  return Math.abs(state.db) >= 0.3 ? `Auto ${state.db > 0 ? "+" : ""}${state.db.toFixed(1)} dB` : "Auto";
};

export interface MixerCallbacks {
  onFaderReset?: (id: ChannelId | "master") => void;
  onResetAll?: () => void;
  onAutoEq?: () => number;
}

export function createMixer(container: HTMLElement, mix: MixSettings, onChange: () => void, callbacks?: MixerCallbacks) {
  const meters = new Map<ChannelId | "master", HTMLElement>();
  const trims = new Map<ChannelId | "master", HTMLElement>();
  const faders = new Map<ChannelId | "master", { input: HTMLInputElement; output: HTMLOutputElement; get: () => number; dragging: boolean }>();
  let showParts = true;
  let selected: ChannelId = "chords";
  let eqStatusText = "";

  const eqCurveSvg = (eq: ChannelSettings["eq"]) => {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 180 54");
    svg.setAttribute("class", "eq-curve");
    const grid = document.createElementNS(svgNS, "line");
    grid.setAttribute("x1", "0");
    grid.setAttribute("x2", "180");
    grid.setAttribute("y1", "27");
    grid.setAttribute("y2", "27");
    grid.setAttribute("stroke", "currentColor");
    grid.setAttribute("stroke-opacity", "0.18");
    grid.setAttribute("stroke-dasharray", "2 3");
    svg.append(grid);
    const pts: string[] = [];
    for (let i = 0; i <= 36; i++) {
      const t = i / 36;
      const f = 25 * Math.pow(640, t); // 25 Hz .. 16 kHz log scale
      let db = 0;
      if (eq.hpf > 15) {
        const ratio = eq.hpf / f;
        db -= 10 * Math.log10(1 + Math.pow(ratio, 4));
      }
      db += eq.low / (1 + Math.pow(f / 140, 2));
      db += eq.mid * Math.exp(-Math.pow(Math.log2(f / 420) * 1.15, 2));
      db += eq.high / (1 + Math.pow(4800 / f, 2));
      const y = Math.max(3, Math.min(51, 27 - db * 1.75));
      pts.push(`${(t * 180).toFixed(1)},${y.toFixed(1)}`);
    }
    const line = document.createElementNS(svgNS, "polyline");
    line.setAttribute("points", pts.join(" "));
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", "var(--accent)");
    line.setAttribute("stroke-width", "2");
    line.setAttribute("stroke-linecap", "round");
    line.setAttribute("stroke-linejoin", "round");
    svg.append(line);
    return svg;
  };

  function fader(id: ChannelId | "master", name: string, get: () => number, set: (value: number) => void) {
    const value = get();
    const output = element("output", "mix-db", decibels(value));
    const entry = { input: null as unknown as HTMLInputElement, output, get, dragging: false };
    const input = slider(
      `${name} volume`,
      0,
      150,
      value,
      (v) => {
        set(v);
        output.textContent = decibels(v);
        onChange();
      },
      "fader",
    );
    input.step = "0.5";
    input.value = String(value);
    entry.input = input;
    faders.set(id, entry);
    input.addEventListener("pointerdown", () => {
      entry.dragging = true;
    });
    const endDrag = () => {
      entry.dragging = false;
    };
    input.addEventListener("pointerup", endDrag);
    input.addEventListener("pointercancel", endDrag);
    input.addEventListener("dblclick", () => {
      input.value = "100";
      input.dispatchEvent(new Event("input"));
      callbacks?.onFaderReset?.(id);
    });

    const meter = element("div", "meter");
    const bar = element("div", "meter-bar");
    meter.append(bar);
    meters.set(id, bar);

    const scale = element("div", "fader-scale");
    scale.append(element("span", "tick-unity", "0"));

    const column = element("div", "fader-column");
    column.append(scale, input, meter);
    return [column, output] as const;
  }

  function knob(name: string, channel: ChannelSettings, key: "pan" | "reverb", min: number, fallback: number) {
    const wrap = element("label", "knob");
    const head = element("span", "knob-head");
    const labelText = key === "pan" ? "Pan" : "Rev";
    const val = element("output", "knob-val", key === "pan" ? formatPan(channel[key]) : `${channel[key]}%`);
    head.append(element("span", "", labelText), val);

    const input = slider(`${name} ${key}`, min, 100, channel[key], (v) => {
      channel[key] = v;
      val.textContent = key === "pan" ? formatPan(v) : `${v}%`;
      onChange();
    });
    input.addEventListener("dblclick", () => {
      input.value = String(fallback);
      input.dispatchEvent(new Event("input"));
    });
    wrap.append(head, input);
    return wrap;
  }

  function toggle(name: string, channel: ChannelSettings, key: "mute" | "solo", onToggle: () => void) {
    const button = element("button", key === "mute" ? "mix-mute" : "mix-solo", key === "mute" ? "M" : "S");
    button.type = "button";
    button.setAttribute("aria-pressed", String(channel[key]));
    button.setAttribute("aria-label", `${key === "mute" ? "Mute" : "Solo"} ${name}`);
    button.addEventListener("click", () => {
      channel[key] = !channel[key];
      button.setAttribute("aria-pressed", String(channel[key]));
      onToggle();
      onChange();
    });
    return button;
  }

  function eqKnob(
    name: string,
    labelText: string,
    min: number,
    max: number,
    step: number,
    get: () => number,
    set: (v: number) => void,
    format: (v: number) => string,
    fallback: number,
  ) {
    const wrap = element("label", "knob eq-knob");
    const head = element("span", "knob-head");
    const val = element("output", "knob-val", format(get()));
    head.append(element("span", "", labelText), val);
    const input = slider(`${name} ${labelText}`, min, max, get(), (v) => {
      set(v);
      val.textContent = format(v);
      onChange();
    });
    input.step = String(step);
    input.value = String(get());
    input.addEventListener("dblclick", () => {
      input.value = String(fallback);
      input.dispatchEvent(new Event("input"));
    });
    wrap.append(head, input);
    return wrap;
  }

  function makeEqInspector(fallback: MixSettings) {
    const channel = mix.channels[selected];
    const fb = fallback.channels[selected];
    const label = CHANNELS.find((c) => c.id === selected)?.label ?? selected;

    const panel = element("div", "mix-inspector");
    const eqBlock = element("div", "mix-inspector-eq");
    const eqHead = element("div", "mix-inspector-head");
    const title = element("strong", "", `${label} EQ`);
    const eqBtns = element("div", "eq-head-actions");
    const eqNote = element("span", "hint eq-status", eqStatusText);
    const autoEq = element("button", "eq-reset", "Auto EQ");
    autoEq.type = "button";
    autoEq.title = "Analyze live channel spectra (or apply optimal style defaults) to remove mud";
    autoEq.addEventListener("click", () => {
      const count = callbacks?.onAutoEq?.() ?? 0;
      eqStatusText = count > 0 ? `Auto EQ: ${count} ch analyzed` : "Auto EQ: style preset";
      render();
      onChange();
    });
    const resetEq = element("button", "eq-reset", "Reset EQ");
    resetEq.type = "button";
    resetEq.addEventListener("click", () => {
      channel.eq = { ...fb.eq };
      eqStatusText = "";
      render();
      onChange();
    });
    eqBtns.append(eqNote, autoEq, resetEq);
    eqHead.append(title, eqBtns);

    let curveHolder = element("div", "eq-curve-wrap");
    const refreshCurve = () => curveHolder.replaceChildren(eqCurveSvg(channel.eq));
    refreshCurve();

    const controls = element("div", "mix-inspector-sliders");
    const fmtDb = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
    const fmtHz = (v: number) => (v <= 0 ? "off" : `${Math.round(v)} Hz`);
    const mk = (lbl: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string, def: number) =>
      eqKnob(label, lbl, min, max, step, get, (v) => { set(v); refreshCurve(); }, fmt, def);

    controls.append(
      mk("HPF", 0, 500, 10, () => channel.eq.hpf, (v) => (channel.eq.hpf = v), fmtHz, fb.eq.hpf),
      mk("Low", -12, 12, 0.5, () => channel.eq.low, (v) => (channel.eq.low = v), fmtDb, fb.eq.low),
      mk("Mid", -12, 12, 0.5, () => channel.eq.mid, (v) => (channel.eq.mid = v), fmtDb, fb.eq.mid),
      mk("High", -12, 12, 0.5, () => channel.eq.high, (v) => (channel.eq.high = v), fmtDb, fb.eq.high),
    );
    eqBlock.append(eqHead, curveHolder, controls);

    const revBlock = element("div", "mix-inspector-rev");
    revBlock.append(
      element("strong", "mix-inspector-rev-title", "Global Reverb"),
      eqKnob("Master", "Return", 0, 100, 1, () => mix.reverbLevel, (v) => (mix.reverbLevel = v), (v) => `${Math.round(v)}%`, fallback.reverbLevel),
      eqKnob("Master", "Decay", 15, 100, 1, () => mix.reverbDecay, (v) => (mix.reverbDecay = v), (v) => `${(0.25 + (v / 100) * 1.75).toFixed(2)}s`, fallback.reverbDecay),
    );

    panel.append(eqBlock, revBlock);
    return panel;
  }

  function makeStrip(id: ChannelId, label: string, fallback: MixSettings) {
    const channel = mix.channels[id];
    const part = isDrumPart(id);
    const strip = element("div", part ? "channel part" : "channel");
    strip.dataset.channel = id;
    strip.classList.toggle("is-selected", id === selected);
    const syncState = () => {
      strip.classList.toggle("is-muted", channel.mute);
      strip.classList.toggle("is-solo", channel.solo);
    };
    syncState();

    const head = element("div", "ch-head");
    head.title = "Click to edit EQ for this channel";
    head.addEventListener("click", () => {
      selected = id;
      render();
    });
    const roleText = id === "drums" ? "Bus" : part ? "Kit" : "";
    head.append(element("h3", "", label), ...(roleText ? [element("span", "ch-badge", roleText)] : []));

    const buttons = element("div", "switches");
    buttons.append(toggle(label, channel, "mute", syncState), toggle(label, channel, "solo", syncState));

    const eqChanged =
      channel.eq.hpf !== fallback.channels[id].eq.hpf ||
      channel.eq.low !== fallback.channels[id].eq.low ||
      channel.eq.mid !== fallback.channels[id].eq.mid ||
      channel.eq.high !== fallback.channels[id].eq.high;
    const eqBtn = element("button", "ch-eq-btn", eqChanged ? "EQ •" : "EQ");
    eqBtn.type = "button";
    eqBtn.setAttribute("aria-pressed", String(id === selected));
    eqBtn.addEventListener("click", () => {
      selected = id;
      render();
    });

    const [col, db] = fader(id, label, () => channel.volume, (v) => (channel.volume = v));
    const autoBadge = element("span", "mix-auto", formatAutoBadge(id, mix.autoGain, { db: 0, active: false }));
    trims.set(id, autoBadge);
    strip.append(
      head,
      col,
      db,
      autoBadge,
      buttons,
      knob(label, channel, "pan", -100, fallback.channels[id].pan),
      knob(label, channel, "reverb", 0, fallback.channels[id].reverb),
      eqBtn,
    );
    return strip;
  }

  function renderGroup(title: string, cls: string, nodes: HTMLElement[]) {
    const group = element("div", `mix-group ${cls}`);
    group.append(element("div", "mix-group-title", title));
    const row = element("div", "mix-group-row");
    row.append(...nodes);
    group.append(row);
    return group;
  }

  function render() {
    meters.clear();
    trims.clear();
    faders.clear();
    const fallback = defaultMix();
    const byId = new Map(CHANNELS.map((c) => [c.id, makeStrip(c.id, c.label, fallback)]));

    const leadGroup = renderGroup("Solo & Lead", "band", [byId.get("melody")!, byId.get("you")!]);
    const rhythmGroup = renderGroup("Harmony & Bass", "rhythm", [byId.get("chords")!, byId.get("bass")!]);
    const drumNodes = [byId.get("drums")!, ...(showParts ? ["ride", "hihat", "snare", "kick", "crash"].map((id) => byId.get(id as ChannelId)!) : [])];
    const drumsGroup = renderGroup(showParts ? "Drums Bus & Kit" : "Drums Bus", "drums", drumNodes);

    const masterStrip = element("div", "channel master");
    masterStrip.dataset.channel = "master";
    const mHead = element("div", "ch-head");
    mHead.append(element("h3", "", "Master"), element("span", "ch-badge", "Out"));
    const [mCol, mDb] = fader("master", "Master", () => mix.master, (v) => (mix.master = v));
    const mAuto = element("span", "mix-auto", formatAutoBadge("master", mix.autoGain, { db: 0, active: false }));
    trims.set("master", mAuto);
    masterStrip.append(mHead, mCol, mDb, mAuto);
    const masterGroup = renderGroup("Output", "master-group", [masterStrip]);

    container.replaceChildren(leadGroup, rhythmGroup, drumsGroup, masterGroup, makeEqInspector(fallback));
  }

  function syncFaders() {
    for (const entry of faders.values()) {
      if (entry.dragging) continue;
      const val = entry.get();
      const targetStr = String(Math.round(val * 2) / 2);
      if (entry.input.value !== targetStr) entry.input.value = targetStr;
      entry.output.textContent = decibels(val);
    }
  }

  render();
  return {
    setShowParts(show: boolean) {
      showParts = show;
      render();
    },
    setAutoGain(enabled: boolean) {
      mix.autoGain = enabled;
      for (const [id, badge] of trims) {
        badge.textContent = formatAutoBadge(id, enabled, { db: 0, active: false });
        badge.classList.remove("active");
      }
      onChange();
    },
    reset() {
      const fresh = defaultMix();
      mix.master = fresh.master;
      mix.autoGain = fresh.autoGain;
      mix.reverbLevel = fresh.reverbLevel;
      mix.reverbDecay = fresh.reverbDecay;
      Object.assign(mix.channels, fresh.channels);
      render();
      onChange();
      callbacks?.onResetAll?.();
    },
    syncFaders,
    /** Updates live peak meters, fader positions moved by Auto balance, and status badges. */
    showLevels(level: (id: ChannelId | "master") => number, autoState?: (id: ChannelId | "master") => { db: number; active: boolean }) {
      syncFaders();
      for (const [id, bar] of meters) {
        // Shown in decibels over a range of 48 dB using top-clip so green/amber/red zones stay calibrated.
        const pct = Math.min(1, Math.max(0, 1 + (20 * Math.log10(level(id) || 1e-6)) / 48)) * 100;
        bar.style.clipPath = `inset(${(100 - pct).toFixed(1)}% 0 0 0)`;
      }
      if (autoState) {
        for (const [id, badge] of trims) {
          if (!mix.autoGain) {
            badge.textContent = formatAutoBadge(id, false, { db: 0, active: false });
            badge.classList.remove("active");
          } else {
            const state = autoState(id);
            badge.textContent = formatAutoBadge(id, true, state);
            badge.classList.toggle("active", state.active || (id !== "master" && Math.abs(state.db) >= 0.3));
          }
        }
      }
    },
  };
}
