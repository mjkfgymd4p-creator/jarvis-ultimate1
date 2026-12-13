// Shared types for the user's memories and notes/to-dos/reminders. The tools
// work against these interfaces, so they can be tested without a database.

export type MemoryRecord = { id: string; content: string; createdAt: Date };

export interface MemoryStore {
  list(): Promise<MemoryRecord[]>;
  add(content: string): Promise<MemoryRecord>;
  remove(id: string): Promise<boolean>;
}

export const ITEM_KINDS = ["note", "todo", "reminder"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export type ItemRecord = {
  id: string;
  kind: ItemKind;
  title: string;
  details: string | null;
  dueAt: Date | null;
  done: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type ItemInput = {
  kind: ItemKind;
  title: string;
  details?: string | null;
  dueAt?: Date | null;
};

export type ItemPatch = {
  title?: string;
  details?: string | null;
  dueAt?: Date | null;
  done?: boolean;
};

export interface ItemStore {
  list(filter?: { kind?: ItemKind; includeDone?: boolean }): Promise<ItemRecord[]>;
  create(input: ItemInput): Promise<ItemRecord>;
  update(id: string, patch: ItemPatch): Promise<ItemRecord | null>;
  remove(id: string): Promise<boolean>;
}

export const MAX_MEMORIES = 200;
export const MAX_ITEMS = 1000;

/** JSON shape sent to the browser. */
export type ItemJson = Omit<ItemRecord, "dueAt" | "createdAt" | "updatedAt"> & {
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export function itemToJson(i: ItemRecord): ItemJson {
  return {
    ...i,
    dueAt: i.dueAt ? i.dueAt.toISOString() : null,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
  };
}

/** In-memory stores, used by tests and as a reference implementation. */
export function createInMemoryStores() {
  const memories: MemoryRecord[] = [];
  const items: ItemRecord[] = [];
  let n = 0;
  const id = () => `id-${++n}`;

  const memory: MemoryStore = {
    async list() {
      return [...memories];
    },
    async add(content) {
      if (memories.length >= MAX_MEMORIES) throw new Error("Gedächtnis ist voll");
      const rec = { id: id(), content, createdAt: new Date() };
      memories.push(rec);
      return rec;
    },
    async remove(rid) {
      const i = memories.findIndex((m) => m.id === rid);
      if (i < 0) return false;
      memories.splice(i, 1);
      return true;
    },
  };

  const itemStore: ItemStore = {
    async list(filter = {}) {
      return items.filter(
        (i) => (!filter.kind || i.kind === filter.kind) && (filter.includeDone || !i.done),
      );
    },
    async create(input) {
      const now = new Date();
      const rec: ItemRecord = {
        id: id(),
        kind: input.kind,
        title: input.title,
        details: input.details ?? null,
        dueAt: input.dueAt ?? null,
        done: false,
        createdAt: now,
        updatedAt: now,
      };
      items.push(rec);
      return rec;
    },
    async update(rid, patch) {
      const rec = items.find((i) => i.id === rid);
      if (!rec) return null;
      Object.assign(rec, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
      rec.updatedAt = new Date();
      return rec;
    },
    async remove(rid) {
      const i = items.findIndex((x) => x.id === rid);
      if (i < 0) return false;
      items.splice(i, 1);
      return true;
    },
  };

  return { memory, items: itemStore };
}
