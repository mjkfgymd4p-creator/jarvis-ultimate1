"use client";

import type { FileInfo } from "./display";
import { MAX_UPLOAD_BYTES, uploadKind } from "./uploads";

const MAX_IMAGE_EDGE = 1568; // larger images are scaled down by Claude anyway
const PREVIEW_EDGE = 320;

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Bild konnte nicht gelesen werden"));
    };
    img.src = url;
  });
}

function draw(img: HTMLImageElement, maxEdge: number): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff"; // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Bild konnte nicht umgewandelt werden"))), "image/jpeg", quality),
  );
}

/**
 * Prepares a file for upload: large photos are scaled down and re-encoded as
 * JPEG (keeps uploads small and fast on mobile), and images get a small
 * preview for the chat history.
 */
export async function prepareFile(file: File): Promise<{ file: File; preview: string | null }> {
  const kind = uploadKind(file.type, file.name);
  if (!kind) throw new Error(`„${file.name}“: Dateityp wird nicht unterstützt`);
  if (kind.block !== "image") {
    if (file.size > MAX_UPLOAD_BYTES) throw new Error(`„${file.name}“ ist zu groß (max. 4 MB)`);
    return { file, preview: null };
  }

  const img = await loadImage(file);
  const preview = draw(img, PREVIEW_EDGE).toDataURL("image/jpeg", 0.7);
  let out: File = file;
  const tooBig = Math.max(img.naturalWidth, img.naturalHeight) > MAX_IMAGE_EDGE;
  if (file.type !== "image/gif" && (tooBig || file.size > 1_500_000)) {
    const blob = await toBlob(draw(img, MAX_IMAGE_EDGE), 0.85);
    out = new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  }
  if (out.size > MAX_UPLOAD_BYTES) throw new Error(`„${file.name}“ ist zu groß (max. 4 MB)`);
  return { file: out, preview };
}

export async function uploadFile(file: File, preview: string | null): Promise<FileInfo> {
  const form = new FormData();
  form.append("file", file, file.name);
  if (preview) form.append("preview", preview);
  const res = await fetch("/api/files", { method: "POST", body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Upload fehlgeschlagen (${res.status})`);
  const a = data.attachment as FileInfo;
  return { id: a.id, name: a.name, mimeType: a.mimeType, preview: a.preview };
}
