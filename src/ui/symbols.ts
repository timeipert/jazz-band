// Chord symbols as they are written on lead sheets: B♭Δ7, F−7, Bø7, B°7.

export function prettyChord(symbol: string): string {
  const slash = /^(.*)\/([A-G][#b]?)$/.exec(symbol);
  if (slash) return `${prettyChord(slash[1])}/${slash[2].replace("b", "♭").replace("#", "♯")}`;
  const match = /^([A-G])([#b]?)(.*)$/.exec(symbol);
  if (!match) return symbol;
  const [, letter, accidental, suffix] = match;
  const sign = accidental === "b" ? "♭" : accidental === "#" ? "♯" : "";
  const tail = suffix
    .replace(/^maj|^\^/, "Δ")
    .replace(/^m7b5$|^ø7?$/, "ø7")
    .replace(/^dim|^o(?=7)/, "°")
    .replace(/^m(?!aj)|^-/, "−")
    .replace("−^", "−Δ")
    .replace(/(?<=\d)b|^b|b(?=\d)/g, "♭")
    .replace(/#/g, "♯");
  return letter + sign + tail;
}

/** The symbols of a bar as a lead sheet writes them: a held chord becomes a slash. */
export const barSymbols = (symbols: string[], name: (symbol: string) => string = prettyChord): string[] =>
  symbols.map((s, i) => (i > 0 && s === symbols[i - 1] ? "/" : name(s)));
