"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { ItemJson, ItemKind, MemoryRecord } from "@/lib/stores";

export type OrganizerTab = "todo" | "reminder" | "note" | "memory";

const TABS: { id: OrganizerTab; label: string; icon: string }[] = [
  { id: "todo", label: "Aufgaben", icon: "✅" },
  { id: "reminder", label: "Erinnerungen", icon: "⏰" },
  { id: "note", label: "Notizen", icon: "📝" },
  { id: "memory", label: "Gedächtnis", icon: "🧠" },
];

type MemoryJson = Omit<MemoryRecord, "createdAt"> & { createdAt: string };

export function formatDue(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const time = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `Heute, ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Morgen, ${time}`;
  return d.toLocaleString("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { "content-type": "application/json" } : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Fehler ${res.status}`);
  return data as T;
}

export async function requestNotifications(): Promise<NotificationPermission | "unsupported"> {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  return Notification.requestPermission();
}

export function Organizer({
  open,
  tab,
  onTab,
  onClose,
  refreshKey,
}: {
  open: boolean;
  tab: OrganizerTab;
  onTab: (t: OrganizerTab) => void;
  onClose: () => void;
  /** Changes when the chat may have modified items or memories. */
  refreshKey: number;
}) {
  const [items, setItems] = useState<ItemJson[]>([]);
  const [memories, setMemories] = useState<MemoryJson[]>([]);
  const [showDone, setShowDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [due, setDue] = useState("");
  const [perm, setPerm] = useState<string>("default");

  const load = useCallback(async () => {
    try {
      const [i, m] = await Promise.all([
        api<{ items: ItemJson[] }>(`/api/items${showDone ? "?all=1" : ""}`),
        api<{ memories: MemoryJson[] }>("/api/memories"),
      ]);
      setItems(i.items);
      setMemories(m.memories);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Laden fehlgeschlagen");
    }
  }, [showDone]);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    setPerm(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  }, [open, load, refreshKey]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      if (tab === "memory") {
        if (!title.trim()) return;
        await api("/api/memories", { method: "POST", body: JSON.stringify({ content: title.trim() }) });
      } else {
        if (!title.trim()) return;
        if (tab === "reminder" && !due) {
          setError("Bitte einen Zeitpunkt wählen.");
          return;
        }
        await api("/api/items", {
          method: "POST",
          body: JSON.stringify({
            kind: tab as ItemKind,
            title: title.trim(),
            details: details.trim() || undefined,
            dueAt: due ? new Date(due).toISOString() : null,
          }),
        });
        if (tab === "reminder") setPerm(await requestNotifications());
      }
      setTitle("");
      setDetails("");
      setDue("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Speichern fehlgeschlagen");
    }
  }

  async function toggleDone(item: ItemJson) {
    setItems((list) => list.map((i) => (i.id === item.id ? { ...i, done: !i.done } : i)));
    await api(`/api/items/${item.id}`, { method: "PATCH", body: JSON.stringify({ done: !item.done }) }).catch(
      () => {},
    );
    void load();
  }

  async function removeItem(id: string) {
    setItems((list) => list.filter((i) => i.id !== id));
    await api(`/api/items/${id}`, { method: "DELETE" }).catch(() => {});
  }

  async function removeMemory(id: string) {
    setMemories((list) => list.filter((m) => m.id !== id));
    await api(`/api/memories/${id}`, { method: "DELETE" }).catch(() => {});
  }

  if (!open) return null;

  const visible = items.filter((i) => i.kind === tab);
  const counts: Record<string, number> = {
    todo: items.filter((i) => i.kind === "todo" && !i.done).length,
    reminder: items.filter((i) => i.kind === "reminder" && !i.done).length,
    note: items.filter((i) => i.kind === "note" && !i.done).length,
    memory: memories.length,
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label="Organizer">
      <button type="button" aria-label="Schließen" className="absolute inset-0 bg-black/50" onClick={onClose} />
      <section className="safe-bottom relative flex h-full w-full max-w-md flex-col border-l border-border bg-panel shadow-2xl">
        <header className="flex items-center gap-2 border-b border-border px-4 py-3">
          <h2 className="flex-1 text-lg font-semibold">Mein Jarvis</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2.5 py-1.5 text-muted hover:bg-panel-2 hover:text-text"
            aria-label="Organizer schließen"
          >
            ✕
          </button>
        </header>

        <nav className="grid grid-cols-4 gap-1 border-b border-border p-2" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => {
                onTab(t.id);
                setError(null);
              }}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-1 py-2 text-xs transition ${
                tab === t.id ? "bg-panel-2 text-text" : "text-muted hover:bg-panel-2/60 hover:text-text"
              }`}
            >
              <span className="text-base">{t.icon}</span>
              <span>
                {t.label}
                {counts[t.id] ? ` (${counts[t.id]})` : ""}
              </span>
            </button>
          ))}
        </nav>

        <form onSubmit={add} className="space-y-2 border-b border-border p-3">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              tab === "memory"
                ? "Etwas, das Jarvis sich merken soll…"
                : tab === "note"
                  ? "Titel der Notiz…"
                  : tab === "reminder"
                    ? "Woran soll ich dich erinnern?"
                    : "Neue Aufgabe…"
            }
            aria-label="Neuer Eintrag"
            maxLength={tab === "memory" ? 500 : 200}
            className="w-full rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent/60"
          />
          {tab === "note" && (
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Text (optional)"
              rows={3}
              className="w-full resize-y rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent/60"
            />
          )}
          <div className="flex gap-2">
            {(tab === "todo" || tab === "reminder") && (
              <input
                type="datetime-local"
                value={due}
                onChange={(e) => setDue(e.target.value)}
                aria-label={tab === "reminder" ? "Zeitpunkt" : "Fällig am (optional)"}
                className="min-w-0 flex-1 rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent/60"
              />
            )}
            <button
              type="submit"
              disabled={!title.trim()}
              className="ml-auto rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-[#0b1020] transition hover:brightness-110 disabled:opacity-40"
            >
              Hinzufügen
            </button>
          </div>
          {error && <p className="text-sm text-danger">{error}</p>}
        </form>

        <div className="flex-1 overflow-y-auto p-3" data-testid="organizer-list">
          {tab === "reminder" && perm !== "granted" && perm !== "unsupported" && (
            <button
              type="button"
              onClick={async () => setPerm(await requestNotifications())}
              className="mb-3 w-full rounded-lg border border-accent/50 bg-accent/10 px-3 py-2 text-left text-sm"
            >
              🔔 Benachrichtigungen aktivieren, damit Erinnerungen auch auffallen, wenn Jarvis im Hintergrund
              offen ist.
            </button>
          )}

          {tab === "memory" ? (
            <>
              <p className="mb-3 text-xs text-muted">
                Das weiß Jarvis über dich. Jarvis lernt aus euren Gesprächen dazu („Merk dir, dass …“). Einträge
                kannst du hier jederzeit löschen.
              </p>
              {memories.length === 0 && <Empty text="Noch nichts gespeichert." />}
              <ul className="space-y-1.5">
                {memories.map((m) => (
                  <li
                    key={m.id}
                    className="group flex items-start gap-2 rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm"
                  >
                    <span className="flex-1">{m.content}</span>
                    <button
                      type="button"
                      onClick={() => removeMemory(m.id)}
                      aria-label="Vergessen"
                      title="Vergessen"
                      className="text-muted hover:text-danger"
                    >
                      🗑
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              {visible.length === 0 && (
                <Empty
                  text={
                    tab === "todo"
                      ? "Keine offenen Aufgaben. Sag z. B. „Setz Milch auf meine Einkaufsliste“."
                      : tab === "reminder"
                        ? "Keine Erinnerungen. Sag z. B. „Erinnere mich morgen um 9 an den Zahnarzt“."
                        : "Keine Notizen. Sag z. B. „Notier dir meine Ideen für das Wochenende“."
                  }
                />
              )}
              <ul className="space-y-1.5">
                {visible.map((i) => {
                  const overdue = !i.done && i.dueAt && new Date(i.dueAt) < new Date();
                  return (
                    <li
                      key={i.id}
                      className="flex items-start gap-2.5 rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm"
                      data-testid="organizer-item"
                    >
                      {i.kind !== "note" && (
                        <input
                          type="checkbox"
                          checked={i.done}
                          onChange={() => toggleDone(i)}
                          aria-label={`${i.title} erledigt`}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className={i.done ? "text-muted line-through" : ""}>{i.title}</div>
                        {i.details && (
                          <div className="mt-1 whitespace-pre-wrap text-xs text-muted">{i.details}</div>
                        )}
                        {i.dueAt && (
                          <div className={`mt-0.5 text-xs ${overdue ? "text-danger" : "text-muted"}`}>
                            {i.kind === "reminder" ? "⏰ " : "📅 "}
                            {formatDue(i.dueAt)}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeItem(i.id)}
                        aria-label="Löschen"
                        title="Löschen"
                        className="text-muted hover:text-danger"
                      >
                        🗑
                      </button>
                    </li>
                  );
                })}
              </ul>
              {tab !== "note" && (
                <label className="mt-4 flex items-center gap-2 text-xs text-muted">
                  <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
                  Erledigte anzeigen
                </label>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="px-2 py-8 text-center text-sm text-muted">{text}</p>;
}
