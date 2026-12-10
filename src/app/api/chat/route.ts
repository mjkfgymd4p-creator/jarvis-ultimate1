import { z } from "zod";
import { getAnthropicClient } from "@/lib/ai/client";
import { describeError, runChatTurn, type ChatEvent } from "@/lib/ai/chat";
import { getCurrentUser } from "@/lib/auth";
import {
  appendMessage,
  createConversation,
  getConversation,
  loadMessages,
  makeTitle,
} from "@/lib/conversations";

export const maxDuration = 300;

const bodySchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1, "Nachricht ist leer").max(20000, "Nachricht ist zu lang"),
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

  const { message } = parsed.data;
  let conversationId = parsed.data.conversationId;
  let title: string;
  if (conversationId) {
    const existing = await getConversation(user.id, conversationId);
    if (!existing) return Response.json({ error: "Gespräch nicht gefunden" }, { status: 404 });
    title = existing.title;
  } else {
    const created = await createConversation(user.id, makeTitle(message));
    conversationId = created.id;
    title = created.title;
  }

  const history = await loadMessages(conversationId);
  const userContent = [{ type: "text" as const, text: message }];
  await appendMessage(conversationId, "user", userContent);
  history.push({ role: "user", content: userContent });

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
