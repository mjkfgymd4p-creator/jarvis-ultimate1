import type { BetaContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import { getAnthropicClient } from "@/lib/ai/client";
import { buildContextMessage, lastContext, safeTimezone } from "@/lib/ai/context";
import { describeError, runChatTurn, type ChatEvent } from "@/lib/ai/chat";
import { getCurrentUser } from "@/lib/auth";
import {
  appendMessage,
  createConversation,
  getConversation,
  loadMessages,
  makeTitle,
} from "@/lib/conversations";
import { MAX_ATTACHMENTS } from "@/lib/uploads";
import { createItemStore, createMemoryStore, getAttachments } from "@/lib/user-data";

export const maxDuration = 300;

const bodySchema = z
  .object({
    conversationId: z.string().uuid().optional(),
    message: z.string().trim().max(20000, "Nachricht ist zu lang").default(""),
    attachments: z.array(z.string().min(1).max(200)).max(MAX_ATTACHMENTS).default([]),
    timezone: z.string().max(64).optional(),
    voice: z.boolean().default(false),
  })
  .refine((b) => b.message.length > 0 || b.attachments.length > 0, {
    message: "Nachricht ist leer",
  });

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Ungültige Anfrage" },
      { status: 400 },
    );
  }

  const client = getAnthropicClient();
  if (!client) {
    return Response.json(
      {
        error:
          "Es ist kein ANTHROPIC_API_KEY konfiguriert. Bitte in den Umgebungsvariablen setzen (oder JARVIS_MOCK=1 für den Demo-Modus).",
      },
      { status: 503 },
    );
  }

  const { message, voice } = parsed.data;
  const timezone = safeTimezone(parsed.data.timezone);

  // Attachments must belong to the user.
  const attachmentIds = [...new Set(parsed.data.attachments)];
  const attachments = await getAttachments(user.id, attachmentIds);
  if (attachments.length !== attachmentIds.length) {
    return Response.json({ error: "Anhang nicht gefunden" }, { status: 400 });
  }

  let conversationId = parsed.data.conversationId;
  let title: string;
  if (conversationId) {
    const existing = await getConversation(user.id, conversationId);
    if (!existing) return Response.json({ error: "Gespräch nicht gefunden" }, { status: 404 });
    title = existing.title;
  } else {
    const created = await createConversation(
      user.id,
      makeTitle(message || attachments.map((a) => a.name).join(", ")),
    );
    conversationId = created.id;
    title = created.title;
  }

  const memoryStore = createMemoryStore(user.id);
  const itemStore = createItemStore(user.id);

  const history = await loadMessages(conversationId);
  const userContent: BetaContentBlockParam[] = [];
  // Files first, then the question (works best for Claude).
  for (const id of attachmentIds) {
    const a = attachments.find((x) => x.id === id)!;
    if (a.mimeType.startsWith("image/")) {
      userContent.push({ type: "image", source: { type: "file", file_id: a.id } });
    } else {
      userContent.push({ type: "document", source: { type: "file", file_id: a.id }, title: a.name });
    }
  }
  userContent.push({
    type: "text",
    text: message || "Bitte sieh dir den Anhang an und fasse kurz zusammen, was du siehst.",
  });
  await appendMessage(conversationId, "user", userContent);
  history.push({ role: "user", content: userContent });

  // Per-user context (memories, time zone, voice mode) is appended as a system
  // message only when it changed, so the history stays append-only.
  const context = buildContextMessage({
    memories: await memoryStore.list(),
    timezone,
    voice,
  });
  if (context !== lastContext(history)) {
    await appendMessage(conversationId, "system", context);
    history.push({ role: "system", content: context });
  }

  const encoder = new TextEncoder();
  const convId = conversationId;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: ChatEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };

      send({ type: "start", conversationId: convId, title });
      try {
        await runChatTurn({
          client,
          history,
          signal: req.signal,
          toolContext: { memory: memoryStore, items: itemStore, timezone },
          onEvent: send,
          onPersist: (msg) => appendMessage(convId, msg.role, msg.content),
        });
      } catch (err) {
        if (!req.signal.aborted) {
          console.error("[chat] Fehler:", err);
          send({ type: "error", message: describeError(err) });
        }
      } finally {
        send({ type: "done" });
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
