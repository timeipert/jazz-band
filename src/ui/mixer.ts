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
  let spectrumPath: SVGPathElement | undefined;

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
    const svgNS = "http://www.w3.org/2000/svg";
    const W = 520;
    const H = 104;
    const MIN_F = 25;
    const MAX_F = 16000;
    const LOG_SPAN = Math.log(MAX_F / MIN_F);
    const fx = (f: number) => (Math.log(Math.max(MIN_F, Math.min(MAX_F, f)) / MIN_F) / LOG_SPAN) * W;
    const xf = (x: number) => MIN_F * Math.exp((Math.max(0, Math.min(W, x)) / W) * LOG_SPAN);
    const dby = (db: number) => Math.max(8, Math.min(H - 8, H / 2 - db * 3.2));
    const ydb = (y: number) => Math.max(-12, Math.min(12, Math.round(((H / 2 - y) / 3.2) * 2) / 2));

    const panel = element("div", "mix-inspector");

    // Top bar: quick channel pills + Auto EQ / Reset EQ
    const head = element("div", "eq-topbar");
    const pills = element("div", "eq-ch-pills");
    for (const c of CHANNELS) {
      if (!showParts && isDrumPart(c.id)) continue;
      const b = element("button", "eq-ch-pill", c.label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(c.id === selected));
      b.addEventListener("click", () => {
        selected = c.id;
        render();
      });
      pills.append(b);
    }
    const eqBtns = element("div", "eq-head-actions");
    const eqNote = element("span", "hint eq-status", eqStatusText);
    const autoEq = element("button", "eq-reset", "Auto EQ");
    autoEq.type = "button";
    autoEq.title = "Analyze live channel spectra (or apply optimal style defaults) to remove mud";
    autoEq.addEventListener("click", () => {
      const count = callbacks?.onAutoEq?.() ?? 0;
      eqStatusText = count > 0 ? `${count} ch live` : "preset";
      render();
      onChange();
    });
    const resetEq = element("button", "eq-reset", "Reset");
    resetEq.type = "button";
    resetEq.title = `Reset ${label} EQ to default`;
    resetEq.addEventListener("click", () => {
      channel.eq = { ...fb.eq };
      eqStatusText = "";
      render();
      onChange();
    });
    eqBtns.append(eqNote, autoEq, resetEq);
    head.append(pills, eqBtns);

    // Interactive graph
    const graphWrap = element("div", "eq-graph-wrap");
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("class", "eq-interactive-svg");
    svg.setAttribute("aria-label", `${label} EQ interactive curve`);

    const makeEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>) => {
      const node = document.createElementNS(svgNS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      return node;
    };

    // Subtle grid lines (dB & Hz)
    for (const db of [-6, 0, 6]) {
      const y = String(dby(db));
      svg.append(makeEl("line", { x1: "0", x2: String(W), y1: y, y2: y, stroke: "currentColor", "stroke-opacity": db === 0 ? "0.28" : "0.1", "stroke-dasharray": db === 0 ? "" : "2 4" }));
    }
    for (const [f, txt] of [[50, "50"], [150, "150"], [500, "500"], [1000, "1k"], [3000, "3k"], [10000, "10k"]] as const) {
      const x = fx(f).toFixed(1);
      svg.append(makeEl("line", { x1: x, x2: x, y1: "0", y2: String(H), stroke: "currentColor", "stroke-opacity": "0.08" }));
      const t = makeEl("text", { x: String(Number(x) + 3), y: String(H - 4), fill: "currentColor", "fill-opacity": "0.42", "font-size": "9" });
      t.textContent = txt;
      svg.append(t);
    }

    const specPath = makeEl("path", { fill: "currentColor", "fill-opacity": "0.09", stroke: "currentColor", "stroke-opacity": "0.18", "stroke-width": "1" }) as SVGPathElement;
    spectrumPath = specPath;
    const fillPath = makeEl("path", { fill: "var(--accent)", "fill-opacity": "0.16", stroke: "none" });
    const curvePath = makeEl("path", { fill: "none", stroke: "var(--accent)", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" });
    const hpfLine = makeEl("line", { y1: "0", y2: String(H), stroke: "#f59e0b", "stroke-width": "1.2", "stroke-dasharray": "3 3", "stroke-opacity": "0.65" });
    svg.append(specPath, fillPath, curvePath, hpfLine);

    const fmtDb = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
    const fmtHz = (v: number) => (v <= 0 ? "off" : `${Math.round(v)} Hz`);
    const readouts = element("div", "eq-readouts");
    const chipHpf = element("span", "eq-chip");
    const chipLow = element("span", "eq-chip");
    const chipMid = element("span", "eq-chip");
    const chipHi = element("span", "eq-chip");
    readouts.append(chipHpf, chipLow, chipMid, chipHi);

    const handleSpec: { key: "hpf" | "low" | "mid" | "high"; color: string; x: () => number; y: () => number; reset: () => void }[] = [
      { key: "hpf", color: "#f59e0b", x: () => (channel.eq.hpf > 15 ? fx(channel.eq.hpf) : 6), y: () => H / 2, reset: () => (channel.eq.hpf = fb.eq.hpf) },
      { key: "low", color: "#38bdf8", x: () => fx(110), y: () => dby(channel.eq.low), reset: () => (channel.eq.low = fb.eq.low) },
      { key: "mid", color: "#a78bfa", x: () => fx(420), y: () => dby(channel.eq.mid), reset: () => (channel.eq.mid = fb.eq.mid) },
      { key: "high", color: "#34d399", x: () => fx(5200), y: () => dby(channel.eq.high), reset: () => (channel.eq.high = fb.eq.high) },
    ];
    const handles = new Map<string, SVGCircleElement>();

    const updateVisuals = () => {
      const eq = channel.eq;
      const pts: string[] = [];
      for (let i = 0; i <= 64; i++) {
        const t = i / 64;
        const f = MIN_F * Math.pow(MAX_F / MIN_F, t);
        let db = 0;
        if (eq.hpf > 15) {
          const ratio = eq.hpf / f;
          db -= 10 * Math.log10(1 + Math.pow(ratio, 4));
        }
        db += eq.low / (1 + Math.pow(f / 140, 2));
        db += eq.mid * Math.exp(-Math.pow(Math.log2(f / 420) * 1.15, 2));
        db += eq.high / (1 + Math.pow(4800 / f, 2));
        pts.push(`${(t * W).toFixed(1)},${dby(db).toFixed(1)}`);
      }
      curvePath.setAttribute("d", `M ${pts.join(" L ")}`);
      fillPath.setAttribute("d", `M 0,${H / 2} L ${pts.join(" L ")} L ${W},${H / 2} Z`);
      const hx = eq.hpf > 15 ? fx(eq.hpf) : -10;
      hpfLine.setAttribute("x1", String(hx));
      hpfLine.setAttribute("x2", String(hx));
      for (const h of handleSpec) {
        const c = handles.get(h.key);
        if (c) {
          c.setAttribute("cx", h.x().toFixed(1));
          c.setAttribute("cy", h.y().toFixed(1));
        }
      }
      chipHpf.innerHTML = `<i style="background:#f59e0b"></i>HPF <b>${fmtHz(eq.hpf)}</b>`;
      chipLow.innerHTML = `<i style="background:#38bdf8"></i>Low <b>${fmtDb(eq.low)}</b>`;
      chipMid.innerHTML = `<i style="background:#a78bfa"></i>Mid <b>${fmtDb(eq.mid)}</b>`;
      chipHi.innerHTML = `<i style="background:#34d399"></i>Hi <b>${fmtDb(eq.high)}</b>`;
    };

    const svgPoint = (e: PointerEvent) => {
      const rect = svg.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * W,
        y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * H,
      };
    };

    for (const h of handleSpec) {
      const circle = makeEl("circle", {
        r: "6.5",
        fill: h.color,
        stroke: "var(--surface)",
        "stroke-width": "2",
        class: "eq-node",
      }) as SVGCircleElement;
      const titleEl = makeEl("title", {});
      titleEl.textContent = h.key === "hpf" ? "Drag left/right to set HPF (double-click to reset)" : `Drag up/down to adjust ${h.key} (double-click to reset)`;
      circle.append(titleEl);
      circle.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        circle.setPointerCapture(e.pointerId);
        const onMove = (ev: PointerEvent) => {
          const p = svgPoint(ev);
          if (h.key === "hpf") {
            const raw = Math.round(xf(p.x) / 10) * 10;
            channel.eq.hpf = raw <= 20 ? 0 : Math.min(500, raw);
          } else {
            channel.eq[h.key] = ydb(p.y);
          }
          updateVisuals();
          onChange();
        };
        const onUp = () => {
          circle.removeEventListener("pointermove", onMove);
          circle.removeEventListener("pointerup", onUp);
          circle.removeEventListener("pointercancel", onUp);
        };
        circle.addEventListener("pointermove", onMove);
        circle.addEventListener("pointerup", onUp);
        circle.addEventListener("pointercancel", onUp);
      });
      circle.addEventListener("dblclick", () => {
        h.reset();
        updateVisuals();
        onChange();
      });
      handles.set(h.key, circle);
      svg.append(circle);
    }

    updateVisuals();
    graphWrap.append(svg, readouts);

    const revBlock = element("div", "mix-inspector-rev");
    revBlock.append(
      element("strong", "mix-inspector-rev-title", "Global Reverb"),
      eqKnob("Master", "Return", 0, 100, 1, () => mix.reverbLevel, (v) => (mix.reverbLevel = v), (v) => `${Math.round(v)}%`, fallback.reverbLevel),
      eqKnob("Master", "Decay", 15, 100, 1, () => mix.reverbDecay, (v) => (mix.reverbDecay = v), (v) => `${(0.25 + (v / 100) * 1.75).toFixed(2)}s`, fallback.reverbDecay),
    );

    const body = element("div", "eq-body");
    body.append(graphWrap, revBlock);
    panel.append(head, body);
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

    const stripsRow = element("div", "mixer-strips");
    stripsRow.append(leadGroup, rhythmGroup, drumsGroup, masterGroup);
    container.replaceChildren(stripsRow, makeEqInspector(fallback));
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
    showLevels(
      level: (id: ChannelId | "master") => number,
      autoState?: (id: ChannelId | "master") => { db: number; active: boolean },
      spectrum?: (id: ChannelId) => { bins: Float32Array; nyquist: number } | undefined,
    ) {
      syncFaders();
      if (spectrumPath && spectrum) {
        const spec = spectrum(selected);
        if (!spec) {
          spectrumPath.setAttribute("d", "");
        } else {
          const W = 520;
          const H = 104;
          const MIN_F = 25;
          const MAX_F = 16000;
          const pts: string[] = [];
          for (let i = 0; i <= 48; i++) {
            const f = MIN_F * Math.pow(MAX_F / MIN_F, i / 48);
            const idx = Math.max(0, Math.min(spec.bins.length - 1, Math.round((f / spec.nyquist) * spec.bins.length)));
            const db = Number.isFinite(spec.bins[idx]) ? Math.max(-96, Math.min(-6, spec.bins[idx])) : -96;
            const norm = (db + 96) / 90;
            const y = H - norm * (H - 12);
            pts.push(`${((i / 48) * W).toFixed(1)},${y.toFixed(1)}`);
          }
          spectrumPath.setAttribute("d", `M 0,${H} L ${pts.join(" L ")} L ${W},${H} Z`);
        }
      }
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
