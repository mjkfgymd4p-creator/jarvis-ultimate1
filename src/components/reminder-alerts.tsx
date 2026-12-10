"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ItemJson } from "@/lib/stores";
import { formatDue } from "./organizer";

const POLL_MS = 30_000;
const SEEN_KEY = "jarvis-notified";

function loadSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function saveSeen(seen: Set<string>) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-300)));
  } catch {}
}

function snoozeUntil(minutes = 10): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    for (const [i, freq] of [880, 1175].entries()) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.2, now + i * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + i * 0.18);
      osc.stop(now + i * 0.18 + 0.17);
    }
    setTimeout(() => void ctx.close(), 800);
  } catch {}
}

async function systemNotification(item: ItemJson) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const body = item.details ?? (item.dueAt ? formatDue(item.dueAt) : "");
  const opts = { body, icon: "/icons/icon-192.png", tag: `jarvis-${item.id}`, badge: "/icons/icon-192.png" };
  try {
    // On Android only the service worker may show notifications.
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return void (await reg.showNotification(`⏰ ${item.title}`, opts));
    new Notification(`⏰ ${item.title}`, opts);
  } catch {}
}

/**
 * Polls for due reminders and to-dos while the app is open, then shows an
 * in-app card, a system notification (if allowed) and a short sound.
 */
export function ReminderAlerts({ onChange }: { onChange?: () => void }) {
  const [alerts, setAlerts] = useState<ItemJson[]>([]);
  const seen = useRef<Set<string> | null>(null);

  const check = useCallback(async () => {
    if (document.visibilityState === "hidden" && typeof Notification !== "undefined" && Notification.permission !== "granted") {
      return;
    }
    const res = await fetch("/api/items?due=1", { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return;
    const { items } = (await res.json()) as { items: ItemJson[] };
    seen.current ??= loadSeen();
    const fresh = items.filter((i) => !seen.current!.has(`${i.id}@${i.dueAt}`));
    if (fresh.length === 0) return;
    for (const i of fresh) {
      seen.current.add(`${i.id}@${i.dueAt}`);
      void systemNotification(i);
    }
    saveSeen(seen.current);
    beep();
    setAlerts((prev) => [...prev.filter((p) => !fresh.some((f) => f.id === p.id)), ...fresh]);
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void check(), 1500);
    const timer = setInterval(() => void check(), POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [check]);

  async function act(item: ItemJson, action: "done" | "snooze") {
    setAlerts((prev) => prev.filter((a) => a.id !== item.id));
    const body =
      action === "done"
        ? { done: true }
        : { dueAt: snoozeUntil() };
    await fetch(`/api/items/${item.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => {});
    onChange?.();
  }

  if (alerts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-3">
      {alerts.map((a) => (
        <div
          key={a.id}
          role="alert"
          className="pointer-events-auto w-full max-w-md rounded-2xl border border-accent/50 bg-panel p-4 shadow-2xl"
          data-testid="reminder-alert"
        >
          <div className="flex items-start gap-3">
            <span className="text-2xl">⏰</span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{a.title}</div>
              {a.details && <div className="mt-0.5 text-sm text-muted">{a.details}</div>}
              {a.dueAt && <div className="mt-0.5 text-xs text-muted">{formatDue(a.dueAt)}</div>}
            </div>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => act(a, "snooze")}
              className="rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-panel-2 hover:text-text"
            >
              In 10 Min.
            </button>
            <button
              type="button"
              onClick={() => act(a, "done")}
              className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-[#0b1020] hover:brightness-110"
            >
              Erledigt
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
