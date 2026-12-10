import { getCurrentUser } from "@/lib/auth";
import { listConversations } from "@/lib/conversations";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  return Response.json({ conversations: await listConversations(user.id) });
}
