import { getCurrentUser } from "@/lib/auth";
import { createMemoryStore } from "@/lib/user-data";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const { id } = await params;
  const ok = await createMemoryStore(user.id).remove(id);
  return ok
    ? Response.json({ ok: true })
    : Response.json({ error: "Nicht gefunden" }, { status: 404 });
}
