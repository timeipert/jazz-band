// Reading and writing WAV files (RIFF, uncompressed), so a recording can be saved from the
// page and read again by the analysis script. Mono 16-bit is written; 16, 24 and 32-bit
// integer and 32-bit float files with any number of channels are read (channels are averaged).

/** A mono recording as 16-bit integers (or floats between -1 and 1) in a WAV file. */
export function encodeWav(samples: Int16Array | Float32Array, rate: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(44 + samples.length * 2));
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = samples instanceof Int16Array ? samples[i] : Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767);
    view.setInt16(44 + i * 2, v, true);
  }
  return bytes;
}

/** The samples of a WAV file as floats between -1 and 1, and its sample rate. Throws on other formats. */
export function decodeWav(bytes: Uint8Array): { rate: number; samples: Float32Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a WAV file.");
  let format = 0;
  let channels = 0;
  let rate = 0;
  let bits = 0;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (tag(at) === "fmt ") {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      rate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      // WAVE_FORMAT_EXTENSIBLE: the real format is in the first two bytes of the sub-format.
      if (format === 0xfffe && size >= 26) format = view.getUint16(body + 24, true);
    } else if (tag(at) === "data") {
      if (!channels || !rate) throw new Error("The WAV file has no format chunk before its data.");
      const available = Math.min(size, bytes.length - body);
      const width = bits / 8;
      if (!((format === 1 && (bits === 16 || bits === 24 || bits === 32 || bits === 8)) || (format === 3 && bits === 32))) throw new Error(`Unsupported WAV format (${format}, ${bits} bits).`);
      const frames = Math.floor(available / (width * channels));
      const out = new Float32Array(frames);
      for (let f = 0; f < frames; f++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          const p = body + (f * channels + c) * width;
          sum += format === 3 ? view.getFloat32(p, true) : bits === 16 ? view.getInt16(p, true) / 32768 : bits === 8 ? (view.getUint8(p) - 128) / 128 : bits === 24 ? ((view.getUint8(p) | (view.getUint8(p + 1) << 8) | (view.getInt8(p + 2) << 16)) / 8388608) : view.getInt32(p, true) / 2147483648;
        }
        out[f] = sum / channels;
      }
      return { rate, samples: out };
    }
    at = body + size + (size % 2);
  }
  throw new Error("The WAV file has no data.");
}
