import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { getDb } from "./db";
import { attachment, item, memory } from "./db/schema";
import {
  MAX_ITEMS,
  MAX_MEMORIES,
  type ItemKind,
  type ItemRecord,
  type ItemStore,
  type MemoryStore,
} from "./stores";

// Every query below is scoped to one user.

export function createMemoryStore(userId: string): MemoryStore {
  return {
    async list() {
      const db = await getDb();
      return db
        .select({ id: memory.id, content: memory.content, createdAt: memory.createdAt })
        .from(memory)
        .where(eq(memory.userId, userId))
        .orderBy(asc(memory.createdAt), asc(memory.id));
    },
    async add(content) {
      const db = await getDb();
      const [{ n }] = await db
        .select({ n: count() })
        .from(memory)
        .where(eq(memory.userId, userId));
      if (n >= MAX_MEMORIES) {
        throw new Error(
          `Das Gedächtnis ist voll (${MAX_MEMORIES} Einträge). Bitte erst alte Einträge löschen.`,
        );
      }
      const rec = { id: crypto.randomUUID(), content, createdAt: new Date() };
      await db.insert(memory).values({ ...rec, userId });
      return rec;
    },
    async remove(id) {
      const db = await getDb();
      const rows = await db
        .delete(memory)
        .where(and(eq(memory.id, id), eq(memory.userId, userId)))
        .returning({ id: memory.id });
      return rows.length > 0;
    },
  };
}

const itemColumns = {
  id: item.id,
  kind: item.kind,
  title: item.title,
  details: item.details,
  dueAt: item.dueAt,
  done: item.done,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
};

export function createItemStore(userId: string): ItemStore {
  return {
    async list(filter = {}) {
      const db = await getDb();
      const conds = [eq(item.userId, userId)];
      if (filter.kind) conds.push(eq(item.kind, filter.kind));
      if (!filter.includeDone) conds.push(eq(item.done, false));
      const rows = await db
        .select(itemColumns)
        .from(item)
        .where(and(...conds))
        // Open items with a date first (soonest first), then newest.
        .orderBy(sql`${item.dueAt} asc nulls last`, desc(item.createdAt))
        .limit(500);
      return rows as ItemRecord[];
    },
    async create(input) {
      const db = await getDb();
      const [{ n }] = await db.select({ n: count() }).from(item).where(eq(item.userId, userId));
      if (n >= MAX_ITEMS) throw new Error(`Maximal ${MAX_ITEMS} Einträge möglich.`);
      const now = new Date();
      const rec: ItemRecord = {
        id: crypto.randomUUID(),
        kind: input.kind,
        title: input.title,
        details: input.details ?? null,
        dueAt: input.dueAt ?? null,
        done: false,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(item).values({ ...rec, userId });
      return rec;
    },
    async update(id, patch) {
      const db = await getDb();
      const set: Partial<typeof item.$inferInsert> = { updatedAt: new Date() };
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.details !== undefined) set.details = patch.details;
      if (patch.dueAt !== undefined) set.dueAt = patch.dueAt;
      if (patch.done !== undefined) set.done = patch.done;
      const rows = await db
        .update(item)
        .set(set)
        .where(and(eq(item.id, id), eq(item.userId, userId)))
        .returning(itemColumns);
      return (rows[0] as ItemRecord | undefined) ?? null;
    },
    async remove(id) {
      const db = await getDb();
      const rows = await db
        .delete(item)
        .where(and(eq(item.id, id), eq(item.userId, userId)))
        .returning({ id: item.id });
      return rows.length > 0;
    },
  };
}

/** Open reminders that are due up to `until`. */
export async function dueReminders(userId: string, until: Date): Promise<ItemRecord[]> {
  const db = await getDb();
  const rows = await db
    .select(itemColumns)
    .from(item)
    .where(
      and(
        eq(item.userId, userId),
        eq(item.done, false),
        isNotNull(item.dueAt),
        lte(item.dueAt, until),
      ),
    )
    .orderBy(asc(item.dueAt))
    .limit(50);
  return rows as ItemRecord[];
}

export function isItemKind(v: unknown): v is ItemKind {
  return v === "note" || v === "todo" || v === "reminder";
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

export type AttachmentRecord = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  preview: string | null;
};

export async function saveAttachment(userId: string, rec: AttachmentRecord) {
  const db = await getDb();
  await db.insert(attachment).values({ ...rec, userId });
}

/** Returns the attachments with these ids that belong to the user. */
export async function getAttachments(userId: string, ids: string[]): Promise<AttachmentRecord[]> {
  if (ids.length === 0) return [];
  const db = await getDb();
  return db
    .select({
      id: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      size: attachment.size,
      preview: attachment.preview,
    })
    .from(attachment)
    .where(and(eq(attachment.userId, userId), inArray(attachment.id, ids)));
}
