import { describe, expect, it } from "vitest";
import { decodeWav, encodeWav } from "../src/audio/wav";

describe("WAV files", () => {
  it("writes and reads a mono recording", () => {
    const samples = Int16Array.from([0, 1000, -1000, 32767, -32768]);
    const back = decodeWav(encodeWav(samples, 44100));
    expect(back.rate).toBe(44100);
    expect(Array.from(back.samples).map((x) => Math.round(x * 32768))).toEqual([0, 1000, -1000, 32767, -32768]);
  });

  it("averages the channels of a stereo file", () => {
    const bytes = new Uint8Array(44 + 8);
    const view = new DataView(bytes.buffer);
    [..."RIFF"].forEach((c, i) => view.setUint8(i, c.charCodeAt(0)));
    [..."WAVEfmt "].forEach((c, i) => view.setUint8(8 + i, c.charCodeAt(0)));
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 2, true);
    view.setUint32(24, 48000, true);
    view.setUint16(34, 16, true);
    [..."data"].forEach((c, i) => view.setUint8(36 + i, c.charCodeAt(0)));
    view.setUint32(40, 8, true);
    [16384, 0, -16384, -16384].forEach((v, i) => view.setInt16(44 + i * 2, v, true));
    const { samples, rate } = decodeWav(bytes);
    expect(rate).toBe(48000);
    expect(Array.from(samples)).toEqual([0.25, -0.5]);
  });

  it("refuses a file that is not a WAV file", () => {
    expect(() => decodeWav(new Uint8Array(100))).toThrow("Not a WAV file");
  });
});
