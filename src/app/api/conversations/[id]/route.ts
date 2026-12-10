import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  deleteConversation,
  getConversation,
  loadMessages,
  renameConversation,
} from "@/lib/conversations";
import { referencedFileIds, toDisplayMessages, type FileInfo } from "@/lib/display";
import { getAttachments } from "@/lib/user-data";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const { id } = await params;
  const conv = await getConversation(user.id, id);
  if (!conv) return Response.json({ error: "Gespräch nicht gefunden" }, { status: 404 });
  const messages = (await loadMessages(id)) as Parameters<typeof toDisplayMessages>[0];
  const files = new Map<string, FileInfo>(
    (await getAttachments(user.id, referencedFileIds(messages))).map((a) => [
      a.id,
      { id: a.id, name: a.name, mimeType: a.mimeType, preview: a.preview },
    ]),
  );
  return Response.json({
    conversation: { id: conv.id, title: conv.title },
    messages: toDisplayMessages(messages, files),
  });
}

const patchSchema = z.object({ title: z.string().trim().min(1).max(120) });

export async function PATCH(req: Request, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ungültiger Titel" }, { status: 400 });
  const { id } = await params;
  const ok = await renameConversation(user.id, id, parsed.data.title);
  return ok
    ? Response.json({ ok: true })
    : Response.json({ error: "Gespräch nicht gefunden" }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const { id } = await params;
  const ok = await deleteConversation(user.id, id);
  return ok
    ? Response.json({ ok: true })
    : Response.json({ error: "Gespräch nicht gefunden" }, { status: 404 });
}
