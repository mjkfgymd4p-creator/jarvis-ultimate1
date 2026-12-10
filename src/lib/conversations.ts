import "server-only";
import type {
  BetaMessageContentParam,
  BetaMessageParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { and, asc, desc, eq } from "drizzle-orm";
import { normalizeHistory } from "./ai/context";
import { getDb } from "./db";
import { conversation, message } from "./db/schema";

export function makeTitle(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "Neues Gespräch";
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
}

export async function listConversations(userId: string) {
  const db = await getDb();
  return db
    .select({
      id: conversation.id,
      title: conversation.title,
      updatedAt: conversation.updatedAt,
    })
    .from(conversation)
    .where(eq(conversation.userId, userId))
    .orderBy(desc(conversation.updatedAt))
    .limit(200);
}

export async function getConversation(userId: string, id: string) {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(conversation)
    .where(and(eq(conversation.id, id), eq(conversation.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function createConversation(userId: string, title: string) {
  const db = await getDb();
  const id = crypto.randomUUID();
  const now = new Date();
  await db.insert(conversation).values({ id, userId, title, createdAt: now, updatedAt: now });
  return { id, title };
}

export async function renameConversation(userId: string, id: string, title: string) {
  const db = await getDb();
  const rows = await db
    .update(conversation)
    .set({ title, updatedAt: new Date() })
    .where(and(eq(conversation.id, id), eq(conversation.userId, userId)))
    .returning({ id: conversation.id });
  return rows.length > 0;
}

export async function deleteConversation(userId: string, id: string) {
  const db = await getDb();
  const rows = await db
    .delete(conversation)
    .where(and(eq(conversation.id, id), eq(conversation.userId, userId)))
    .returning({ id: conversation.id });
  return rows.length > 0;
}

/** Loads the stored API messages of a conversation the user owns, in order. */
export async function loadMessages(conversationId: string): Promise<BetaMessageParam[]> {
  const db = await getDb();
  const rows = await db
    .select({ role: message.role, content: message.content })
    .from(message)
    .where(eq(message.conversationId, conversationId))
    .orderBy(asc(message.createdAt), asc(message.id));
  return normalizeHistory(
    rows.map(
      (r) =>
        ({
          role: r.role,
          content: r.content as BetaMessageContentParam,
        }) as BetaMessageParam,
    ),
  );
}

// Strictly increasing timestamps keep the stored order stable even when
// several messages are written within the same millisecond.
let lastTs = 0;
function nextTimestamp(): Date {
  const now = Date.now();
  lastTs = now > lastTs ? now : lastTs + 1;
  return new Date(lastTs);
}

export async function appendMessage(
  conversationId: string,
  role: "user" | "assistant" | "system",
  content: BetaMessageContentParam | string,
) {
  const db = await getDb();
  const ts = nextTimestamp();
  await db.insert(message).values({
    id: `${ts.getTime().toString(36).padStart(10, "0")}-${crypto.randomUUID()}`,
    conversationId,
    role,
    content,
    createdAt: ts,
  });
  await db
    .update(conversation)
    .set({ updatedAt: ts })
    .where(eq(conversation.id, conversationId));
}
