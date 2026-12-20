// The mixing desk as data: which channels exist, their settings, and how loud
// each one ends up with mute and solo. No browser audio here, so it can be tested.

/** The five parts of the drum kit that have their own channel; they feed the "drums" channel. */
export const DRUM_CHANNELS = ["ride", "hihat", "snare", "kick", "crash"] as const;
export type DrumChannel = (typeof DRUM_CHANNELS)[number];
export type ChannelId = "melody" | "you" | "chords" | "bass" | "drums" | DrumChannel;

export const CHANNELS: { id: ChannelId; label: string }[] = [
  { id: "melody", label: "Melody" },
  { id: "you", label: "Your solo" },
  { id: "chords", label: "Chords" },
  { id: "bass", label: "Bass" },
  { id: "drums", label: "Drums" },
  { id: "ride", label: "Ride" },
  { id: "hihat", label: "Hi-hat" },
  { id: "snare", label: "Snare" },
  { id: "kick", label: "Bass drum" },
  { id: "crash", label: "Crash" },
];

export const isDrumPart = (id: ChannelId): id is DrumChannel => (DRUM_CHANNELS as readonly string[]).includes(id);

export interface ChannelEq {
  /** High-pass cutoff in Hz (0 = off, 20–500). */
  hpf: number;
  /** Low-shelf gain in dB (-12..+12). */
  low: number;
  /** Mid peaking gain in dB (-12..+12). */
  mid: number;
  /** High-shelf gain in dB (-12..+12). */
  high: number;
}

export interface ChannelSettings {
  /** Fader in percent of the built-in level, 0–150. */
  volume: number;
  /** -100 (left) to 100 (right). */
  pan: number;
  /** Reverb send, 0–100. */
  reverb: number;
  eq: ChannelEq;
  mute: boolean;
  solo: boolean;
}

export interface MixSettings {
  master: number;
  autoGain: boolean;
  /** Global reverb return level, 0–100 (default 45). */
  reverbLevel: number;
  /** Global reverb decay/length, 15–100 (default 40 = tight studio room/plate). */
  reverbDecay: number;
  channels: Record<ChannelId, ChannelSettings>;
}

export const DEFAULT_EQ: Record<ChannelId, ChannelEq> = {
  melody: { hpf: 160, low: -2, mid: 1.5, high: 1.5 },
  you: { hpf: 140, low: 0, mid: 1, high: 1 },
  chords: { hpf: 150, low: -3, mid: -2, high: 0 },
  bass: { hpf: 42, low: 1.5, mid: 1.0, high: 0.5 },
  drums: { hpf: 35, low: 0.5, mid: -1, high: 1 },
  kick: { hpf: 38, low: 2, mid: -3.5, high: 1 },
  snare: { hpf: 160, low: -1, mid: -1, high: 2 },
  hihat: { hpf: 480, low: -4, mid: -2, high: -1 },
  ride: { hpf: 380, low: -3, mid: -2.5, high: -2 },
  crash: { hpf: 300, low: -3, mid: -1, high: -2 },
};

const REVERB: Partial<Record<ChannelId, number>> = {
  melody: 18,
  you: 10,
  chords: 14,
  bass: 0,
  ride: 12,
  snare: 14,
  crash: 14,
};

const PAN: Partial<Record<ChannelId, number>> = {
  chords: -26,
  ride: -32,
  hihat: 34,
  snare: 12,
  crash: 26,
};

export function defaultMix(): MixSettings {
  const channels = Object.fromEntries(
    CHANNELS.map(({ id }) => [
      id,
      { volume: 100, pan: PAN[id] ?? 0, reverb: REVERB[id] ?? 0, eq: { ...DEFAULT_EQ[id] }, mute: false, solo: false },
    ]),
  ) as Record<ChannelId, ChannelSettings>;
  return { master: 100, autoGain: true, reverbLevel: 58, reverbDecay: 46, channels };
}

/** Reads stored settings; anything missing or out of range keeps the default. */
export function readMix(data: unknown): MixSettings {
  const mix = defaultMix();
  const stored = (data ?? {}) as {
    master?: unknown;
    autoGain?: unknown;
    reverbLevel?: unknown;
    reverbDecay?: unknown;
    channels?: Record<string, Partial<ChannelSettings>>;
  };
  const number = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === "number" && value >= min && value <= max ? value : fallback;
  mix.master = number(stored.master, 0, 150, mix.master);
  mix.reverbLevel = number(stored.reverbLevel, 0, 100, mix.reverbLevel);
  mix.reverbDecay = number(stored.reverbDecay, 15, 100, mix.reverbDecay);
  if (typeof stored.autoGain === "boolean") mix.autoGain = stored.autoGain;
  for (const { id } of CHANNELS) {
    const from = stored.channels?.[id];
    const to = mix.channels[id];
    if (!from) continue;
    to.volume = number(from.volume, 0, 150, to.volume);
    to.pan = number(from.pan, -100, 100, to.pan);
    to.reverb = number(from.reverb, 0, 100, to.reverb);
    if (from.eq) {
      to.eq.hpf = number(from.eq.hpf, 0, 500, to.eq.hpf);
      to.eq.low = number(from.eq.low, -12, 12, to.eq.low);
      to.eq.mid = number(from.eq.mid, -12, 12, to.eq.mid);
      to.eq.high = number(from.eq.high, -12, 12, to.eq.high);
    }
    to.mute = from.mute === true;
    to.solo = from.solo === true;
  }
  return mix;
}

/** Amplitude factor of a fader position: a squared law, so the lower half of the fader stays usable. */
export const faderGain = (volume: number) => (volume / 100) ** 2;

/** Maximum fader boost in dB (at volume = 150, ~+7.04 dB). */
export const MAX_FADER_DB = 20 * Math.log10(faderGain(150));

/** Gain in dB for a fader position (0..150). Returns -Infinity at 0. */
export function faderDb(volume: number): number {
  return volume <= 0 ? -Infinity : 20 * Math.log10(faderGain(volume));
}

/** Converts a fader gain in dB back to the 0..150 fader range. */
export function dbToFader(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(150, 100 * Math.sqrt(Math.pow(10, db / 20))));
}

/**
 * The amplitude factor of a channel. With any solo, only soloed channels sound;
 * soloing "Drums" keeps all its parts, soloing a part keeps the drum channel open.
 */
export function channelGain(mix: MixSettings, id: ChannelId): number {
  const channel = mix.channels[id];
  if (channel.mute) return 0;
  const solo = (other: ChannelId) => mix.channels[other].solo;
  if (CHANNELS.some((c) => solo(c.id))) {
    const heard =
      solo(id) || (isDrumPart(id) && solo("drums") && !DRUM_CHANNELS.some(solo)) || (id === "drums" && DRUM_CHANNELS.some(solo));
    if (!heard) return 0;
  }
  return faderGain(channel.volume);
}

/** Target pre-fader RMS loudness (dBFS) per main bus and drum sub-channel so kits & instruments stay balanced. */
export const AUTO_TARGETS: Partial<Record<ChannelId, number>> = {
  melody: -18,
  you: -18,
  chords: -21,
  bass: -16.5,
  drums: -18,
  kick: -23,
  snare: -24,
  ride: -25,
  hihat: -28.5,
  crash: -29,
};

/** Asymmetric [minDb, maxDb] auto-trim bounds so cymbals tame loud 16ths without boosting quiet foot chicks. */
export const AUTO_BOUNDS: Partial<Record<ChannelId, readonly [number, number]>> = {
  hihat: [-12, 1.5],
  crash: [-10, 0],
  ride: [-10, 2.5],
  snare: [-8, 4.5],
  kick: [-8, 4.5],
};

function smoothAutoDb(
  currDb: number,
  levelDb: number,
  wantedDb: number,
  minDb: number,
  maxDb: number,
  dtSec: number,
  downTau = 5.5,
): number {
  const errorDb = wantedDb - levelDb;
  if (Math.abs(errorDb) < 1.5) return currDb;
  const desired = Math.max(minDb, Math.min(maxDb, currDb + errorDb));
  const tau = errorDb < 0 ? downTau : 9.0;
  const alpha = 1 - Math.exp(-dtSec / tau);
  return Math.max(minDb, Math.min(maxDb, currDb + (desired - currDb) * alpha));
}

export interface SpectralBands {
  /** Mean energy below 150 Hz (dBFS). */
  sub: number;
  /** Mean energy 150–480 Hz (dBFS, the mud / boxiness zone). */
  mud: number;
  /** Mean energy 480–2500 Hz (dBFS, body / midrange). */
  body: number;
  /** Mean energy above 2500 Hz (dBFS, presence / air / harshness). */
  high: number;
}

/**
 * Computes a clean, anti-mud EQ setting for a channel based on measured spectral energy
 * (when playing) and the active style feel. All values stay strictly bounded and musical.
 */
export function computeAutoEq(
  id: ChannelId,
  bands: SpectralBands | undefined,
  feel: string,
): ChannelEq {
  const base = { ...DEFAULT_EQ[id] };
  const isTightStyle = feel === "funk" || feel === "samba" || feel === "afro";

  if (id === "chords") {
    base.hpf = isTightStyle ? 170 : 140;
    base.low = isTightStyle ? -4 : -2.5;
    base.mid = isTightStyle ? -2.5 : -1.5;
  } else if (id === "bass") {
    base.hpf = isTightStyle ? 45 : 38;
    base.low = isTightStyle ? 1.5 : 1.0;
    base.mid = isTightStyle ? 0.5 : 1.0;
    base.high = isTightStyle ? 1.0 : 0.5;
  } else if (id === "kick") {
    base.hpf = isTightStyle ? 42 : 36;
    base.mid = isTightStyle ? -4 : -3;
  }

  if (!bands || !Number.isFinite(bands.mud) || !Number.isFinite(bands.body) || bands.body < -75) {
    return base;
  }

  const clamp = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)) * 2) / 2;
  const mudExcess = bands.mud - bands.body;
  const subExcess = bands.sub - bands.body;
  const highExcess = bands.high - bands.body;

  if (id === "chords" || id === "melody" || id === "you" || id === "snare") {
    if (subExcess > 2) base.hpf = Math.min(260, Math.round((base.hpf + 30) / 10) * 10);
    if (mudExcess > 1.5) base.mid = clamp(base.mid - Math.min(4, mudExcess * 0.65), -8, 6);
    if (id === "chords" && mudExcess > 2) base.low = clamp(base.low - Math.min(3, mudExcess * 0.5), -8, 4);
  } else if (id === "bass" || id === "kick") {
    if (mudExcess > 3) base.mid = clamp(base.mid - Math.min(3.5, (mudExcess - 2) * 0.6), -8, 4);
  } else if (id === "hihat" || id === "ride" || id === "crash") {
    if (highExcess > 4) base.high = clamp(base.high - Math.min(3.5, (highExcess - 3) * 0.5), -8, 4);
    if (mudExcess > 0) base.hpf = Math.min(500, Math.round((base.hpf + 40) / 10) * 10);
  }

  if (id === "melody" && highExcess < -6) base.high = clamp(base.high + 1.5, -6, 6);
  return base;
}

/**
 * Updates a slow-moving channel auto-trim (in dB) from pre-fader RMS without pumping rests.
 * Holds steady below -40 dBFS or inside a ±1.2 dB deadzone, trims down faster than up, and clamps to [-8, +6] dB.
 */
export function stepAutoGain(currentDb: number, rms: number, targetDb: number, dtSec: number): number {
  if (rms < 0.01 || dtSec <= 0) return currentDb;
  return smoothAutoDb(currentDb, 20 * Math.log10(rms), targetDb, -8, 6, dtSec);
}

/**
 * Adjusts a channel's actual fader position (0..150) toward `targetDb + biasDb` from raw pre-fader RMS.
 * Gates on raw signal (< -40 dBFS) so resting or turned-down instruments never pump, and respects user fader bias.
 */
export function stepFaderAuto(
  currentVol: number,
  rawRms: number,
  targetDb: number,
  biasDb: number,
  dtSec: number,
  bounds: readonly [number, number] = [-8, 6],
  downTau = 1.4,
): number {
  if (rawRms < 0.01 || dtSec <= 0 || currentVol <= 0) return currentVol;
  const currDb = faderDb(currentVol);
  const levelDb = 20 * Math.log10(rawRms) + currDb;
  const minDb = Math.max(-36, bounds[0] + biasDb);
  const maxDb = Math.min(MAX_FADER_DB, bounds[1] + biasDb);
  return dbToFader(smoothAutoDb(currDb, levelDb, targetDb + biasDb, minDb, maxDb, dtSec, downTau));
}

/** Smoothly pulls down master headroom below `ceilingDb` if peaks exceed -1.8 dBFS (0.81), preventing clipping cleanly. */
export function stepMasterGuard(currentDb: number, peak: number, dtSec: number, ceilingDb = 0): number {
  if (dtSec <= 0 || !Number.isFinite(currentDb)) return currentDb;
  const ceiling = 0.81;
  const minDb = Math.max(-24, ceilingDb - 10);
  if (peak > ceiling) {
    const overDb = 20 * Math.log10(peak / ceiling);
    const target = Math.max(minDb, currentDb - overDb);
    const alpha = 1 - Math.exp(-dtSec / 0.12);
    return Math.min(ceilingDb, Math.max(minDb, currentDb + (target - currentDb) * alpha));
  }
  if (currentDb < ceilingDb && peak < 0.65) {
    const alpha = 1 - Math.exp(-dtSec / 4.5);
    return Math.min(ceilingDb, currentDb + (ceilingDb - currentDb) * alpha);
  }
  return Math.min(ceilingDb, currentDb);
}
