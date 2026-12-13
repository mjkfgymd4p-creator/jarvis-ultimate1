/* eslint-disable @next/next/no-img-element */
"use client";

function iconFor(name: string, mimeType?: string) {
  if (mimeType?.startsWith("image/") || /\.(jpe?g|png|gif|webp|heic)$/i.test(name)) return "🖼️";
  if (mimeType === "application/pdf" || /\.pdf$/i.test(name)) return "📄";
  return "📝";
}

export function FileChip({
  name,
  preview,
  mimeType,
  status = "done",
  error,
  onRemove,
}: {
  name: string;
  preview: string | null;
  mimeType?: string;
  status?: "uploading" | "done" | "error";
  error?: string;
  onRemove?: () => void;
}) {
  return (
    <div
      className={`relative flex max-w-[15rem] items-center gap-2 rounded-xl border bg-panel-2 p-1.5 pr-2 text-xs ${
        status === "error" ? "border-danger/50 text-danger" : "border-border"
      }`}
      title={error ?? name}
      data-testid="file-chip"
    >
      {preview ? (
        <img src={preview} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-panel text-lg">
          {iconFor(name, mimeType)}
        </span>
      )}
      <div className="min-w-0">
        <div className="truncate font-medium">{name}</div>
        <div className="truncate text-muted">
          {status === "uploading" ? "Wird hochgeladen…" : status === "error" ? error : "Bereit"}
        </div>
      </div>
      {status === "uploading" && (
        <span className="absolute inset-x-2 bottom-0.5 h-0.5 overflow-hidden rounded bg-border">
          <span className="upload-bar block h-full w-1/3 bg-accent" />
        </span>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`${name} entfernen`}
          className="ml-1 rounded-full px-1.5 text-muted hover:bg-panel hover:text-text"
        >
          ✕
        </button>
      )}
    </div>
  );
}

/** Attachments as shown inside a sent user message. */
export function SentFiles({
  items,
}: {
  items: { id: string; name: string; mimeType: string; preview: string | null }[];
}) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {items.map((f) =>
        f.preview ? (
          <img
            key={f.id}
            src={f.preview}
            alt={f.name}
            title={f.name}
            className="max-h-48 min-h-16 min-w-16 max-w-[14rem] rounded-xl border border-border bg-panel-2 object-cover"
          />
        ) : (
          <div
            key={f.id}
            className="flex items-center gap-2 rounded-xl border border-border bg-panel-2 px-3 py-2 text-sm"
            title={f.name}
          >
            <span>{iconFor(f.name, f.mimeType)}</span>
            <span className="max-w-[12rem] truncate">{f.name}</span>
          </div>
        ),
      )}
    </div>
  );
}
