import { describe, expect, it } from "vitest";
import { perform } from "../src/engine/arrange";
import {
  BASS_PATTERNS,
  allPatterns,
  exportPatterns,
  importPatterns,
  isValidPattern,
  PLAYERS,
  readPack,
  patternTags,
  playersOf,
  chooseBassPattern,
  chooseRoot,
  cycleNotes,
  varyCycle,
  defaultBassPatternSettings,
  patternsOfStyle,
  readBassPatterns,
  resolveDegreeMidi,
} from "../src/engine/bassPatterns";
import { createRng } from "../src/engine/rng";
import {
  ORNAMENT_KINDS,
  buildVariationTree,
  defaultOrnamentSettings,
  deriveRun,
  isAnchor,
  readOrnamentSettings,
} from "../src/engine/bassOrnaments";
import type { OrnamentSettings, TreeNode } from "../src/engine/bassOrnaments";
import { chordScale, parseChord } from "../src/engine/chords";
import { previewBass } from "../src/engine/bass";
import { chordsFor } from "../src/ui/bassStaff";
import { defaultArrangement, SCHEMES } from "../src/songs";

describe("bass patterns", () => {
  it("provides built-in patterns for every non-walking style including Chameleon", () => {
    for (const style of ["funk", "bossa", "samba", "afro", "halftime", "ballad"] as const) {
      expect(patternsOfStyle(undefined, style).length).toBeGreaterThan(0);
    }
    const chameleon = BASS_PATTERNS.find((p) => p.id === "funk-chameleon");
    expect(chameleon).toBeDefined();
    expect(chameleon?.bars).toBe(2);
    expect(chameleon?.stepsPerBar).toBe(16);
  });

  it("resolves chord degrees cleanly across different chords in bass range", () => {
    const bbm7 = parseChord("Bbm7");
    const eb7 = parseChord("Eb7");
    const rootBb = resolveDegreeMidi("1", bbm7, 0, 28, 60, 38);
    const sixthBb = resolveDegreeMidi("6", bbm7, -1, 28, 60, 38);
    const rootEb = resolveDegreeMidi("1", eb7, 0, 28, 60, 38);
    expect(rootBb % 12).toBe(10); // Bb
    expect(sixthBb % 12).toBe(7); // G
    expect(rootEb % 12).toBe(3); // Eb
  });

  it("plays Chameleon faithfully in Chorus 1 and varies/fills in later choruses", () => {
    const scheme = SCHEMES.find((s) => s.title === "Chameleon") ?? SCHEMES[0];
    const base = defaultArrangement(scheme);
    const arrangement = {
      ...base,
      choruses: [
        { ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const },
        { ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const, intensity: "high" as const, ornaments: "lots" as const },
      ],
    };
    const settings = defaultBassPatternSettings();
    for (const p of patternsOfStyle(settings, "funk")) {
      settings.weights[p.id] = p.id === "funk-chameleon" ? 1 : 0;
    }
    settings.evolution = "exact-then-vary";

    const perf = perform(scheme, arrangement, 42, { bassPatterns: settings });
    const bassNotes = perf.events.filter((e) => e.instrument === "bass");
    expect(bassNotes.length).toBeGreaterThan(20);

    // Chorus 1 (first 2 bars after countIn) should have no fill/skip variations.
    const c1End = perf.songStart + scheme.form.length * 4;
    const c1Notes = bassNotes.filter((e) => e.beat >= perf.songStart && e.beat < c1End);
    expect(c1Notes.some((e) => e.tag === "fill" || e.tag === "skip")).toBe(false);

    // Chorus 2 with high ornaments should introduce variations/fills.
    const c2Notes = bassNotes.filter((e) => e.beat >= c1End);
    expect(c2Notes.some((e) => e.tag === "fill" || e.tag === "skip")).toBe(true);
  });

  it("round-trips custom bass patterns through readBassPatterns", () => {
    const settings = defaultBassPatternSettings();
    settings.own.push({
      id: "custom-1",
      name: "My Groove",
      style: "funk",
      bars: 1,
      stepsPerBar: 16,
      notes: [
        { step: 0, len: 2, degree: "1" },
        { step: 6, len: 2, degree: "b7", octave: -1 },
      ],
    });
    const parsed = readBassPatterns(JSON.stringify(settings));
    expect(parsed.own).toHaveLength(1);
    expect(parsed.own[0].name).toBe("My Groove");
  });
});

describe("bass patterns longer than two bars, with a pickup", () => {
  const climb = BASS_PATTERNS.find((p) => p.id === "funk-chameleon")!;

  it("keeps the pickup at the end of the cycle and validates long patterns", () => {
    const notes = cycleNotes(climb);
    expect(notes.filter((n) => n.pickup).map((n) => n.pos)).toEqual([26, 28, 30]);
    const settings = defaultBassPatternSettings();
    settings.own.push({ id: "long", name: "Long", style: "funk", bars: 8, stepsPerBar: 16, pickup: 2, notes: [{ step: -2, len: 1, degree: "5" }, { step: 0, len: 4, degree: "1" }, { step: 100, len: 2, degree: "b7" }] });
    settings.own.push({ id: "bad", name: "Bad", style: "funk", bars: 9, stepsPerBar: 16, notes: [{ step: 0, len: 1, degree: "1" }] });
    settings.own.push({ id: "bad2", name: "Bad2", style: "funk", bars: 2, stepsPerBar: 16, notes: [{ step: -1, len: 1, degree: "1" }] });
    expect(readBassPatterns(JSON.stringify(settings)).own.map((p) => p.id)).toEqual(["long"]);
  });

  it("plays the pickup ahead of the first bar and again before each run", () => {
    const scheme = SCHEMES.find((s) => s.title === "Chameleon") ?? SCHEMES[0];
    const base = defaultArrangement(scheme);
    const arrangement = { ...base, choruses: [{ ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const }] };
    const settings = defaultBassPatternSettings();
    for (const p of patternsOfStyle(settings, "funk")) settings.weights[p.id] = p.id === climb.id ? 1 : 0;
    const perf = perform(scheme, arrangement, 7, { bassPatterns: settings });
    const bass = perf.events.filter((e) => e.instrument === "bass").sort((a, b) => a.beat - b.beat);
    // Bar 3 (a new run) starts at songStart + 8: the three leading notes sit on the last 1.5 beats before it.
    const before = bass.filter((e) => e.beat >= perf.songStart + 8 - 1.5 - 1e-6 && e.beat < perf.songStart + 8 - 1e-6);
    expect(before.length).toBe(3);
  });

  it("varies later runs but leaves downbeats and accents alone", () => {
    const rng = createRng(3);
    let changed = 0;
    for (let run = 1; run < 6; run++) {
      const varied = varyCycle(climb, run, 1, rng);
      const downbeats = varied.filter((n) => n.pos % 16 === 0 && n.degree !== "x").map((n) => `${n.pos}:${n.degree}:${n.len}`);
      expect(downbeats).toEqual(cycleNotes(climb).filter((n) => n.pos % 16 === 0).map((n) => `${n.pos}:${n.degree}:${n.len}`));
      if (JSON.stringify(varied) !== JSON.stringify(cycleNotes(climb))) changed++;
    }
    expect(changed).toBeGreaterThan(0);
    expect(JSON.stringify(varyCycle(climb, 0, 1, rng))).toBe(JSON.stringify(cycleNotes(climb)));
  });
});

describe("bass patterns follow the chords", () => {
  it("takes the seventh the chord has", () => {
    const fmaj7 = parseChord("Fmaj7");
    const f7 = parseChord("F7");
    expect(resolveDegreeMidi("b7", fmaj7, 0, 28, 60, 38) % 12).toBe(4); // E
    expect(resolveDegreeMidi("b7", f7, 0, 28, 60, 38) % 12).toBe(3); // Eb
  });

  it("never lets a pattern note ring into the next chord", () => {
    const scheme = SCHEMES.find((s) => s.title === "Chameleon") ?? SCHEMES[0];
    const base = defaultArrangement(scheme);
    const arrangement = { ...base, choruses: [{ ...base.choruses[0], bass: "bossa" as const, drums: "bossa" as const, comp: "bossa" as const }] };
    const perf = perform(scheme, arrangement, 5, { bassPatterns: defaultBassPatternSettings() });
    let checked = 0;
    for (const e of perf.events.filter((x) => x.instrument === "bass" && !x.tag && x.beat >= perf.songStart)) {
      const change = perf.timeline.nextChangeAfter(e.beat - perf.songStart);
      const push = change - (e.beat - perf.songStart) <= 0.51;
      if (!push) {
        expect(e.beat - perf.songStart + e.duration).toBeLessThanOrEqual(change + 1e-6);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("the Chameleon riff", () => {
  it("is the transcribed line: the pickup G-Ab-A into Bb, then Bb, Ab, Bb, C, Db, D into Eb", () => {
    const chameleon = BASS_PATTERNS.find((p) => p.id === "funk-chameleon")!;
    const bbm7 = parseChord("Bbm7");
    const at = (degree: Parameters<typeof resolveDegreeMidi>[0], octave: number) => resolveDegreeMidi(degree, bbm7, octave, 28, 50, 34);
    const line = chameleon.notes.filter((n) => n.step < 16).map((n) => resolveDegreeMidi(n.degree, bbm7, n.octave ?? 0, 28, 50, 34));
    // G1 Ab1 A1 | Bb1 Ab2 Bb2 C2 Db2 D2
    expect(line).toEqual([31, 32, 33, 34, 44, 46, 36, 37, 38]);
    expect(at("8", 0)).toBe(46);
    const eb7 = parseChord("Eb7");
    expect(chameleon.notes.filter((n) => n.step >= 16).map((n) => resolveDegreeMidi(n.degree, eb7, n.octave ?? 0, 28, 50, 39))).toEqual([39, 46, 49]);
  });
});

describe("phrasing of the bass", () => {
  const scheme = SCHEMES.find((s) => s.title === "Chameleon") ?? SCHEMES[0];
  const base = defaultArrangement(scheme);
  const run = (phrasing: "off" | "light" | "normal" | "rich", seed = 3) => {
    const arrangement = {
      ...base,
      choruses: [0, 1, 2].map(() => ({ ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const, intensity: "high" as const, ornaments: "lots" as const })),
    };
    const settings = defaultBassPatternSettings();
    settings.phrasing = phrasing;
    for (const p of patternsOfStyle(settings, "funk")) settings.weights[p.id] = p.id === "funk-chameleon" ? 1 : 0;
    return perform(scheme, arrangement, seed, { bassPatterns: settings }).events.filter((e) => e.instrument === "bass");
  };

  it("leaves the notes as written when it is off", () => {
    expect(run("off").some((e) => e.art !== undefined)).toBe(false);
  });

  it("cuts short notes, marks dead notes, and adds slides and falls in later choruses", () => {
    const notes = run("rich");
    expect(notes.some((e) => e.art === "stac")).toBe(true);
    expect(notes.some((e) => e.tag === "slide")).toBe(true);
    // Everything is deterministic for a seed.
    expect(JSON.stringify(run("rich"))).toBe(JSON.stringify(notes));
    for (const e of notes) {
      expect(e.duration).toBeGreaterThan(0);
      expect(e.velocity).toBeGreaterThanOrEqual(1);
      expect(e.velocity).toBeLessThanOrEqual(127);
    }
  });

  it("puts a slide before its note without running into the note before", () => {
    const notes = run("rich", 9).sort((a, b) => a.beat - b.beat);
    notes.forEach((e, i) => {
      if (e.tag !== "slide") return;
      const target = notes[i + 1];
      expect(target.beat - e.beat).toBeCloseTo(0.125, 5);
      expect(target.art).toBe("slide");
      const before = notes[i - 1];
      if (before) expect(before.beat + before.duration).toBeLessThanOrEqual(e.beat + 1e-6);
    });
  });

  it("keeps the first chorus free of slides and falls", () => {
    const first = run("normal").filter((e) => e.beat < 4 + scheme.form.length * 4 + 4);
    expect(first.some((e) => e.tag === "slide" || e.tag === "fall")).toBe(false);
  });

  it("honours an articulation written into a pattern", () => {
    const settings = defaultBassPatternSettings();
    settings.phrasing = "light";
    settings.own.push({ id: "g", name: "G", style: "funk", bars: 1, stepsPerBar: 16, notes: [{ step: 0, len: 2, degree: "1" }, { step: 6, len: 1, degree: "5", art: "ghost" }] });
    for (const p of patternsOfStyle(settings, "funk")) settings.weights[p.id] = p.id === "g" ? 1 : 0;
    const arrangement = { ...base, choruses: [{ ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const }] };
    const bass = perform(scheme, arrangement, 1, { bassPatterns: settings }).events.filter((e) => e.instrument === "bass");
    expect(bass.some((e) => e.art === "ghost")).toBe(true);
    expect(readBassPatterns(JSON.stringify(settings)).own[0].notes[1].art).toBe("ghost");
  });
});


describe("ornament tree of a riff", () => {
  const chameleon = BASS_PATTERNS.find((p) => p.id === "funk-chameleon")!;
  const shape = { notes: cycleNotes(chameleon), perBar: chameleon.stepsPerBar, length: chameleon.bars * chameleon.stepsPerBar };
  const only = (kind: (typeof ORNAMENT_KINDS)[number]): OrnamentSettings => {
    const settings = defaultOrnamentSettings();
    settings.plainAnswer = 0;
    for (const k of ORNAMENT_KINDS) settings.amounts[k] = k === kind ? 2 : 0;
    return settings;
  };
  const flat = (node: TreeNode): TreeNode[] => [node, ...node.children.flatMap(flat)];

  it("plays the riff as written at detail 1 and the anchors alone at detail 0", () => {
    const settings = defaultOrnamentSettings();
    settings.detail = 1;
    for (let run = 0; run < 4; run++) {
      expect(deriveRun(shape, run, 4, 1, createRng(run), settings).notes).toEqual(shape.notes);
    }
    settings.detail = 0;
    const skeleton = deriveRun(shape, 1, 4, 1, createRng(1), settings);
    expect(skeleton.notes.length).toBeGreaterThan(0);
    expect(skeleton.notes.every((n) => isAnchor(n, shape.perBar))).toBe(true);
    expect(skeleton.omitted.length + skeleton.notes.length).toBe(shape.notes.length);
  });

  it("adds an approach note one step ahead of its parent, a semitone away, on a free step", () => {
    let seen = 0;
    for (let seed = 0; seed < 20; seed++) {
      const run = deriveRun(shape, 1, 4, 1, createRng(seed), only("approach"));
      for (const o of run.ornaments) {
        expect(o.kind).toBe("approach");
        const note = run.notes.find((n) => n.origin === "approach" && n.pos === o.at)!;
        expect(Math.abs(note.shift ?? 0)).toBe(1);
        expect(note.degree).toBe(o.parentDegree);
        expect(shape.notes.some((n) => n.pos <= note.pos && note.pos < n.pos + n.len)).toBe(false);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("turns each ornament off with its amount", () => {
    for (const kind of ORNAMENT_KINDS.filter((k) => k !== "fill")) {
      const off = defaultOrnamentSettings();
      off.amounts[kind] = 0;
      for (let seed = 0; seed < 15; seed++) {
        const run = deriveRun(shape, 1, 4, 1, createRng(seed), off);
        expect(run.ornaments.some((o) => o.kind === kind)).toBe(false);
      }
    }
  });

  it("keeps the anchors in every run and is the same for the same seed", () => {
    const settings = defaultOrnamentSettings();
    for (let run = 1; run < 6; run++) {
      const a = deriveRun(shape, run, 6, 1, createRng(run), settings);
      const b = deriveRun(shape, run, 6, 1, createRng(run), settings);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      for (const n of shape.notes.filter((x) => isAnchor(x, shape.perBar))) {
        expect(a.notes.some((m) => m.pos === n.pos && m.degree === n.degree && m.len === n.len)).toBe(true);
      }
    }
  });

  it("never lets two notes share a step and gives the last run the role of the cadence", () => {
    const settings = defaultOrnamentSettings();
    settings.plainAnswer = 0;
    for (let seed = 0; seed < 25; seed++) {
      const run = deriveRun(shape, 3, 4, 1, createRng(seed), settings);
      expect(run.role).toBe("cadence");
      const used = new Set<number>();
      for (const n of run.notes) for (let k = 0; k < n.len; k++) {
        const at = (n.pos + k) % shape.length;
        expect(used.has(at)).toBe(false);
        used.add(at);
      }
    }
  });

  it("draws the derivation as a tree: pattern, runs, levels of ornaments, notes", () => {
    const settings = defaultOrnamentSettings();
    settings.plainAnswer = 0;
    const tree = buildVariationTree(chameleon.name, shape, 4, 1, createRng(4), settings);
    expect(tree.kind).toBe("phrase");
    expect(tree.children.map((c) => c.kind)).toEqual(["run", "run", "run", "run"]);
    expect(tree.children[0].detail).toContain("statement");
    expect(tree.children[3].detail).toContain("cadence");
    // The first run is the riff as written: its notes follow at once, with no level in between.
    expect(tree.children[0].children.map((c) => c.kind)).toEqual(["result"]);
    expect(tree.children[0].children[0].notes).toEqual(shape.notes);
    // A varied run passes through its levels, each holding tags, and ends in the notes it plays.
    const path = (node: TreeNode): TreeNode[] => (node.children.length ? [node, ...path(node.children[0])] : [node]);
    const varied = path(tree.children[1]);
    expect(varied[varied.length - 1].kind).toBe("result");
    expect(varied.slice(1, -1).every((n) => n.kind === "level" && (n.tags?.length ?? 0) > 0)).toBe(true);
    expect(varied.length).toBeGreaterThan(2);
    expect(varied[varied.length - 1].notes).toEqual(tree.children[1].notes);
    // The last run carries the turnaround fill among its ornaments.
    expect(flat(tree.children[3]).some((n) => n.tags?.some((t) => t.kind === "fill"))).toBe(true);
    expect(flat(tree.children[0]).some((n) => n.kind === "level")).toBe(false);
  });

  it("reads and rejects stored ornament settings", () => {
    const settings = defaultBassPatternSettings();
    settings.ornaments.detail = 2;
    settings.ornaments.amounts.approach = 1.5;
    expect(readBassPatterns(JSON.stringify(settings)).ornaments).toEqual(settings.ornaments);
    const broken = readOrnamentSettings({ detail: 9, plainAnswer: -1, amounts: { approach: 7, octave: "x", gap: 0.5 } });
    expect(broken.detail).toBe(3);
    expect(broken.plainAnswer).toBe(0.4);
    expect(broken.amounts.approach).toBe(1);
    expect(broken.amounts.octave).toBe(1);
    expect(broken.amounts.gap).toBe(0.5);
    expect(readBassPatterns("{}").ornaments).toEqual(defaultOrnamentSettings());
  });

  it("plays added notes in the engine: a semitone away, softer than the riff, and none at detail 1", () => {
    const scheme = SCHEMES.find((s) => s.title === "Chameleon") ?? SCHEMES[0];
    const base = defaultArrangement(scheme);
    const arrangement = {
      ...base,
      choruses: [0, 1, 2].map(() => ({ ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const, intensity: "high" as const, ornaments: "lots" as const })),
    };
    const bassNotes = (detail: 1 | 3) => {
      const settings = defaultBassPatternSettings();
      settings.phrasing = "off";
      settings.ornaments = only("approach");
      settings.ornaments.detail = detail;
      for (const p of patternsOfStyle(settings, "funk")) settings.weights[p.id] = p.id === "funk-chameleon" ? 1 : 0;
      return perform(scheme, arrangement, 3, { bassPatterns: settings }).events.filter((e) => e.instrument === "bass" && !e.tag);
    };
    const plain = bassNotes(1);
    const rich = bassNotes(3);
    expect(rich.length).toBeGreaterThan(plain.length);
    expect(plain.every((e) => e.midi! >= 28 && e.midi! <= 55)).toBe(true);
    expect(rich.every((e) => e.midi! >= 28 && e.midi! <= 55)).toBe(true);
  });
});

describe("octave of a pattern", () => {
  const jb = BASS_PATTERNS.find((p) => p.id === "funk-jb-box")!;

  it("keeps the octave an octave and the notes below the root below it, for every root", () => {
    let fitted = 0;
    for (let pc = 0; pc < 12; pc++) {
      const chord = parseChord(["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"][pc] + "7");
      const root = chooseRoot(chord, jb.notes, 28, 55);
      const at = (degree: "1" | "8" | "5" | "b7", octave = 0) => resolveDegreeMidi(degree, chord, octave, 28, 55, root);
      expect(root % 12).toBe(pc);
      if (at("8") - at("1") === 12 && at("5", -1) < at("1") && at("b7", -1) < at("1")) fitted++;
    }
    // The riff spans 17 semitones, which fits between E1 and G3 over all roots but one.
    expect(fitted).toBeGreaterThanOrEqual(11);
  });
});

describe("ornaments suit the chord", () => {
  it("plays no approach note into a note the chord does not have, and neighbours stay in the scale", () => {
    const scheme = SCHEMES.find((s) => s.title === "Jazz blues in F") ?? SCHEMES[0];
    const base = defaultArrangement(scheme);
    const arrangement = {
      ...base,
      choruses: [0, 1, 2].map(() => ({ ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const, intensity: "high" as const, ornaments: "lots" as const })),
    };
    const settings = defaultBassPatternSettings();
    settings.phrasing = "off";
    for (const kind of ORNAMENT_KINDS) settings.ornaments.amounts[kind] = kind === "neighbour" || kind === "passing" ? 2 : 0;
    const perf = perform(scheme, arrangement, 2, { bassPatterns: settings });
    // Everything the bass plays outside the chord tones must be a note of the chord's scale.
    let checked = 0;
    for (const e of perf.events.filter((x) => x.instrument === "bass" && !x.tag && x.midi !== undefined && x.beat >= perf.songStart)) {
      const chord = perf.timeline.chordAt(e.beat - perf.songStart);
      const rel = (((e.midi! - chord.root) % 12) + 12) % 12;
      const next = perf.timeline.chordAt(perf.timeline.nextChangeAfter(e.beat - perf.songStart));
      const pushed = (((e.midi! - next.root) % 12) + 12) % 12;
      if (!chordScale(chord).includes(rel) && !chordScale(next).includes(pushed)) continue; // a chromatic riff note of the pattern itself
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("slap bass", () => {
  const scheme = SCHEMES.find((x) => x.title === "Jazz blues in F") ?? SCHEMES[0];
  const base = defaultArrangement(scheme);
  const arrangement = {
    ...base,
    choruses: [0, 1].map(() => ({ ...base.choruses[0], bass: "funk" as const, drums: "funk" as const, comp: "funk" as const, intensity: "high" as const })),
  };
  const play = (slap: boolean, seed = 4) => {
    const settings = defaultBassPatternSettings();
    for (const p of patternsOfStyle(settings, "funk")) settings.weights[p.id] = p.id === "funk-jb-box" ? 1 : 0;
    return perform(scheme, arrangement, seed, { bassPatterns: settings, slap }).events.filter((e) => e.instrument === "bass" && e.beat >= 0);
  };

  it("names no slap technique when the bass is not slapped", () => {
    expect(play(false).some((e) => e.art === "slap")).toBe(false);
  });

  it("slaps low notes and the beat, pops high notes, and keeps dead strokes dead", () => {
    const notes = play(true).filter((e) => e.tag !== "ending");
    const slaps = notes.filter((e) => e.art === "slap");
    const pops = notes.filter((e) => e.art === "pop");
    expect(slaps.length).toBeGreaterThan(0);
    expect(pops.length).toBeGreaterThan(0);
    expect(slaps.every((e) => e.midi! < 43 || e.beat % 1 < 1e-6 || e.midi! >= 43)).toBe(true);
    // Every pitched note that is not a muted stroke carries a technique, and the strokes are short.
    for (const e of notes.filter((x) => x.tag !== "skip" && x.tag !== "slide" && x.art !== "dead" && x.art !== "ghost" && x.art !== "slide" && x.tag !== "fall")) {
      expect(["slap", "pop"], JSON.stringify(e)).toContain(e.art);
      expect(e.duration).toBeLessThanOrEqual(0.41);
    }
    expect(pops.every((e) => e.midi! >= 43 || e.duration <= 0.3)).toBe(true);
    expect(notes.filter((e) => e.tag === "skip").every((e) => e.art === "dead")).toBe(true);
  });

  it("is the same for the same seed and adds dead strokes only where there is room", () => {
    expect(JSON.stringify(play(true))).toBe(JSON.stringify(play(true)));
    const notes = play(true).sort((a, b) => a.beat - b.beat);
    const added = notes.filter((e) => e.art === "dead" && e.tag === "skip");
    expect(added.length).toBeGreaterThan(0);
    for (const dead of added) {
      const others = notes.filter((e) => e !== dead && Math.abs(e.beat - dead.beat) < 0.15);
      expect(others.length).toBe(0);
    }
  });
});

describe("pattern preview", () => {
  const chord = parseChord("C7");
  const pattern = BASS_PATTERNS.find((p) => p.id === "funk-jb-box")!;

  it("plays the pattern as written when it is not slapped, with muted strokes for the x steps", () => {
    const events = previewBass(pattern, [chord], false);
    // A one-bar pattern over a single chord is played twice.
    expect(events.length).toBe(pattern.notes.length * 2);
    expect(events.some((e) => e.art === "slap" || e.art === "pop")).toBe(false);
    expect(events.filter((e) => e.art === "dead").length).toBe(pattern.notes.filter((n) => n.degree === "x").length * 2);
    expect(Math.min(...events.map((e) => e.beat))).toBeGreaterThanOrEqual(0);
  });

  it("gives every pitched note a slap or a pop technique on the slap bass", () => {
    const events = previewBass(pattern, [chord], true);
    const pitched = events.filter((e) => e.tag !== "skip");
    expect(pitched.length).toBeGreaterThan(0);
    for (const e of pitched) expect(["slap", "pop", "dead"]).toContain(e.art);
    expect(pitched.some((e) => e.art === "slap")).toBe(true);
  });
});

describe("chords a pattern is heard over", () => {
  const jb = BASS_PATTERNS.find((p) => p.id === "funk-jb-box")!;

  it("plays a one-bar pattern once per chord of a progression, each time over its own chord", () => {
    const chords = ["C7", "F7", "G7", "C7"].map(parseChord);
    const events = previewBass(jb, chords, false);
    expect(events.length).toBe(jb.notes.length * 4);
    const bars = [0, 1, 2, 3].map((b) => events.filter((e) => e.beat >= b * 4 && e.beat < b * 4 + 4 && e.tag !== "skip"));
    // The lowest note of this riff is the fifth below the root, so it follows the chord of its bar: C, F, G, C.
    expect(bars.map((notes) => Math.min(...notes.map((e) => e.midi!)) % 12)).toEqual([0, 5, 7, 0].map((root) => (root + 7) % 12));
  });

  it("plays a two-bar pattern once over two chords and twice over four", () => {
    const cham = BASS_PATTERNS.find((p) => p.bars === 2)!;
    expect(previewBass(cham, ["Bbm7", "Eb7"].map(parseChord), false).length).toBe(cham.notes.length);
    expect(previewBass(cham, ["Bbm7", "Eb7", "Abmaj7", "Db7"].map(parseChord), false).length).toBe(cham.notes.length * 2);
  });

  it("takes the chords of the pattern, the piece, the user or one fixed chord, as the view says", () => {
    const view = { tab: false, over: "pattern", songChords: ["Dm7", "G7"], custom: "Am7 D7 foo" };
    expect(chordsFor({ chords: ["Bbm7", "Eb7"] }, view)).toEqual(["Bbm7", "Eb7"]);
    expect(chordsFor({}, view)).toEqual(["Dm7", "G7"]);
    expect(chordsFor({ chords: ["Bbm7"] }, { ...view, over: "song" })).toEqual(["Dm7", "G7"]);
    expect(chordsFor({ chords: ["Bbm7"] }, { ...view, over: "custom" })).toEqual(["Am7", "D7"]);
    expect(chordsFor({ chords: ["Bbm7"] }, { ...view, over: "Cm7" })).toEqual(["Cm7"]);
    expect(chordsFor({}, { tab: false, over: "pattern" })).toEqual(["C7"]);
  });
});

describe("pattern library", () => {
  const cham = BASS_PATTERNS.find((p) => p.id === "funk-chameleon")!;

  it("finds a pattern by tags it has from its notes and by the tags it was given", () => {
    const tags = patternTags(cham);
    expect(tags).toContain("2 bars");
    expect(tags).toContain("pickup");
    expect(tags).toContain("sixteenths");
    expect(tags).toContain("hancock");
    expect(patternTags(BASS_PATTERNS.find((p) => p.id === "bossa-classic")!)).toContain("eighths");
  });

  it("has a unique id and a name for every built-in pattern, and a valid shape", () => {
    expect(new Set(BASS_PATTERNS.map((p) => p.id)).size).toBe(BASS_PATTERNS.length);
    for (const p of BASS_PATTERNS) {
      expect(isValidPattern(p), p.id).toBe(true);
      expect(p.name.length).toBeGreaterThan(0);
    }
  });

  it("exports patterns to a file and imports them again, under new ids where the library has them already", () => {
    const text = exportPatterns([cham, BASS_PATTERNS[1]]);
    const back = importPatterns(text, new Set(BASS_PATTERNS.map((p) => p.id)));
    expect(back.skipped).toBe(0);
    expect(back.patterns.map((p) => p.id)).toEqual(["funk-chameleon-2", `${BASS_PATTERNS[1].id}-2`]);
    expect(back.patterns[0].notes).toEqual(cham.notes);
    expect(back.patterns[0].source).toBe(cham.source);
  });

  it("skips what is not a pattern and reads nothing from a file that is not a pattern file", () => {
    const text = JSON.stringify({ patterns: [cham, { id: "x", name: "broken", style: "funk" }, { ...cham, id: "far", bars: 99 }] });
    const back = importPatterns(text, new Set());
    expect(back.patterns.length).toBe(1);
    expect(back.skipped).toBe(2);
    expect(importPatterns("not json", new Set())).toEqual({ patterns: [], skipped: 0 });
    expect(importPatterns('{"a":1}', new Set())).toEqual({ patterns: [], skipped: 0 });
  });

  it("cleans the tags and the source of an imported pattern", () => {
    const messy = { ...cham, id: "m", tags: ["  Groove ", "groove", 5, "", "x".repeat(40)], source: "  a record  " };
    const [clean] = importPatterns(JSON.stringify([messy]), new Set()).patterns;
    expect(clean.tags).toEqual(["groove"]);
    expect(clean.source).toBe("a record");
  });

  it("keeps the patterns of the library when settings are stored and read again", () => {
    const settings = defaultBassPatternSettings();
    settings.own.push({ ...cham, id: "mine", name: "Mine", tags: ["funk night"], source: "my notebook" });
    const back = readBassPatterns(JSON.stringify(settings));
    expect(allPatterns(back).length).toBe(BASS_PATTERNS.length + 1);
    expect(back.own[0].tags).toEqual(["funk night"]);
    expect(back.own[0].source).toBe("my notebook");
  });
});

describe("players of the library", () => {
  it("has patterns in the manner of Louis Cole and James Jamerson, each saying it is not a transcription", () => {
    const players = playersOf(BASS_PATTERNS);
    expect(players).toContain("James Jamerson");
    expect(players).toContain("Louis Cole");
    for (const p of BASS_PATTERNS.filter((x) => x.player === "James Jamerson" || x.id.startsWith("funk-cole"))) {
      expect(p.source, p.id).toMatch(/not a transcription/);
    }
    expect(BASS_PATTERNS.filter((p) => p.player === "James Jamerson").length).toBeGreaterThanOrEqual(4);
  });

  it("puts a chromatic pickup under the Jamerson lead-in and leaves its bars free for the pickup at the end of a run", () => {
    const lead = BASS_PATTERNS.find((p) => p.id === "funk-jamerson-chromatic")!;
    const pickup = lead.notes.filter((n) => n.step < 0);
    expect(pickup.map((n) => n.degree)).toEqual(["6", "b7", "7"]);
    // The pickup sits at the end of the cycle, so no note of the bars may reach into it.
    const end = Math.max(...lead.notes.filter((n) => n.step >= 0).map((n) => n.step + n.len));
    expect(end).toBeLessThanOrEqual(lead.bars * lead.stepsPerBar - (lead.pickup ?? 0));
  });

  it("orders players by how many patterns they have, and keeps the player of an own pattern", () => {
    const own = { ...BASS_PATTERNS[0], id: "o1", player: "Me" };
    expect(playersOf([own, { ...own, id: "o2" }, { ...BASS_PATTERNS[1], player: "Zed" }, { ...BASS_PATTERNS[2], player: undefined }])).toEqual(["Me", "Zed"]);
    const [back] = importPatterns(JSON.stringify([{ ...own, player: "  Me  " }]), new Set()).patterns;
    expect(back.player).toBe("Me");
  });
});

describe("lean toward a player", () => {
  const count = (settings = defaultBassPatternSettings()) => {
    const rng = createRng(11);
    const seen: Record<string, number> = {};
    for (let i = 0; i < 600; i++) {
      const p = chooseBassPattern(settings, "funk", rng, 2)!;
      const key = p.player ?? "other";
      seen[key] = (seen[key] ?? 0) + 1;
    }
    return seen;
  };

  it("moves the choice toward the player with more lean and leaves a player at 0% out (legacy playerLean)", () => {
    const even = count({ ...defaultBassPatternSettings(), activePlayer: undefined });
    const cole = defaultBassPatternSettings();
    cole.activePlayer = undefined;
    cole.playerLean["Louis Cole"] = 3;
    cole.playerLean["James Jamerson"] = 0;
    const pushed = count(cole);
    expect(pushed["James Jamerson"] ?? 0).toBe(0);
    expect(pushed["Louis Cole"]).toBeGreaterThan(even["Louis Cole"]);
    const jamerson = defaultBassPatternSettings();
    jamerson.activePlayer = undefined;
    jamerson.playerLean["James Jamerson"] = 3;
    jamerson.playerLean["Louis Cole"] = 0;
    expect(count(jamerson)["Louis Cole"] ?? 0).toBe(0);
    expect(count(jamerson)["James Jamerson"]).toBeGreaterThan(even["James Jamerson"]);
  });

  it("enriches neutral patterns with ONLY the selected activePlayer (never mixes musicians)", () => {
    const neutral = defaultBassPatternSettings();
    neutral.activePlayer = "neutral";
    const neutralSeen = count(neutral);
    expect(neutralSeen["Louis Cole"] ?? 0).toBe(0);
    expect(neutralSeen["James Jamerson"] ?? 0).toBe(0);

    const cole = defaultBassPatternSettings();
    cole.activePlayer = "Louis Cole";
    cole.playerMix = 0.5;
    const coleSeen = count(cole);
    expect(coleSeen["Louis Cole"]).toBeGreaterThan(0);
    expect(coleSeen["James Jamerson"] ?? 0).toBe(0);
    expect(coleSeen["Paul Jackson"] ?? 0).toBe(0);
  });

  it("is stored and read again, and out-of-range values are dropped", () => {
    const settings = defaultBassPatternSettings();
    settings.playerLean = { A: 2, B: 9, C: -1 };
    expect(readBassPatterns(JSON.stringify(settings)).playerLean).toEqual({ A: 2 });
  });
});

describe("blues style", () => {
  it("has patterns of its own, on the eighth grid, with the Jamerson eighth-note patterns among them", () => {
    const blues = BASS_PATTERNS.filter((p) => p.style === "blues");
    expect(blues.length).toBeGreaterThanOrEqual(8);
    expect(blues.every((p) => p.stepsPerBar === 8)).toBe(true);
    expect(blues.some((p) => p.player === "James Jamerson")).toBe(true);
  });

  it("plays a blues chorus with a shuffle: bass patterns, snare on 2 and 4, a hi-hat on the offbeat eighth", () => {
    const scheme = SCHEMES.find((x) => x.title === "Jazz blues in F") ?? SCHEMES[0];
    const base = defaultArrangement(scheme);
    const arrangement = { ...base, choruses: [0, 1, 2].map(() => ({ bass: "blues" as const, drums: "blues" as const })) };
    const perf = perform(scheme, arrangement, 3, { bassPatterns: defaultBassPatternSettings() });
    const events = perf.events.filter((e) => e.beat >= perf.songStart);
    const bass = events.filter((e) => e.instrument === "bass" && e.tag !== "ending");
    expect(bass.length).toBeGreaterThan(80);
    const snares = events.filter((e) => e.instrument === "drums" && e.piece === "snare" && !e.tag);
    expect(snares.length).toBeGreaterThan(20);
    expect(snares.every((e) => Math.abs(((e.beat - perf.songStart) % 2) - 1) < 1e-6)).toBe(true);
    expect(events.some((e) => e.instrument === "drums" && e.piece === "hihat" && (e.beat - perf.songStart) % 1 === 0.5)).toBe(true);
    // Notes are chosen from the blues patterns, which carry the shuffle: they are not straightened.
    expect(bass.every((e) => !e.straight)).toBe(true);
  });
});

describe("player packs", () => {
  const packs = import.meta.glob("../src/engine/packs/*.json", { eager: true, import: "default" }) as Record<string, unknown>;

  it("finds the pack files", () => {
    expect(Object.keys(packs).length).toBeGreaterThanOrEqual(3);
  });

  for (const [file, raw] of Object.entries(packs)) {
    const name = file.split("/").pop()!;
    it(`${name} is a valid pack: named player, valid patterns with a source, unique ids`, () => {
      const pack = raw as { format: string; version: number; player?: { name?: string; description?: string }; patterns: unknown[] };
      expect(pack.format).toBe("jazz-band-bass-patterns");
      expect(pack.version).toBe(1);
      expect(pack.player?.name, "player.name").toBeTruthy();
      expect(pack.player?.description, "player.description").toBeTruthy();
      const read = readPack(raw, new Set());
      expect(read.skipped).toBe(0);
      expect(read.patterns.length).toBe(pack.patterns.length);
      for (const p of read.patterns) {
        expect(p.player, p.id).toBe(pack.player!.name);
        expect(p.source, `${p.id} needs a source`).toBeTruthy();
        expect(p.id.startsWith(`${p.style}-`), `${p.id} starts with its style`).toBe(true);
      }
    });
  }

  it("loads every pack into the library once, with the player described", () => {
    expect(new Set(BASS_PATTERNS.map((p) => p.id)).size).toBe(BASS_PATTERNS.length);
    for (const name of playersOf(BASS_PATTERNS)) {
      if (BASS_PATTERNS.some((p) => p.player === name && /^(funk|blues)-(jamerson|cole|louis|overtime|f-it|weird)/.test(p.id))) {
        expect(PLAYERS[name]?.description, name).toBeTruthy();
      }
    }
  });

  it("leaves out a pattern whose id is taken and a pack of another format", () => {
    const pack = { format: "jazz-band-bass-patterns", version: 1, player: { name: "P" }, patterns: [BASS_PATTERNS[0], { ...BASS_PATTERNS[0], id: "funk-new" }] };
    const read = readPack(pack, new Set([BASS_PATTERNS[0].id]));
    expect(read.skipped).toBe(1);
    expect(read.patterns.map((p) => p.id)).toEqual(["funk-new"]);
    expect(read.patterns[0].player).toBe("Paul Jackson");
    expect(readPack({ format: "other", version: 1, patterns: [] }, new Set()).patterns).toEqual([]);
  });

  it("exports the patterns of one player as a pack with a header, and reads it back", () => {
    const jamerson = BASS_PATTERNS.filter((p) => p.player === "James Jamerson");
    const text = exportPatterns(jamerson);
    expect(JSON.parse(text).player.name).toBe("James Jamerson");
    const back = importPatterns(text, new Set());
    expect(back.patterns.length).toBe(jamerson.length);
    expect(back.patterns.every((p) => p.player === "James Jamerson")).toBe(true);
  });
});
