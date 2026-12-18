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

export interface ChannelSettings {
  /** Fader in percent of the built-in level, 0–150. */
  volume: number;
  /** -100 (left) to 100 (right). */
  pan: number;
  /** Reverb send, 0–100. */
  reverb: number;
  mute: boolean;
  solo: boolean;
}

export interface MixSettings {
  master: number;
  channels: Record<ChannelId, ChannelSettings>;
}

const REVERB: Partial<Record<ChannelId, number>> = { melody: 24, you: 10, chords: 24, ride: 16, crash: 16 };

export function defaultMix(): MixSettings {
  const channels = Object.fromEntries(
    CHANNELS.map(({ id }) => [id, { volume: 100, pan: 0, reverb: REVERB[id] ?? 0, mute: false, solo: false }]),
  ) as Record<ChannelId, ChannelSettings>;
  return { master: 100, channels };
}

/** Reads stored settings; anything missing or out of range keeps the default. */
export function readMix(data: unknown): MixSettings {
  const mix = defaultMix();
  const stored = (data ?? {}) as { master?: unknown; channels?: Record<string, Partial<ChannelSettings>> };
  const number = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === "number" && value >= min && value <= max ? value : fallback;
  mix.master = number(stored.master, 0, 150, mix.master);
  for (const { id } of CHANNELS) {
    const from = stored.channels?.[id];
    const to = mix.channels[id];
    if (!from) continue;
    to.volume = number(from.volume, 0, 150, to.volume);
    to.pan = number(from.pan, -100, 100, to.pan);
    to.reverb = number(from.reverb, 0, 100, to.reverb);
    to.mute = from.mute === true;
    to.solo = from.solo === true;
  }
  return mix;
}

/** Amplitude factor of a fader position: a squared law, so the lower half of the fader stays usable. */
export const faderGain = (volume: number) => (volume / 100) ** 2;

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
