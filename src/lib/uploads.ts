// Shared between server and client: which files can be attached.

/** Vercel Functions accept request bodies up to 4.5 MB. */
export const MAX_UPLOAD_BYTES = 4_000_000;
export const MAX_ATTACHMENTS = 5;

export const ALLOWED_UPLOAD_TYPES = "Bilder (JPG, PNG, GIF, WebP), PDF, Text (TXT, MD, CSV)";
export const ACCEPT_ATTRIBUTE =
  "image/jpeg,image/png,image/gif,image/webp,application/pdf,text/plain,text/markdown,text/csv,.txt,.md,.csv";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const TEXT_EXT = /\.(txt|md|markdown|csv)$/i;

export type UploadKind = { block: "image" | "document"; mimeType: string };

/** Returns how a file is sent to Claude, or null if it is not supported. */
export function uploadKind(type: string, name: string): UploadKind | null {
  if (IMAGE_TYPES.has(type)) return { block: "image", mimeType: type };
  if (type === "application/pdf") return { block: "document", mimeType: type };
  if (type.startsWith("text/") || TEXT_EXT.test(name)) {
    // Text documents are sent as plain text.
    return { block: "document", mimeType: "text/plain" };
  }
  return null;
}
