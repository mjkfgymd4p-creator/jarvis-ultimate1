import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { itemToJson } from "@/lib/stores";
import { createItemStore } from "@/lib/user-data";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  details: z.string().trim().max(5000).nullable().optional(),
  dueAt: z.iso.datetime({ offset: true }).nullable().optional(),
  done: z.boolean().optional(),
});

export async function PATCH(req: Request, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ungültige Änderung" }, { status: 400 });
  const { id } = await params;
  const { dueAt, ...rest } = parsed.data;
  const item = await createItemStore(user.id).update(id, {
    ...rest,
    dueAt: dueAt === undefined ? undefined : dueAt === null ? null : new Date(dueAt),
  });
  return item
    ? Response.json({ item: itemToJson(item) })
    : Response.json({ error: "Nicht gefunden" }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const { id } = await params;
  const ok = await createItemStore(user.id).remove(id);
  return ok
    ? Response.json({ ok: true })
    : Response.json({ error: "Nicht gefunden" }, { status: 404 });
}
