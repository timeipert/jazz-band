// The library view: import, search, tags, setlists and backup.

import { readIreal } from "../songs/ireal";
import { addPieces, allTags, chartToPiece, duplicatePiece, readBackup, removeTag, renameSetlist, search } from "../songs/library";
import type { PracticeBackup, Setlists, SortKey } from "../songs/library";
import type { Piece } from "../songs/piece";
import { readJsonStorage, writeJsonStorage } from "./storage";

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
  favorites?(): Set<string>;
  toggleFavorite?(id: string): void;
  /** Called after restoring Practice data (favorites, solos, reviews) from a backup. */
  onPracticeRestore?(practice: PracticeBackup): void;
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
  const sortSelect = $<HTMLSelectElement>("sortFilter");
  const favFilterBtn = $<HTMLButtonElement>("favFilter");
  const tagsInput = $<HTMLInputElement>("pieceTags");
  const status = $<HTMLParagraphElement>("libraryStatus");
  const list = $<HTMLDivElement>("pieceList");
  let onlyFavorites = false;

  const filter = () => ({
    text: textInput.value,
    tag: tagSelect.value,
    setlist: setlistSelect.value,
    sort: (sortSelect.value as SortKey) || "title",
    onlyFavorites,
    favorites: options.favorites?.(),
  });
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
    const favs = options.favorites?.() ?? new Set<string>();
    const favCount = options.pieces().filter((p) => favs.has(`my:${p.title}`) || favs.has(p.title)).length;
    favFilterBtn.textContent = favCount > 0 ? `★ Favorites (${favCount})` : "★ Favorites";
    favFilterBtn.setAttribute("aria-pressed", String(onlyFavorites));

    list.replaceChildren(
      ...pieces.slice(0, SHOWN).map((piece, i) => {
        const wrap = element("div", "", "piece-row-wrap");
        const row = element("button", "", "piece");
        row.setAttribute("aria-current", String(piece.title === current));
        const tempoTxt = piece.tempo ? `${piece.tempo} BPM` : "";
        const details = [piece.composer, piece.style, piece.key, tempoTxt, ...(piece.tags ?? []).map((t) => `#${t}`)].filter(Boolean).join(" · ");
        row.append(element("span", `${inList ? `${i + 1}. ` : ""}${piece.title}`, "title"), element("span", details, "details"));
        row.addEventListener("click", () => {
          options.open(piece);
          render();
        });
        wrap.append(row);
        if (options.toggleFavorite) {
          const favId = `my:${piece.title}`;
          const starred = favs.has(favId) || favs.has(piece.title);
          const star = element("button", starred ? "★" : "☆", "piece-star-btn");
          star.type = "button";
          star.title = starred ? "Remove from favorites" : "Add to favorites";
          star.setAttribute("aria-label", `${starred ? "Unfavorite" : "Favorite"} ${piece.title}`);
          star.setAttribute("aria-pressed", String(starred));
          star.addEventListener("click", (e) => {
            e.stopPropagation();
            options.toggleFavorite?.(favId);
            render();
          });
          wrap.append(star);
        }
        return wrap;
      }),
    );
    const total = options.pieces().length;
    const listCount = Object.keys(options.setlists()).length;
    renderPlaylists();
    if (total === 0) $<HTMLDetailsElement>("importFold").open = true;
    $<HTMLSpanElement>("pieceCount").textContent =
      total === 0
        ? "No pieces yet."
        : `${pieces.length} of ${total} pieces · ${favCount} favorites · ${listCount} setlists${pieces.length > SHOWN ? ` (first ${SHOWN} shown)` : ""}`;

    const own = options.current();
    $<HTMLFieldSetElement>("currentPiece").disabled = !own;
    $<HTMLSpanElement>("currentTitle").textContent = own ? own.title : "Open a piece from the library to tag it or add it to a setlist.";
    if (document.activeElement !== tagsInput) tagsInput.value = own?.tags?.join(", ") ?? "";
    for (const id of ["moveUp", "moveDown", "removeFromList", "renameList", "deleteList"]) $<HTMLButtonElement>(id).disabled = !inList;
    options.onSetlist();
  }

  /** The playlists (tags) with their size, each to be shown or deleted. */
  function renderPlaylists() {
    const counts = new Map<string, number>();
    for (const tag of options.pieces().flatMap((p) => p.tags ?? [])) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    $("playlists").replaceChildren(
      ...[...counts]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([tag, count]) => {
          const chip = element("span", "", "playlist");
          const show = element("button", `${tag} (${count})`);
          show.setAttribute("aria-pressed", String(tagSelect.value === tag));
          show.addEventListener("click", () => {
            tagSelect.value = tagSelect.value === tag ? "" : tag;
            render();
          });
          const remove = element("button", "Delete");
          remove.setAttribute("aria-label", `Delete the playlist ${tag}`);
          remove.addEventListener("click", () => deletePlaylist(tag));
          chip.append(show, remove);
          return chip;
        }),
    );
  }

  function deletePlaylist(tag: string) {
    const { library, deleted } = removeTag(options.pieces(), tag);
    const kept = options.pieces().filter((p) => p.tags?.includes(tag)).length - deleted;
    const also = kept ? ` ${kept} of its pieces ${kept === 1 ? "is" : "are"} also in another playlist and will stay.` : "";
    if (!confirm(`Delete the playlist “${tag}”? ${deleted} ${deleted === 1 ? "piece is" : "pieces are"} removed from this browser, with all changes made to them.${also} This cannot be undone.`)) return;
    if (!save(library, options.setlists())) return;
    status.textContent = `Playlist “${tag}” deleted.`;
    render();
  }

  // --- import ---------------------------------------------------------------

  function importText(text: string) {
    try {
      // A backup of this app is JSON; everything else is searched for iReal links.
      if (text.trimStart().startsWith("{")) {
        const backup = readBackup(JSON.parse(text));
        const merged = addPieces(options.pieces(), backup.pieces);
        if (!save(merged.library, { ...backup.setlists, ...options.setlists() })) return;
        let practiceMsg = "";
        if (backup.practice) {
          const p = backup.practice;
          if (p.favorites) {
            const cur = readJsonStorage<string[]>("jazz-band-favorites", []);
            writeJsonStorage("jazz-band-favorites", [...new Set([...cur, ...p.favorites])]);
          }
          if (p.transcriptions) {
            const cur = readJsonStorage<{ id?: string }[]>("jazz-band-transcriptions", []);
            const byId = new Map(cur.map((s) => [s.id ?? "", s]));
            for (const item of p.transcriptions as { id?: string }[]) {
              if (item && typeof item === "object" && item.id) byId.set(item.id, item);
            }
            writeJsonStorage("jazz-band-transcriptions", [...byId.values()]);
          }
          if (p.soloProgress) {
            const cur = readJsonStorage<Record<string, unknown>>("jazz-band-solo-progress", {});
            writeJsonStorage("jazz-band-solo-progress", { ...cur, ...p.soloProgress });
          }
          if (p.sessionReviews) {
            const cur = readJsonStorage<Record<string, unknown>>("jazz-band-session-reviews", {});
            writeJsonStorage("jazz-band-session-reviews", { ...cur, ...p.sessionReviews });
          }
          if (p.practiceInst) writeJsonStorage("jazz-band-practice-inst", p.practiceInst);
          options.onPracticeRestore?.(p);
          practiceMsg = " Practice data & favorites restored.";
        }
        status.textContent = `Backup read: ${merged.added} pieces added, ${merged.known} already there.${practiceMsg}`;
      } else {
        const result = readIreal(text);
        // One chart that this app cannot play must not cost the rest of the playlist.
        const pieces = [];
        for (const chart of result.charts) {
          try {
            pieces.push(chartToPiece(chart, chart.playlist ? [chart.playlist] : []));
          } catch (err) {
            result.skipped.push({ title: chart.title, reason: err instanceof Error ? err.message : String(err) });
          }
        }
        const merged = addPieces(options.pieces(), pieces);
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

  // The clipboard spares pasting a playlist link of several hundred kilobytes by hand.
  $("pasteImport").addEventListener("click", async () => {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      return void (status.textContent = "The browser did not give access to the clipboard. Paste into the field below instead.");
    }
    if (text.includes("irealb://")) importText(text);
    else status.textContent = "The clipboard holds no irealb:// link. Copy the link of a playlist first.";
  });
  // A link dragged from another window, or a saved page, can be dropped on the view.
  const view = $("view-library");
  view.addEventListener("dragover", (event) => event.preventDefault());
  view.addEventListener("drop", async (event) => {
    event.preventDefault();
    const data = event.dataTransfer;
    const dropped = data?.files[0];
    const text = dropped ? (dropped.size <= 20_000_000 ? await dropped.text() : "") : (data?.getData("text/uri-list") || data?.getData("text/plain") || "");
    importText(text);
  });
  // Playlists that ship with the app: the standard libraries of iReal Pro, saved as the links the app offers on
  // https://www.irealpro.com/main-playlists. The files are read when asked for, not with the page.
  const bundled = $<HTMLButtonElement>("importBundled");
  bundled.addEventListener("click", async () => {
    status.textContent = "Loading the library …";
    try {
      const response = await fetch("./library/irealprolinks.txt");
      const text = await response.text();
      if (!response.ok || !text.includes("irealb://")) throw new Error("The library file is not part of this page.");
      importText(text);
    } catch (err) {
      status.textContent = `Library not loaded: ${err instanceof Error ? err.message : String(err)}`;
    }
  });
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
  const buildPracticeBackup = (): PracticeBackup => ({
    favorites: [...(options.favorites?.() ?? new Set(readJsonStorage<string[]>("jazz-band-favorites", [])))],
    transcriptions: readJsonStorage<unknown[]>("jazz-band-transcriptions", []),
    soloProgress: readJsonStorage<Record<string, unknown>>("jazz-band-solo-progress", {}),
    sessionReviews: readJsonStorage<Record<string, unknown>>("jazz-band-session-reviews", {}),
    practiceInst: readJsonStorage<string>("jazz-band-practice-inst", "guitar"),
  });
  const backup = () =>
    new File(
      [JSON.stringify({ pieces: options.pieces(), setlists: options.setlists(), practice: buildPracticeBackup() })],
      "jazz-band-repertoire.json",
      { type: "application/json" },
    );
  $("exportLibrary").addEventListener("click", () => {
    const file = backup();
    const url = URL.createObjectURL(file);
    const a = element("a");
    a.href = url;
    a.download = file.name;
    a.click();
    URL.revokeObjectURL(url);
  });
  // Phones and tablets can hand the file to another device (AirDrop, cloud folder, mail).
  const share = $<HTMLButtonElement>("shareLibrary");
  share.hidden = !navigator.canShare?.({ files: [backup()] });
  share.addEventListener("click", async () => {
    try {
      await navigator.share({ files: [backup()] });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) status.textContent = "Sharing failed; save a backup instead.";
    }
  });

  // --- search, tags, setlists -----------------------------------------------

  textInput.addEventListener("input", render);
  tagSelect.addEventListener("change", render);
  setlistSelect.addEventListener("change", render);
  sortSelect.addEventListener("change", render);
  favFilterBtn.addEventListener("click", () => {
    onlyFavorites = !onlyFavorites;
    render();
  });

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
  $("duplicatePiece").addEventListener("click", () => {
    const own = options.current();
    if (!own) return;
    const { library, copy } = duplicatePiece(options.pieces(), own);
    if (!save(library, options.setlists())) return;
    options.open(copy);
    status.textContent = `Duplicated as “${copy.title}”.`;
    render();
  });
  $("deletePiece").addEventListener("click", () => {
    const own = options.current();
    if (!own || !confirm(`Delete “${own.title}” from this browser? This cannot be undone.`)) return;
    const cleanedLists: Setlists = {};
    for (const [k, titles] of Object.entries(options.setlists())) {
      cleanedLists[k] = titles.filter((t) => t !== own.title);
    }
    if (!save(options.pieces().filter((p) => p.title !== own.title), cleanedLists)) return;
    status.textContent = `Deleted “${own.title}”.`;
    render();
  });
  $("renameList").addEventListener("click", () => {
    const from = setlistSelect.value;
    if (!from) return;
    const to = prompt(`Rename setlist “${from}” to:`, from)?.trim().slice(0, 80);
    if (!to || to === from) return;
    const updated = renameSetlist(options.setlists(), from, to);
    if (updated === options.setlists()) return;
    if (!save(options.pieces(), updated)) return;
    setlistSelect.value = to;
    status.textContent = `Setlist renamed to “${to}”.`;
    render();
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
