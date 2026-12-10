import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";

// Optional natural voice output via ElevenLabs. Enabled when both
// ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID are set; otherwise the browser
// falls back to its built-in German voice.

function config() {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  const voiceId = process.env.ELEVENLABS_VOICE_ID;
  if (!apiKey || !voiceId) return null;
  return {
    apiKey,
    voiceId,
    modelId: process.env.ELEVENLABS_MODEL_ID || "eleven_multilingual_v2",
  };
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  return Response.json({ enabled: config() !== null });
}

const bodySchema = z.object({ text: z.string().trim().min(1).max(5000) });

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const cfg = config();
  if (!cfg) return Response.json({ error: "Sprachausgabe nicht konfiguriert" }, { status: 404 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ungültiger Text" }, { status: 400 });

  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(cfg.voiceId)}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": cfg.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text: parsed.data.text, model_id: cfg.modelId }),
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(30_000)]),
    },
  ).catch((err: unknown) => {
    console.error("[tts] Verbindung fehlgeschlagen:", err);
    return null;
  });
  if (!res || !res.ok || !res.body) {
    if (res) console.error("[tts] ElevenLabs antwortete mit", res.status, await res.text().catch(() => ""));
    return Response.json({ error: "Sprachausgabe fehlgeschlagen" }, { status: 502 });
  }
  return new Response(res.body, {
    headers: { "content-type": "audio/mpeg", "cache-control": "no-store" },
  });
}
