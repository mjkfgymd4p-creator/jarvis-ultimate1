import { toFile } from "@anthropic-ai/sdk";
import { getAnthropicClient } from "@/lib/ai/client";
import { describeError } from "@/lib/ai/chat";
import { getCurrentUser } from "@/lib/auth";
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES, uploadKind } from "@/lib/uploads";
import { saveAttachment } from "@/lib/user-data";

const MAX_PREVIEW_CHARS = 80_000;

/**
 * Uploads one file (image, PDF or text) to the Anthropic Files API and records
 * it for the user. The returned id is then sent with a chat message.
 */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });

  const client = getAnthropicClient();
  if (!client) {
    return Response.json({ error: "Es ist kein ANTHROPIC_API_KEY konfiguriert." }, { status: 503 });
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "Keine Datei erhalten" }, { status: 400 });
  }
  const kind = uploadKind(file.type, file.name);
  if (!kind) {
    return Response.json(
      { error: `Dateityp nicht unterstützt. Erlaubt: ${ALLOWED_UPLOAD_TYPES}` },
      { status: 415 },
    );
  }
  if (file.size === 0) return Response.json({ error: "Die Datei ist leer" }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) {
    return Response.json(
      { error: `Die Datei ist zu groß (max. ${Math.round(MAX_UPLOAD_BYTES / 1_000_000)} MB)` },
      { status: 413 },
    );
  }

  let preview: string | null = null;
  const rawPreview = form?.get("preview");
  if (
    kind.block === "image" &&
    typeof rawPreview === "string" &&
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(rawPreview) &&
    rawPreview.length <= MAX_PREVIEW_CHARS
  ) {
    preview = rawPreview;
  }

  const name = file.name.slice(0, 200) || "Datei";
  try {
    const uploaded = await client.files.upload({
      file: await toFile(Buffer.from(await file.arrayBuffer()), name, { type: kind.mimeType }),
    });
    const rec = { id: uploaded.id, name, mimeType: kind.mimeType, size: file.size, preview };
    await saveAttachment(user.id, rec);
    return Response.json({ attachment: rec });
  } catch (err) {
    console.error("[files] Upload fehlgeschlagen:", err);
    return Response.json({ error: describeError(err) }, { status: 502 });
  }
}
