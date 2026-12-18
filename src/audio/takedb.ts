// The browser database for takes (IndexedDB). Two stores: `meta`, small entries that are
// read all at once for the list, and `body`, the band and the sound, read one at a time.
// If the database cannot be opened (a private window, an old browser), the takes are kept in
// the memory of the page for as long as it is open.

import { checkMeta, planPruning } from "../songs/takes";
import type { TakeBody, TakeMeta } from "../songs/takes";

export interface TakeStore {
  list(): Promise<TakeMeta[]>;
  body(id: number): Promise<TakeBody | undefined>;
  /** Stores a take and drops what exceeds the limits. */
  save(meta: TakeMeta, body?: TakeBody): Promise<void>;
  /** Drops only the sound of a take; its notes stay. */
  dropSound(id: number): Promise<void>;
  remove(id: number): Promise<void>;
  /** True if the takes survive closing the page. */
  readonly persistent: boolean;
}

function memoryStore(): TakeStore {
  const metas = new Map<number, TakeMeta>();
  const bodies = new Map<number, TakeBody>();
  const prune = () => {
    const { dropTakes, dropSounds } = planPruning([...metas.values()]);
    for (const id of dropTakes) (metas.delete(id), bodies.delete(id));
    for (const id of dropSounds) (bodies.delete(id), (metas.get(id)!.hasSound = false));
  };
  return {
    persistent: false,
    list: async () => [...metas.values()],
    body: async (id) => bodies.get(id),
    save: async (meta, body) => {
      metas.set(meta.id, meta);
      if (body) bodies.set(meta.id, body);
      prune();
    },
    dropSound: async (id) => {
      bodies.delete(id);
      const m = metas.get(id);
      if (m) m.hasSound = false;
    },
    remove: async (id) => (metas.delete(id), void bodies.delete(id)),
  };
}

const request = <T>(r: IDBRequest<T>) => new Promise<T>((ok, fail) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => fail(r.error))));
const done = (t: IDBTransaction) => new Promise<void>((ok, fail) => ((t.oncomplete = () => ok()), (t.onerror = () => fail(t.error)), (t.onabort = () => fail(t.error))));

export async function openTakes(): Promise<TakeStore> {
  try {
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const open = indexedDB.open("jazz-band-takes", 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore("meta", { keyPath: "id" });
        open.result.createObjectStore("body", { keyPath: "id" });
      };
      open.onsuccess = () => ok(open.result);
      open.onerror = () => fail(open.error);
    });
    const list = async () => {
      const all = await request(db.transaction("meta").objectStore("meta").getAll());
      return all.flatMap((m) => {
        const checked = checkMeta(m);
        return checked ? [checked] : [];
      });
    };
    const store: TakeStore = {
      persistent: true,
      list,
      body: async (id) => (await request(db.transaction("body").objectStore("body").get(id))) as TakeBody | undefined,
      save: async (meta, body) => {
        const t = db.transaction(["meta", "body"], "readwrite");
        t.objectStore("meta").put(meta);
        if (body) t.objectStore("body").put(body);
        await done(t);
        const { dropTakes, dropSounds } = planPruning(await list());
        if (!dropTakes.length && !dropSounds.length) return;
        const cleanup = db.transaction(["meta", "body"], "readwrite");
        for (const id of dropTakes) (cleanup.objectStore("meta").delete(id), cleanup.objectStore("body").delete(id));
        for (const id of dropSounds) {
          cleanup.objectStore("body").delete(id);
          const found = await request(cleanup.objectStore("meta").get(id));
          if (found) cleanup.objectStore("meta").put({ ...found, hasSound: false });
        }
        await done(cleanup);
      },
      dropSound: async (id) => {
        const t = db.transaction(["meta", "body"], "readwrite");
        t.objectStore("body").delete(id);
        const found = await request(t.objectStore("meta").get(id));
        if (found) t.objectStore("meta").put({ ...found, hasSound: false });
        await done(t);
      },
      remove: async (id) => {
        const t = db.transaction(["meta", "body"], "readwrite");
        t.objectStore("meta").delete(id);
        t.objectStore("body").delete(id);
        await done(t);
      },
    };
    return store;
  } catch {
    return memoryStore();
  }
}
