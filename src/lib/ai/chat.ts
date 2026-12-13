import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageContentParam,
  BetaMessageParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { extractSources, type Source } from "../display";
import { SYSTEM_PROMPT } from "./system-prompt";
import { createTools, type ToolContext } from "./tools";

export const MODEL = process.env.JARVIS_MODEL || "claude-opus-5-5";
export const EFFORT = (process.env.JARVIS_EFFORT || "medium") as
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";
const MAX_TOKENS = 32000;
const MAX_ITERATIONS = 12;
const MAX_CONSECUTIVE_RETRIES = 2;

/** Events streamed to the browser (one JSON object per line). */
export type ChatEvent =
  | { type: "start"; conversationId: string; title: string }
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool_start"; id: string; name: string }
  | { type: "tool_end"; id: string; name: string; isError: boolean }
  | { type: "sources"; items: Source[] }
  | { type: "error"; message: string }
  | { type: "done" };

/** A message that should be persisted, in API shape. */
export type PersistMessage = {
  role: "user" | "assistant";
  content: BetaMessageContentParam;
};

class TruncatedToolInput extends Error {}

/** Converts SDK/API errors into a short German message for the UI. */
export function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError)
    return "Der Anthropic-API-Schlüssel ist ungültig. Bitte ANTHROPIC_API_KEY prüfen.";
  if (err instanceof Anthropic.PermissionDeniedError)
    return "Der API-Schlüssel hat keine Berechtigung für dieses Modell.";
  if (err instanceof Anthropic.RateLimitError)
    return "Zu viele Anfragen gerade. Bitte in einem Moment erneut versuchen.";
  if (err instanceof Anthropic.BadRequestError)
    return `Die Anfrage wurde abgelehnt: ${err.message}`;
  if (err instanceof Anthropic.InternalServerError)
    return "Claude ist gerade überlastet oder nicht erreichbar. Bitte gleich nochmal versuchen.";
  if (err instanceof Anthropic.APIConnectionError)
    return "Keine Verbindung zur Anthropic-API. Bitte Netzwerk prüfen.";
  if (err instanceof Anthropic.APIError) return `API-Fehler: ${err.message}`;
  if (err instanceof TruncatedToolInput)
    return "Die Antwort war zu lang und wurde abgeschnitten. Bitte die Frage aufteilen.";
  if (err instanceof Error) return err.message;
  return "Unbekannter Fehler";
}

function toolNameForBlock(block: BetaContentBlock): string | null {
  if (block.type === "tool_use" || block.type === "server_tool_use") return block.name;
  return null;
}

/**
 * Runs one user turn: streams Claude's answer, executes tools, and reports
 * the messages to persist (append-only: the history is never edited).
 */
export async function runChatTurn(opts: {
  client: Anthropic;
  history: BetaMessageParam[];
  onEvent: (event: ChatEvent) => void;
  onPersist: (msg: PersistMessage) => Promise<void>;
  signal?: AbortSignal;
  /** Enables the per-user tools (memory, notes, to-dos, reminders). */
  toolContext?: ToolContext;
}): Promise<void> {
  const { client, onEvent, onPersist, signal } = opts;
  const tools = createTools(opts.toolContext);
  const toolNames = new Map<string, string>();

  const makeRunner = (messages: BetaMessageParam[]) =>
    client.beta.messages.toolRunner(
      {
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: [
          { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
        ],
        // drop_block: if the prefix of an older conversation changed (e.g. a
        // new tool or prompt after an update), its earlier thinking blocks are
        // dropped instead of failing the request.
        thinking: {
          type: "adaptive",
          display: "summarized",
          block_binding: { prefix_mismatch_behavior: "drop_block" },
        },
        output_config: { effort: EFFORT },
        tools,
        messages,
        betas: ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"],
        fallbacks: "default",
        cache_control: { type: "ephemeral" },
        max_iterations: MAX_ITERATIONS,
        thread: false,
        stream: true,
      },
      { signal },
    );

  // Our own copy of the conversation, appended as each turn completes.
  const conversation: BetaMessageParam[] = [...opts.history];
  // A paused assistant turn (pause_turn) is continued by the next response;
  // both halves are stored as one assistant message.
  let pausedContent: BetaContentBlock[] | null = null;
  let runner = makeRunner(conversation);

  for (let attempt = 0; ; attempt++) {
    try {
      for await (const messageStream of runner) {
        for await (const event of messageStream) {
          if (event.type === "content_block_start") {
            const name = toolNameForBlock(event.content_block as BetaContentBlock);
            if (name && "id" in event.content_block) {
              toolNames.set(event.content_block.id, name);
              onEvent({ type: "tool_start", id: event.content_block.id, name });
            } else if (
              event.content_block.type === "web_search_tool_result" ||
              event.content_block.type === "web_fetch_tool_result"
            ) {
              const id = event.content_block.tool_use_id;
              const content = event.content_block.content as unknown;
              const isError =
                !!content && !Array.isArray(content) &&
                typeof content === "object" &&
                (content as { type?: string }).type?.endsWith("_error") === true;
              onEvent({ type: "tool_end", id, name: toolNames.get(id) ?? "web", isError });
              const sources = extractSources(content);
              if (sources.length) onEvent({ type: "sources", items: sources });
            }
          } else if (event.type === "content_block_delta") {
            if (event.delta.type === "text_delta") {
              onEvent({ type: "text", text: event.delta.text });
            } else if (event.delta.type === "thinking_delta" && event.delta.thinking) {
              onEvent({ type: "thinking", text: event.delta.thinking });
            }
          }
        }

        const message: BetaMessage = await messageStream.finalMessage();
        attempt = 0; // the turn completed; the retry cap is on consecutive failures

        const hasToolUse = message.content.some((b) => b.type === "tool_use");
        if (message.stop_reason === "max_tokens" && hasToolUse) {
          throw new TruncatedToolInput("tool input truncated");
        }
        if (message.stop_reason === "refusal") {
          onEvent({
            type: "error",
            message:
              "Diese Anfrage kann ich leider nicht beantworten. Formuliere sie gern anders.",
          });
          return;
        }

        if (message.stop_reason === "pause_turn") {
          pausedContent = [...(pausedContent ?? []), ...message.content];
          continue; // the runner resumes the paused turn itself
        }

        const assistantContent = [...(pausedContent ?? []), ...message.content];
        pausedContent = null;
        const assistantMsg: BetaMessageParam = {
          role: "assistant",
          content: assistantContent as BetaMessageContentParam,
        };

        if (hasToolUse) {
          // Runs the client tools (cached: the runner will not run them again).
          const toolResponse = await runner.generateToolResponse(signal);
          if (!toolResponse) {
            conversation.push(assistantMsg);
            await onPersist(assistantMsg as PersistMessage);
            continue;
          }
          const results = Array.isArray(toolResponse.content) ? toolResponse.content : [];
          for (const block of results) {
            if (block.type === "tool_result") {
              onEvent({
                type: "tool_end",
                id: block.tool_use_id,
                name: toolNames.get(block.tool_use_id) ?? "tool",
                isError: block.is_error === true,
              });
            }
          }
          // Persist the tool call together with its results, so the stored
          // history never ends with an unanswered tool_use.
          conversation.push(assistantMsg, toolResponse);
          await onPersist(assistantMsg as PersistMessage);
          await onPersist(toolResponse as PersistMessage);
        } else {
          conversation.push(assistantMsg);
          await onPersist(assistantMsg as PersistMessage);
          if (message.stop_reason === "max_tokens") {
            onEvent({ type: "text", text: "\n\n_(Antwort wurde wegen Längenbegrenzung gekürzt.)_" });
          }
        }
      }
      return;
    } catch (err) {
      if (signal?.aborted) throw err;
      const retryable =
        !(err instanceof Anthropic.APIError) &&
        !(err instanceof TruncatedToolInput) &&
        attempt < MAX_CONSECUTIVE_RETRIES;
      if (!retryable) throw err;
      // Unparseable tool JSON or a dropped connection: re-issue the turn from
      // the conversation so far (completed tool calls are not re-run).
      pausedContent = null;
      runner = makeRunner(conversation);
    }
  }
}
