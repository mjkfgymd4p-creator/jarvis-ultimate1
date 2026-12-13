"use client";

import { memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import type { DisplayMessage, Part } from "@/lib/display";
import { SentFiles } from "./file-chip";

const TOOL_LABELS: Record<string, string> = {
  get_weather: "Wetter",
  calculate: "Rechner",
  get_current_time: "Uhrzeit",
  web_search: "Websuche",
  web_fetch: "Webseite lesen",
  remember: "Gemerkt",
  forget: "Vergessen",
  create_item: "Eintrag angelegt",
  list_items: "Einträge angesehen",
  update_item: "Eintrag geändert",
  delete_item: "Eintrag gelöscht",
};

const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-chat">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});

function Thinking({ text, active }: { text: string; active: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 text-muted transition hover:text-text"
        aria-expanded={open}
      >
        <span className={active ? "animate-pulse" : ""}>💭</span>
        {active ? "Denkt nach…" : "Gedankengang"}
        <span className={`transition ${open ? "rotate-90" : ""}`}>›</span>
      </button>
      {open && (
        <div className="mt-2 whitespace-pre-wrap border-l-2 border-border pl-3 text-muted">
          {text}
        </div>
      )}
    </div>
  );
}

function ToolBadge({ part }: { part: Extract<Part, { type: "tool" }> }) {
  const label = TOOL_LABELS[part.name] ?? part.name;
  const icon = part.status === "running" ? "⏳" : part.status === "error" ? "⚠️" : "✓";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${
        part.status === "error"
          ? "border-danger/40 text-danger"
          : "border-border bg-panel-2 text-muted"
      }`}
      data-testid="tool-badge"
    >
      <span className={part.status === "running" ? "animate-spin" : ""}>{icon}</span>
      {label}
      {part.status === "running" && "…"}
    </span>
  );
}

function Sources({ items }: { items: { url: string; title: string }[] }) {
  const unique = items.filter((s, i) => items.findIndex((x) => x.url === s.url) === i).slice(0, 8);
  return (
    <div className="flex flex-wrap gap-1.5">
      {unique.map((s) => {
        let host = s.url;
        try {
          host = new URL(s.url).hostname.replace(/^www\./, "");
        } catch {}
        return (
          <a
            key={s.url}
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
            title={s.title}
            className="max-w-[16rem] truncate rounded-lg border border-border bg-panel-2 px-2 py-1 text-xs text-muted transition hover:text-accent"
          >
            🔗 {host}
          </a>
        );
      })}
    </div>
  );
}

export function MessageView({
  message,
  streaming,
  onSpeak,
}: {
  message: DisplayMessage;
  streaming?: boolean;
  onSpeak?: (text: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  if (message.role === "user") {
    const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    const files = message.parts.flatMap((p) => (p.type === "files" ? p.items : []));
    return (
      <div className="flex flex-col items-end gap-2" data-testid="user-message">
        {files.length > 0 && <SentFiles items={files} />}
        {text && (
          <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-user px-4 py-2.5 text-white shadow-sm">
            {text}
          </div>
        )}
      </div>
    );
  }

  const fullText = message.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("\n\n");
  const lastIdx = message.parts.length - 1;
  const showTyping = streaming && (lastIdx < 0 || message.parts[lastIdx].type !== "text");

  return (
    <div className="group flex gap-3" data-testid="assistant-message">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon.svg" alt="" className="mt-0.5 h-7 w-7 shrink-0" />
      <div className="min-w-0 flex-1 space-y-3">
        {message.parts.map((part, i) => {
          if (part.type === "text") return <Markdown key={i} text={part.text} />;
          if (part.type === "thinking")
            return <Thinking key={i} text={part.text} active={!!streaming && i === lastIdx} />;
          if (part.type === "sources") return <Sources key={i} items={part.items} />;
          if (part.type === "files") return null;
          return (
            <div key={i}>
              <ToolBadge part={part} />
            </div>
          );
        })}
        {showTyping && (
          <div className="flex gap-1 py-2" aria-label="Jarvis schreibt">
            <span className="typing-dot h-2 w-2 rounded-full bg-accent" />
            <span className="typing-dot h-2 w-2 rounded-full bg-accent" />
            <span className="typing-dot h-2 w-2 rounded-full bg-accent" />
          </div>
        )}
        {!streaming && fullText && (
          <div className="flex gap-1 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100">
            <button
              type="button"
              className="rounded-lg px-2 py-1 text-xs text-muted hover:bg-panel-2 hover:text-text"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(fullText);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } catch {}
              }}
            >
              {copied ? "✓ Kopiert" : "Kopieren"}
            </button>
            {onSpeak && (
              <button
                type="button"
                className="rounded-lg px-2 py-1 text-xs text-muted hover:bg-panel-2 hover:text-text"
                onClick={() => onSpeak(fullText)}
              >
                🔊 Vorlesen
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
