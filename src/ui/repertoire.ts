// The library view: import, search, tags, setlists and backup.

import { readIreal } from "../songs/ireal";
import { addPieces, allTags, chartToPiece, readBackup, search } from "../songs/library";
import type { Setlists } from "../songs/library";
import type { Piece } from "../songs/piece";

export interface RepertoireOptions {
  pieces(): Piece[];
  setlists(): Setlists;
  /** Stores both; false if the browser refuses (for example, storage is full). */
  store(pieces: Piece[], setlists: Setlists): boolean;
  /** The piece on the stand, if it is one from the library. */
  current(): Piece | undefined;
  open(piece: Piece): void;
  /** Called when the chosen setlist or its content changed. */
  onSetlist(): void;
}

const SHOWN = 200;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
};

export function createRepertoire(options: RepertoireOptions) {
  const textInput = $<HTMLInputElement>("search");
  const tagSelect = $<HTMLSelectElement>("tagFilter");
  const setlistSelect = $<HTMLSelectElement>("setlist");
  const tagsInput = $<HTMLInputElement>("pieceTags");
  const status = $<HTMLParagraphElement>("libraryStatus");
  const list = $<HTMLDivElement>("pieceList");

  const filter = () => ({ text: textInput.value, tag: tagSelect.value, setlist: setlistSelect.value });
  const found = () => search(options.pieces(), options.setlists(), filter());

  function save(pieces: Piece[], setlists: Setlists): boolean {
    if (options.store(pieces, setlists)) return true;
    status.textContent = "This browser could not save; its storage may be full.";
    return false;
  }

  function choices(select: HTMLSelectElement, first: string, values: string[]) {
    const old = select.value;
    select.replaceChildren(new Option(first, ""), ...values.map((v) => new Option(v, v)));
    select.value = values.includes(old) ? old : "";
  }

  function render() {
    choices(tagSelect, "any tag", allTags(options.pieces()));
    choices(setlistSelect, "all pieces", Object.keys(options.setlists()).sort());
    const pieces = found();
    const current = options.current()?.title;
    const inList = !!setlistSelect.value;

    list.replaceChildren(
      ...pieces.slice(0, SHOWN).map((piece, i) => {
        const row = element("button", "", "piece");
        row.setAttribute("aria-current", String(piece.title === current));
        const details = [piece.composer, piece.style, piece.key, ...(piece.tags ?? []).map((t) => `#${t}`)].filter(Boolean).join(" · ");
        row.append(element("span", `${inList ? `${i + 1}. ` : ""}${piece.title}`, "title"), element("span", details, "details"));
        row.addEventListener("click", () => {
          options.open(piece);
          render();
        });
        return row;
      }),
    );
    const total = options.pieces().length;
    $<HTMLSpanElement>("pieceCount").textContent =
      total === 0
        ? "No pieces yet."
        : `${pieces.length} of ${total} pieces${pieces.length > SHOWN ? `, the first ${SHOWN} shown; search to narrow down` : ""}`;

    const own = options.current();
    $<HTMLFieldSetElement>("currentPiece").disabled = !own;
    $<HTMLSpanElement>("currentTitle").textContent = own ? own.title : "Open a piece from the library to tag it or add it to a setlist.";
    if (document.activeElement !== tagsInput) tagsInput.value = own?.tags?.join(", ") ?? "";
    for (const id of ["moveUp", "moveDown", "removeFromList", "deleteList"]) $<HTMLButtonElement>(id).disabled = !inList;
    options.onSetlist();
  }

  // --- import ---------------------------------------------------------------

  function importText(text: string) {
    try {
      // A backup of this app is JSON; everything else is searched for iReal links.
      if (text.trimStart().startsWith("{")) {
        const backup = readBackup(JSON.parse(text));
        const merged = addPieces(options.pieces(), backup.pieces);
        if (!save(merged.library, { ...backup.setlists, ...options.setlists() })) return;
        status.textContent = `Backup read: ${merged.added} pieces added, ${merged.known} already there.`;
      } else {
        const result = readIreal(text);
        const tags = result.playlist ? [result.playlist] : [];
        const merged = addPieces(options.pieces(), result.charts.map((c) => chartToPiece(c, tags)));
        if (!save(merged.library, options.setlists())) return;
        const simplified = result.charts.filter((c) => c.notes.length > 0).length;
        const skipped = result.skipped.slice(0, 5).map((s) => `${s.title} (${s.reason})`).join(", ");
        status.textContent = [
          `${merged.added} pieces added, ${merged.known} already there.`,
          simplified ? `${simplified} charts were simplified.` : "",
          result.skipped.length ? `${result.skipped.length} not read: ${skipped}${result.skipped.length > 5 ? " …" : ""}` : "",
        ]
          .filter(Boolean)
          .join(" ");
      }
      $<HTMLTextAreaElement>("irealText").value = "";
      render();
    } catch (err) {
      status.textContent = `Import failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  $("importLinks").addEventListener("click", () => importText($<HTMLTextAreaElement>("irealText").value));
  const file = $<HTMLInputElement>("libraryFile");
  $("importFile").addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const chosen = file.files?.[0];
    file.value = "";
    if (!chosen) return;
    if (chosen.size > 20_000_000) return void (status.textContent = "The file is too large.");
    importText(await chosen.text());
  });
  $("exportLibrary").addEventListener("click", () => {
    const data = JSON.stringify({ pieces: options.pieces(), setlists: options.setlists() });
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const a = element("a");
    a.href = url;
    a.download = "jazz-band-repertoire.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  // --- search, tags, setlists -----------------------------------------------

  textInput.addEventListener("input", render);
  tagSelect.addEventListener("change", render);
  setlistSelect.addEventListener("change", render);

  tagsInput.addEventListener("change", () => {
    const own = options.current();
    if (!own) return;
    const tags = [...new Set(tagsInput.value.split(",").map((t) => t.trim()).filter(Boolean))];
    own.tags = tags;
    save(
      options.pieces().map((p) => (p.title === own.title ? { ...p, tags } : p)),
      options.setlists(),
    );
    render();
  });

  /** Changes the titles of one setlist. */
  function edit(name: string, change: (titles: string[]) => string[]) {
    const setlists = options.setlists();
    save(options.pieces(), { ...setlists, [name]: change([...(setlists[name] ?? [])]) });
    render();
  }

  $("newList").addEventListener("click", () => {
    const name = prompt("Name of the new setlist:")?.trim().slice(0, 80);
    if (!name || name === "__proto__") return;
    const own = options.current();
    edit(name, (titles) => (own && !titles.includes(own.title) ? [...titles, own.title] : titles));
    setlistSelect.value = name;
    render();
  });
  const addSelect = $<HTMLSelectElement>("addToList");
  addSelect.addEventListener("focus", () => choices(addSelect, "Add to setlist …", Object.keys(options.setlists()).sort()));
  addSelect.addEventListener("change", () => {
    const own = options.current();
    const name = addSelect.value;
    addSelect.value = "";
    if (own && name) edit(name, (titles) => (titles.includes(own.title) ? titles : [...titles, own.title]));
  });

  const move = (by: number) => {
    const own = options.current();
    if (!own) return;
    edit(setlistSelect.value, (titles) => {
      const i = titles.indexOf(own.title);
      const j = i + by;
      if (i >= 0 && j >= 0 && j < titles.length) [titles[i], titles[j]] = [titles[j], titles[i]];
      return titles;
    });
  };
  $("moveUp").addEventListener("click", () => move(-1));
  $("moveDown").addEventListener("click", () => move(1));
  $("removeFromList").addEventListener("click", () => {
    const own = options.current();
    if (own) edit(setlistSelect.value, (titles) => titles.filter((t) => t !== own.title));
  });
  $("deleteList").addEventListener("click", () => {
    const name = setlistSelect.value;
    if (!name || !confirm(`Delete the setlist “${name}”? The pieces stay.`)) return;
    const { [name]: _, ...rest } = options.setlists();
    save(options.pieces(), rest);
    render();
  });
  $("deleteShown").addEventListener("click", () => {
    const gone = new Set(found().map((p) => p.title));
    if (gone.size === 0 || !confirm(`Delete these ${gone.size} pieces from this browser? This cannot be undone.`)) return;
    save(options.pieces().filter((p) => !gone.has(p.title)), options.setlists());
    render();
  });

  return {
    render,
    /** Opens the piece before or after the current one in the chosen list. */
    step(by: 1 | -1) {
      const pieces = found();
      if (pieces.length === 0) return;
      const at = pieces.findIndex((p) => p.title === options.current()?.title);
      options.open(pieces[at < 0 ? 0 : (at + by + pieces.length) % pieces.length]);
      render();
    },
    inSetlist: () => !!setlistSelect.value,
  };
}
