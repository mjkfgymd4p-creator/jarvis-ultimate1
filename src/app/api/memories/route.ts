import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createMemoryStore } from "@/lib/user-data";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const memories = await createMemoryStore(user.id).list();
  return Response.json({ memories });
}

const postSchema = z.object({ content: z.string().trim().min(2).max(500) });

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ungültiger Eintrag" }, { status: 400 });
  try {
    const memory = await createMemoryStore(user.id).add(parsed.data.content);
    return Response.json({ memory });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Fehler" }, { status: 409 });
  }
}
