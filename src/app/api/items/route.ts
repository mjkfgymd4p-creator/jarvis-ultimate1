import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { ITEM_KINDS, itemToJson } from "@/lib/stores";
import { createItemStore, dueReminders, isItemKind } from "@/lib/user-data";

/**
 * GET /api/items            open items
 * GET /api/items?all=1      including done ones
 * GET /api/items?due=1      open reminders and to-dos that are due now
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const url = new URL(req.url);
  if (url.searchParams.get("due") === "1") {
    const items = await dueReminders(user.id, new Date());
    return Response.json({ items: items.map(itemToJson) });
  }
  const kind = url.searchParams.get("kind");
  const items = await createItemStore(user.id).list({
    kind: isItemKind(kind) ? kind : undefined,
    includeDone: url.searchParams.get("all") === "1",
  });
  return Response.json({ items: items.map(itemToJson) });
}

const postSchema = z.object({
  kind: z.enum(ITEM_KINDS),
  title: z.string().trim().min(1).max(200),
  details: z.string().trim().max(5000).optional(),
  dueAt: z.iso.datetime({ offset: true }).nullable().optional(),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ungültiger Eintrag" }, { status: 400 });
  const { kind, title, details, dueAt } = parsed.data;
  if (kind === "reminder" && !dueAt) {
    return Response.json({ error: "Eine Erinnerung braucht einen Zeitpunkt" }, { status: 400 });
  }
  try {
    const item = await createItemStore(user.id).create({
      kind,
      title,
      details: details || null,
      dueAt: dueAt ? new Date(dueAt) : null,
    });
    return Response.json({ item: itemToJson(item) });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Fehler" }, { status: 409 });
  }
}
