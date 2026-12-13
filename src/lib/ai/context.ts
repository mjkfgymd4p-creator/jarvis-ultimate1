import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { MemoryRecord } from "../stores";

/**
 * Builds the per-user context that is appended to a conversation as a
 * `role: "system"` message whenever it changes. The top-level system prompt
 * stays frozen, so the prompt cache and the model's earlier thinking stay
 * valid; the newest context message wins.
 */
export function buildContextMessage(opts: {
  memories: Pick<MemoryRecord, "id" | "content">[];
  timezone: string;
  voice: boolean;
}): string {
  const lines = [
    "Nutzerkontext (ersetzt frühere Nutzerkontexte in diesem Gespräch):",
    `Zeitzone des Nutzers: ${opts.timezone}`,
    "",
    "Gespeicherte Informationen über den Nutzer (id: Information):",
  ];
  if (opts.memories.length === 0) lines.push("(noch keine)");
  for (const m of opts.memories) lines.push(`- ${m.id}: ${m.content}`);
  lines.push("");
  if (opts.voice) {
    lines.push(
      "Sprachmodus: AN. Deine Antwort wird vorgelesen. Antworte kurz und natürlich gesprochen (meist 1 bis 4 Sätze), ohne Markdown, Listen, Tabellen, Emojis oder Links. Schreibe Zahlen, Einheiten und Uhrzeiten so, wie man sie ausspricht.",
    );
  } else {
    lines.push("Sprachmodus: aus (normaler Text-Chat).");
  }
  return lines.join("\n");
}

/** Validates an IANA time zone name, falling back to Europe/Berlin. */
export function safeTimezone(tz: string | undefined | null): string {
  if (!tz) return "Europe/Berlin";
  try {
    new Intl.DateTimeFormat("de-DE", { timeZone: tz });
    return tz;
  } catch {
    return "Europe/Berlin";
  }
}

/**
 * A mid-conversation system message must be followed by an assistant turn.
 * If a turn failed before Claude answered, its context message is followed by
 * the next user message; such messages are dropped (deterministically, so the
 * history sent to the API stays the same from turn to turn).
 */
export function normalizeHistory(history: BetaMessageParam[]): BetaMessageParam[] {
  return history.filter(
    (m, i) => m.role !== "system" || history[i + 1]?.role === "assistant",
  );
}

/** The text of the newest context (system) message in a history, if any. */
export function lastContext(history: BetaMessageParam[]): string | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === "system") return typeof m.content === "string" ? m.content : null;
  }
  return null;
}
