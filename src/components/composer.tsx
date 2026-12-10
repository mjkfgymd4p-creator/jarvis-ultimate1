"use client";

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { prepareFile, uploadFile } from "@/lib/client-files";
import type { FileInfo } from "@/lib/display";
import { ACCEPT_ATTRIBUTE, MAX_ATTACHMENTS } from "@/lib/uploads";
import { getRecognitionCtor, type SpeechRecognitionLike } from "@/lib/speech";
import { FileChip } from "./file-chip";

type Pending = {
  key: string;
  name: string;
  preview: string | null;
  status: "uploading" | "done" | "error";
  error?: string;
  info?: FileInfo;
};

export function Composer({
  onSend,
  onStop,
  onVoiceMode,
  busy,
}: {
  onSend: (text: string, files: FileInfo[]) => void;
  onStop: () => void;
  onVoiceMode?: () => void;
  busy: boolean;
}) {
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    // Feature detection must run on the client only.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanListen(getRecognitionCtor() !== null);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const uploading = pending.some((p) => p.status === "uploading");
  const ready = pending.filter((p) => p.status === "done" && p.info).map((p) => p.info!);
  const canSend = !busy && !uploading && (text.trim().length > 0 || ready.length > 0);

  function submit() {
    if (!canSend) return;
    onSend(text.trim(), ready);
    setText("");
    setPending([]);
    recRef.current?.stop();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  function addFiles(list: FileList | File[]) {
    const files = Array.from(list);
    const room = MAX_ATTACHMENTS - pending.length;
    for (const [i, file] of files.entries()) {
      const key = `${Date.now()}-${i}-${file.name}`;
      if (i >= room) {
        setPending((p) => [
          ...p,
          { key, name: file.name, preview: null, status: "error", error: `Maximal ${MAX_ATTACHMENTS} Dateien` },
        ]);
        continue;
      }
      setPending((p) => [...p, { key, name: file.name, preview: null, status: "uploading" }]);
      void (async () => {
        try {
          const prepared = await prepareFile(file);
          setPending((p) => p.map((x) => (x.key === key ? { ...x, preview: prepared.preview } : x)));
          const info = await uploadFile(prepared.file, prepared.preview);
          setPending((p) => p.map((x) => (x.key === key ? { ...x, status: "done", info } : x)));
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Upload fehlgeschlagen";
          setPending((p) => p.map((x) => (x.key === key ? { ...x, status: "error", error: msg } : x)));
        }
      })();
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files);
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  }

  function toggleMic() {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "de-DE";
    rec.interimResults = true;
    rec.continuous = false;
    const base = text ? `${text.trimEnd()} ` : "";
    rec.onresult = (e) => {
      let transcript = "";
      for (let i = 0; i < e.results.length; i++) transcript += e.results[i][0].transcript;
      setText(base + transcript);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  const iconBtn =
    "grid h-10 w-10 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-panel-2 hover:text-text";

  return (
    <div
      className="safe-bottom border-t border-border bg-bg/90 px-3 pt-3 backdrop-blur sm:px-6"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div
        className={`mx-auto max-w-3xl rounded-2xl border bg-panel p-2 shadow-lg focus-within:border-accent/60 ${
          dragging ? "border-accent" : "border-border"
        }`}
      >
        {pending.length > 0 && (
          <div className="flex flex-wrap gap-2 px-1 pb-2" data-testid="pending-files">
            {pending.map((p) => (
              <FileChip
                key={p.key}
                name={p.name}
                preview={p.preview}
                mimeType={p.info?.mimeType}
                status={p.status}
                error={p.error}
                onRemove={() => setPending((list) => list.filter((x) => x.key !== p.key))}
              />
            ))}
          </div>
        )}
        <div className="flex items-end gap-1">
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={ACCEPT_ATTRIBUTE}
            className="hidden"
            data-testid="file-input"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            title="Datei oder Bild anhängen"
            aria-label="Datei anhängen"
            className={iconBtn}
          >
            📎
          </button>
          {canListen && (
            <button
              type="button"
              onClick={toggleMic}
              title={listening ? "Aufnahme stoppen" : "Spracheingabe"}
              aria-label={listening ? "Aufnahme stoppen" : "Spracheingabe"}
              className={`${iconBtn} ${listening ? "animate-pulse bg-danger/20 text-danger" : ""}`}
            >
              🎤
            </button>
          )}
          <textarea
            ref={ref}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={1}
            placeholder={listening ? "Ich höre zu…" : "Frag Jarvis etwas…"}
            aria-label="Nachricht"
            className="max-h-56 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 outline-none placeholder:text-muted"
          />
          {canListen && onVoiceMode && !busy && !text.trim() && pending.length === 0 ? (
            <button
              type="button"
              onClick={onVoiceMode}
              aria-label="Sprachmodus starten"
              title="Sprachmodus: freihändig mit Jarvis sprechen"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent text-[#0b1020] transition hover:brightness-110"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
                <rect x="3" y="9" width="2.5" height="6" rx="1.25" />
                <rect x="7.5" y="5" width="2.5" height="14" rx="1.25" />
                <rect x="12" y="7" width="2.5" height="10" rx="1.25" />
                <rect x="16.5" y="3" width="2.5" height="18" rx="1.25" />
              </svg>
            </button>
          ) : busy ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Antwort stoppen"
              title="Stoppen"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-panel-2 text-text transition hover:bg-border"
            >
              ■
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!canSend}
              aria-label="Senden"
              title="Senden (Enter)"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent font-bold text-[#0b1020] transition hover:brightness-110 disabled:opacity-40"
            >
              ↑
            </button>
          )}
        </div>
      </div>
      <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-muted">
        Jarvis kann Fehler machen. Wichtige Informationen bitte prüfen.
      </p>
    </div>
  );
}
