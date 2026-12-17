// Chord symbols as they are written on lead sheets: B♭Δ7, F−7, Bø7, B°7.

export function prettyChord(symbol: string): string {
  const match = /^([A-G])([#b]?)(.*)$/.exec(symbol);
  if (!match) return symbol;
  const [, letter, accidental, suffix] = match;
  const sign = accidental === "b" ? "♭" : accidental === "#" ? "♯" : "";
  const tail = suffix
    .replace(/^maj|^\^/, "Δ")
    .replace(/^m7b5$|^ø7?$/, "ø7")
    .replace(/^dim|^o(?=7)/, "°")
    .replace(/^m(?!aj)|^-/, "−")
    .replace(/(?<=\d)b|^b|b(?=\d)/g, "♭")
    .replace(/#/g, "♯");
  return letter + sign + tail;
}
