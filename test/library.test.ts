import { describe, expect, it } from "vitest";
import { duplicatePiece, readBackup, renameSetlist, search } from "../src/songs/library";
import type { Piece } from "../src/songs/piece";

const sample: Piece[] = [
  { title: "Zeta Blues", chart: "Bb7", ending: "Bb7", feels: ["swing", "swing", "swing"], hits: [], style: "Blues", key: "Bb", tempo: 120, tags: ["jam"] },
  { title: "Alpha Tune", chart: "Cmaj7", ending: "Cmaj7", feels: ["swing", "swing", "swing"], hits: [], style: "Ballad", key: "C", tempo: 72, tags: ["ballad"] },
  { title: "Mid Tempo", chart: "F7", ending: "F7", feels: ["swing", "swing", "swing"], hits: [], style: "Swing", key: "F", tempo: 168, tags: ["jam"] },
];

describe("library repertoire helpers", () => {
  it("sorts by key, style, and tempo and filters favorites", () => {
    expect(search(sample, {}, { text: "", tag: "", setlist: "", sort: "tempo-asc" }).map((p) => p.title)).toEqual([
      "Alpha Tune",
      "Zeta Blues",
      "Mid Tempo",
    ]);
    expect(search(sample, {}, { text: "", tag: "", setlist: "", sort: "tempo-desc" })[0].title).toBe("Mid Tempo");
    expect(search(sample, {}, { text: "", tag: "", setlist: "", sort: "style" })[0].title).toBe("Alpha Tune");

    const favs = new Set(["my:Zeta Blues"]);
    expect(search(sample, {}, { text: "", tag: "", setlist: "", onlyFavorites: true, favorites: favs }).map((p) => p.title)).toEqual([
      "Zeta Blues",
    ]);
  });

  it("renames setlists and duplicates pieces with unique titles", () => {
    const renamed = renameSetlist({ Gig: ["Zeta Blues", "Alpha Tune"] }, "Gig", "Friday Gig");
    expect(renamed["Friday Gig"]).toEqual(["Zeta Blues", "Alpha Tune"]);
    expect(renamed.Gig).toBeUndefined();

    const { library, copy } = duplicatePiece(sample, sample[0]);
    expect(copy.title).toBe("Zeta Blues (copy)");
    expect(library).toHaveLength(sample.length + 1);
    const second = duplicatePiece(library, sample[0]);
    expect(second.copy.title).toBe("Zeta Blues (copy 2)");
  });

  it("reads full backups including practice data and stays backwards-compatible", () => {
    const legacy = readBackup({ pieces: sample, setlists: { Gig: ["Zeta Blues"] } });
    expect(legacy.pieces).toHaveLength(3);
    expect(legacy.practice).toBeUndefined();

    const full = readBackup({
      pieces: sample,
      setlists: {},
      practice: { favorites: ["my:Zeta Blues"], practiceInst: "bass" },
    });
    expect(full.practice?.favorites).toEqual(["my:Zeta Blues"]);
    expect(full.practice?.practiceInst).toBe("bass");
  });
});
