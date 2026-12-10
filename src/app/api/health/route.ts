import { connection } from "next/server";
import { isMockMode } from "@/lib/ai/client";
import { MODEL } from "@/lib/ai/chat";

/** Simple status endpoint for uptime checks. Exposes no secrets. */
export async function GET() {
  await connection(); // evaluate per request, not at build time
  return Response.json({
    status: "ok",
    model: MODEL,
    mode: isMockMode() ? "demo" : process.env.ANTHROPIC_API_KEY ? "live" : "kein-api-key",
    database: process.env.DATABASE_URL ? "postgres" : "pglite",
  });
}
