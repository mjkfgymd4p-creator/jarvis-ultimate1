"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatEvent } from "@/lib/ai/chat";
import { signOut, useSession } from "@/lib/auth-client";
import { appendText, type DisplayMessage, type Part } from "@/lib/display";
import { readNdjson } from "@/lib/ndjson";
import { Composer } from "./composer";
import { Logo } from "./logo";
import { MessageView } from "./message-view";

type ConversationItem = { id: string; title: string; updatedAt: string };

const SUGGESTIONS = [
  "Wie wird das Wetter morgen in Berlin?",
  "Was gibt es Neues in der KI-Forschung?",
  "Rechne 18 % Rabatt auf 249,90 € aus",
  "Erklär mir Quantencomputer in 3 Sätzen",
];

function setUrlConversation(id: string | null) {
  const url = id ? `/?c=${id}` : "/";
  window.history.replaceState(null, "", url);
}

export function ChatApp() {
  const router = useRouter();
  const { data: session } = useSession();
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const handleUnauthorized = useCallback(() => {
    router.replace("/login");
  }, [router]);

  const refreshConversations = useCallback(async () => {
    const res = await fetch("/api/conversations", { cache: "no-store" });
    if (res.status === 401) return handleUnauthorized();
    if (res.ok) setConversations((await res.json()).conversations);
  }, [handleUnauthorized]);

  const openConversation = useCallback(
    async (id: string) => {
      abortRef.current?.abort();
      setActiveId(id);
      setUrlConversation(id);
      setSidebarOpen(false);
      setError(null);
      setLoading(true);
      try {
        const res = await fetch(`/api/conversations/${id}`, { cache: "no-store" });
        if (res.status === 401) return handleUnauthorized();
        if (!res.ok) {
          setActiveId(null);
          setUrlConversation(null);
          setMessages([]);
          return;
        }
        const data = await res.json();
        setMessages(data.messages);
        stickToBottom.current = true;
      } finally {
        setLoading(false);
      }
    },
    [handleUnauthorized],
  );

  // Initial load: theme, conversation list, conversation from the URL.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(document.documentElement.classList.contains("light") ? "light" : "dark");
    void refreshConversations();
    const id = new URLSearchParams(window.location.search).get("c");
    if (id) void openConversation(id);
  }, [refreshConversations, openConversation]);

  // Auto-scroll while streaming, unless the user scrolled up.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function newChat() {
    abortRef.current?.abort();
    setActiveId(null);
    setUrlConversation(null);
    setMessages([]);
    setError(null);
    setSidebarOpen(false);
  }

  function updateAssistant(fn: (parts: Part[]) => Part[]) {
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (!last || last.role !== "assistant") return prev;
      return [...prev.slice(0, -1), { ...last, parts: fn(last.parts) }];
    });
  }

  async function send(text: string) {
    if (busy) return;
    setError(null);
    stickToBottom.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", parts: [{ type: "text", text }] },
      { id: `a-${Date.now()}`, role: "assistant", parts: [] },
    ]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: activeId ?? undefined, message: text }),
        signal: controller.signal,
      });
      if (res.status === 401) return handleUnauthorized();
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Serverfehler (${res.status})`);
      }

      for await (const event of readNdjson<ChatEvent>(res.body)) {
        switch (event.type) {
          case "start":
            if (!activeId) {
              setActiveId(event.conversationId);
              setUrlConversation(event.conversationId);
              setConversations((prev) => [
                { id: event.conversationId, title: event.title, updatedAt: new Date().toISOString() },
                ...prev.filter((c) => c.id !== event.conversationId),
              ]);
            }
            break;
          case "text":
            updateAssistant((parts) => appendText(parts, "text", event.text));
            break;
          case "thinking":
            updateAssistant((parts) => appendText(parts, "thinking", event.text));
            break;
          case "tool_start":
            updateAssistant((parts) => [
              ...parts,
              { type: "tool", id: event.id, name: event.name, status: "running" },
            ]);
            break;
          case "tool_end":
            updateAssistant((parts) =>
              parts.map((p) =>
                p.type === "tool" && p.id === event.id
                  ? { ...p, status: event.isError ? "error" : "done" }
                  : p,
              ),
            );
            break;
          case "sources":
            updateAssistant((parts) => [...parts, { type: "sources", items: event.items }]);
            break;
          case "error":
            setError(event.message);
            break;
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Verbindung unterbrochen.");
      }
    } finally {
      // Mark unfinished tools and drop an empty assistant bubble.
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (!last || last.role !== "assistant") return prev;
        if (last.parts.length === 0) return prev.slice(0, -1);
        return [
          ...prev.slice(0, -1),
          {
            ...last,
            parts: last.parts.map((p) =>
              p.type === "tool" && p.status === "running" ? { ...p, status: "error" } : p,
            ),
          },
        ];
      });
      setBusy(false);
      abortRef.current = null;
      void refreshConversations();
    }
  }

  async function removeConversation(id: string) {
    if (!confirm("Dieses Gespräch wirklich löschen?")) return;
    const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    if (res.ok) {
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (id === activeId) newChat();
    }
  }

  async function renameConversationTitle(id: string, current: string) {
    const title = prompt("Neuer Titel:", current)?.trim();
    if (!title || title === current) return;
    const res = await fetch(`/api/conversations/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title }),
    });
    if (res.ok) setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
  }

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("light", next === "light");
    try {
      localStorage.setItem("jarvis-theme", next);
    } catch {}
  }

  function speak(text: string) {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const plain = text.replace(/[*_`#>|[\]()]/g, "").replace(/https?:\/\/\S+/g, "");
    const utterance = new SpeechSynthesisUtterance(plain);
    utterance.lang = "de-DE";
    window.speechSynthesis.speak(utterance);
  }

  async function logout() {
    await signOut();
    router.replace("/login");
    router.refresh();
  }

  const userName = session?.user?.name || session?.user?.email || "";

  return (
    <div className="flex h-dvh overflow-hidden">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 flex w-72 flex-col border-r border-border bg-panel transition-transform md:static md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
        aria-label="Gespräche"
      >
        <div className="flex items-center gap-2 p-4">
          <Logo className="h-8 w-8" />
          <span className="text-lg font-semibold tracking-wide">Jarvis</span>
        </div>
        <div className="px-3">
          <button
            type="button"
            onClick={newChat}
            className="w-full rounded-xl border border-border bg-panel-2 px-3 py-2.5 text-left text-sm font-medium transition hover:border-accent/60"
          >
            ＋ Neues Gespräch
          </button>
        </div>
        <nav className="mt-3 flex-1 overflow-y-auto px-2 pb-3" data-testid="conversation-list">
          {conversations.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-muted">Noch keine Gespräche.</p>
          )}
          {conversations.map((c) => (
            <div
              key={c.id}
              className={`group flex items-center rounded-lg text-sm ${
                c.id === activeId ? "bg-panel-2 text-text" : "text-muted hover:bg-panel-2/60 hover:text-text"
              }`}
            >
              <button
                type="button"
                onClick={() => openConversation(c.id)}
                className="min-w-0 flex-1 truncate px-3 py-2 text-left"
                title={c.title}
              >
                {c.title}
              </button>
              <div className="flex shrink-0 opacity-100 md:opacity-0 md:group-hover:opacity-100">
                <button
                  type="button"
                  onClick={() => renameConversationTitle(c.id, c.title)}
                  className="px-1.5 py-2 hover:text-accent"
                  aria-label="Umbenennen"
                  title="Umbenennen"
                >
                  ✎
                </button>
                <button
                  type="button"
                  onClick={() => removeConversation(c.id)}
                  className="px-1.5 py-2 pr-2.5 hover:text-danger"
                  aria-label="Löschen"
                  title="Löschen"
                >
                  🗑
                </button>
              </div>
            </div>
          ))}
        </nav>
        <div className="flex items-center gap-2 border-t border-border p-3 text-sm">
          <div className="min-w-0 flex-1 truncate text-muted" title={userName}>
            {userName}
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-lg px-2 py-1.5 hover:bg-panel-2"
            aria-label="Farbschema wechseln"
            title={theme === "dark" ? "Helles Design" : "Dunkles Design"}
          >
            {theme === "dark" ? "☀️" : "🌙"}
          </button>
          <button
            type="button"
            onClick={logout}
            className="rounded-lg px-2 py-1.5 text-muted hover:bg-panel-2 hover:text-text"
          >
            Abmelden
          </button>
        </div>
      </aside>

      {sidebarOpen && (
        <button
          type="button"
          aria-label="Menü schließen"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-20 bg-black/50 md:hidden"
        />
      )}

      {/* Main */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2.5 md:hidden">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="rounded-lg px-2.5 py-1.5 text-lg hover:bg-panel-2"
            aria-label="Menü öffnen"
          >
            ☰
          </button>
          <span className="flex-1 truncate font-semibold">
            {conversations.find((c) => c.id === activeId)?.title ?? "Jarvis"}
          </span>
          <button
            type="button"
            onClick={newChat}
            className="rounded-lg px-2.5 py-1.5 text-lg hover:bg-panel-2"
            aria-label="Neues Gespräch"
          >
            ＋
          </button>
        </header>

        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          className="flex-1 overflow-y-auto"
        >
          {messages.length === 0 && !loading ? (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-6 py-10 text-center">
              <Logo className="h-20 w-20" />
              <h1 className="mt-5 text-2xl font-semibold sm:text-3xl">
                {userName ? `Hallo ${userName.split(" ")[0]}, wie kann ich helfen?` : "Wie kann ich helfen?"}
              </h1>
              <p className="mt-2 text-sm text-muted">
                Ich kann im Web suchen, das Wetter abrufen, rechnen und vieles mehr.
              </p>
              <div className="mt-8 grid w-full gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="rounded-xl border border-border bg-panel px-4 py-3 text-left text-sm transition hover:border-accent/60"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
              {loading && <p className="text-center text-sm text-muted">Lade Gespräch…</p>}
              {messages.map((m, i) => (
                <MessageView
                  key={m.id}
                  message={m}
                  streaming={busy && i === messages.length - 1}
                  onSpeak={speak}
                />
              ))}
              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger"
                >
                  {error}
                </div>
              )}
            </div>
          )}
        </div>

        <Composer onSend={send} onStop={() => abortRef.current?.abort()} busy={busy} />
      </main>
    </div>
  );
}
