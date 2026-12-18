import { describe, expect, it } from "vitest";
import { contrastCurve, focusCurve, presetCurves, shapeContour, tiltCurve } from "../src/engine/curves";

describe("global trend and musical form helpers", () => {
  it("tilts a curve upward or downward while preserving midpoint and bounds", () => {
    const flat = [0.5, 0.5, 0.5, 0.5, 0.5];
    const rising = tiltCurve(flat, 0.5);
    const falling = tiltCurve(flat, -0.5);
    expect(rising[0]).toBeLessThan(rising[4]);
    expect(falling[0]).toBeGreaterThan(falling[4]);
    expect(rising[2]).toBeCloseTo(0.5);
    for (const v of [...rising, ...falling]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("shifts climax mass later while still easing off softly at the end", () => {
    const base = Array<number>(16).fill(0.5);
    const late = focusCurve(base, 0.9);
    const peakIndex = late.indexOf(Math.max(...late));
    expect(peakIndex).toBeGreaterThan(9);
    expect(peakIndex).toBeLessThan(15);
    expect(late[15]).toBeLessThan(late[peakIndex]);
  });

  it("adjusts dynamic contrast around the mean without changing the mean", () => {
    const base = [0.2, 0.4, 0.6, 0.8];
    const calm = contrastCurve(base, -1);
    const wide = contrastCurve(base, 1);
    const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
    expect(spread(calm)).toBeLessThan(spread(base));
    expect(spread(wide)).toBeGreaterThan(spread(base));
  });

  it("shapes a curve into headSolo, latePeak, arch, waves, or flat contours", () => {
    const base = [0.2, 0.4, 0.6, 0.8, 0.5, 0.5, 0.5, 0.5];
    const headSolo = shapeContour(base, "headSolo");
    const latePeak = shapeContour(base, "latePeak");
    const arch = shapeContour(base, "arch");
    const waves = shapeContour(base, "waves");
    const flat = shapeContour(base, "flat");

    expect(headSolo[5]).toBeGreaterThan(headSolo[0]);
    expect(latePeak[5]).toBeGreaterThan(latePeak[1]);
    expect(latePeak[7]).toBeLessThan(latePeak[5]);
    expect(arch[3]).toBeGreaterThan(arch[0]);
    expect(arch[3]).toBeGreaterThan(arch[7]);
    expect(waves.some((v, i) => i > 0 && v < waves[i - 1])).toBe(true);
    expect(new Set(flat).size).toBe(1);
  });

  it("builds individual rises per soloist span in soloRises and headSolos", () => {
    // 1 Theme, 2 choruses Soloist 1, 2 choruses Soloist 2, 1 Theme = 6 choruses x 12 bars
    const formInfo = { themes: [0, 5], soloists: [undefined, 0, 0, 1, 1, undefined] };
    const curves = presetCurves("soloRises", 6, 12, 1, formInfo);
    // Soloist 1 rises from bar 12..32, then Soloist 2 resets lower at bar 36 and rises again.
    expect(curves.intensity[32]).toBeGreaterThan(curves.intensity[12]);
    expect(curves.intensity[36]).toBeLessThan(curves.intensity[32]);
    expect(curves.intensity[56]).toBeGreaterThan(curves.intensity[36]);
    // Out-head settles calmly on the final bar.
    expect(curves.intensity[71]).toBeLessThan(curves.intensity[56]);
  });

  it("supports latePeak, aaba, trading, and breakdown presets", () => {
    const late = presetCurves("latePeak", 3, 12);
    expect(late.intensity[25]).toBeGreaterThan(late.intensity[4]);
    expect(late.intensity[35]).toBeLessThan(late.intensity[25]);

    const trading = presetCurves("trading", 2, 16);
    expect(trading.kicks[5]).toBeGreaterThan(trading.kicks[1]);

    const aaba = presetCurves("aaba", 1, 32);
    expect(aaba.color[20]).toBeGreaterThan(aaba.color[4]);

    const breakdown = presetCurves("breakdown", 3, 12);
    expect(breakdown.bassSpace[16]).toBeGreaterThan(breakdown.bassSpace[3]);
  });
});
