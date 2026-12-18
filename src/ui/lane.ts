// The lane "Your playing": the notes that the player played, as small bars at their
// pitch, over the beats of the two sounding bars, or over the last seconds when the band
// does not play. Black and white: the pitch is the height, the loudness the opacity.

export interface LaneNote {
  /** Start and end on the horizontal axis (beats or seconds). */
  from: number;
  to: number;
  /** Absent for an unpitched hit. */
  midi?: number;
  velocity: number;
}

export interface LaneSpan {
  from: number;
  to: number;
  /** Positions of the thin vertical lines (the beats). */
  marks: number[];
}

export function drawLane(canvas: HTMLCanvasElement, notes: LaneNote[], span: LaneSpan, now?: number): void {
  const scale = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const color = getComputedStyle(canvas).color;
  const x = (position: number) => ((position - span.from) / (span.to - span.from)) * width;

  ctx.fillStyle = color;
  ctx.globalAlpha = 0.18;
  for (const mark of span.marks) ctx.fillRect(Math.round(x(mark)), 0, 1, height);

  const inside = notes.filter((n) => n.to >= span.from && n.from <= span.to);
  const pitched = inside.flatMap((n) => (n.midi === undefined ? [] : [n.midi]));
  // The pitch axis fits the notes shown: at least an octave, with a little room.
  const centre = pitched.length ? (Math.min(...pitched) + Math.max(...pitched)) / 2 : 66;
  const half = Math.max(6, pitched.length ? (Math.max(...pitched) - Math.min(...pitched)) / 2 + 2 : 6);
  const y = (midi: number) => height - 6 - ((midi - (centre - half)) / (2 * half)) * (height - 12);

  for (const n of inside) {
    ctx.globalAlpha = 0.35 + (0.65 * n.velocity) / 127;
    const left = Math.max(0, x(n.from));
    if (n.midi === undefined) {
      ctx.fillRect(Math.round(left) - 1, height * 0.3, 3, height * 0.4);
    } else {
      ctx.fillRect(left, y(n.midi) - 3, Math.max(3, Math.min(width, x(n.to)) - left), 6);
    }
  }
  if (now !== undefined && now >= span.from && now <= span.to) {
    ctx.globalAlpha = 0.6;
    ctx.fillRect(Math.round(x(now)), 0, 1, height);
  }
  ctx.globalAlpha = 1;
}
