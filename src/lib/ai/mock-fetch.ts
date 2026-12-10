/**
 * A fake `fetch` for the Anthropic SDK that answers /v1/messages with
 * Server-Sent Events shaped like the real API. Used by tests and by the demo
 * mode (JARVIS_MOCK=1), so the whole stack - SDK, tool runner, tools,
 * persistence and UI - can run without an API key.
 *
 * Behaviour: if the latest user text contains a digit and an operator
 * (e.g. "Was ist 12*7?") and no tool result was returned yet, the mock calls
 * the `calculate` tool first; after a tool result it answers with the result.
 * Otherwise it echoes a short greeting.
 */

type SseEvent = { event: string; data: unknown };

function sse(events: SseEvent[]): Response {
  const body = events
    .map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`)
    .join("");
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream", "request-id": "req_mock" },
  });
}

let counter = 0;

function messageEvents(
  blocks: (
    | { type: "text"; text: string }
    | { type: "thinking"; text: string }
    | { type: "tool_use"; id: string; name: string; input: unknown }
  )[],
  stopReason: string,
): SseEvent[] {
  const id = `msg_mock_${++counter}`;
  const events: SseEvent[] = [
    {
      event: "message_start",
      data: {
        type: "message_start",
        message: {
          id,
          type: "message",
          role: "assistant",
          model: "mock",
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 1 },
        },
      },
    },
  ];
  blocks.forEach((block, index) => {
    if (block.type === "text") {
      events.push({
        event: "content_block_start",
        data: { type: "content_block_start", index, content_block: { type: "text", text: "" } },
      });
      // Stream word by word, like the real API.
      for (const chunk of block.text.match(/\S+\s*/g) ?? [block.text]) {
        events.push({
          event: "content_block_delta",
          data: { type: "content_block_delta", index, delta: { type: "text_delta", text: chunk } },
        });
      }
    } else if (block.type === "thinking") {
      events.push({
        event: "content_block_start",
        data: {
          type: "content_block_start",
          index,
          content_block: { type: "thinking", thinking: "", signature: "" },
        },
      });
      events.push({
        event: "content_block_delta",
        data: {
          type: "content_block_delta",
          index,
          delta: { type: "thinking_delta", thinking: block.text },
        },
      });
      events.push({
        event: "content_block_delta",
        data: {
          type: "content_block_delta",
          index,
          delta: { type: "signature_delta", signature: "mock-signature" },
        },
      });
    } else {
      events.push({
        event: "content_block_start",
        data: {
          type: "content_block_start",
          index,
          content_block: { type: "tool_use", id: block.id, name: block.name, input: {} },
        },
      });
      events.push({
        event: "content_block_delta",
        data: {
          type: "content_block_delta",
          index,
          delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
        },
      });
    }
    events.push({ event: "content_block_stop", data: { type: "content_block_stop", index } });
  });
  events.push({
    event: "message_delta",
    data: {
      type: "message_delta",
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: 20 },
    },
  });
  events.push({ event: "message_stop", data: { type: "message_stop" } });
  return events;
}

type ApiMessage = { role: string; content: string | { type: string; text?: string; content?: unknown }[] };

function lastUserText(messages: ApiMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    const text = m.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join(" ");
    if (text) return text;
  }
  return "";
}

export const mockFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/v1/messages")) {
    return new Response(JSON.stringify({ error: "mock: not found" }), { status: 404 });
  }
  const body = JSON.parse(String(init?.body ?? "{}")) as { messages: ApiMessage[] };
  const messages = body.messages ?? [];
  const last = messages[messages.length - 1];
  const lastBlocks = last && Array.isArray(last.content) ? last.content : [];
  const toolResult = lastBlocks.find((b) => b.type === "tool_result");

  if (toolResult) {
    const resultText =
      typeof toolResult.content === "string"
        ? toolResult.content
        : Array.isArray(toolResult.content)
          ? (toolResult.content as { text?: string }[]).map((c) => c.text ?? "").join("")
          : "";
    return sse(messageEvents([{ type: "text", text: `Das Ergebnis ist **${resultText}**.` }], "end_turn"));
  }

  const text = lastUserText(messages);
  const expr = text.match(/[\d.]+\s*[-+*/^]\s*[\d.]+(?:\s*[-+*/^]\s*[\d.]+)*/);
  if (expr) {
    return sse(
      messageEvents(
        [
          { type: "thinking", text: "Ich rechne das mit dem Rechner-Werkzeug nach." },
          { type: "tool_use", id: `toolu_mock_${++counter}`, name: "calculate", input: { expression: expr[0] } },
        ],
        "tool_use",
      ),
    );
  }

  return sse(
    messageEvents(
      [{ type: "text", text: `Hallo! Ich bin Jarvis (Demo-Modus). Du hast geschrieben: „${text}“.` }],
      "end_turn",
    ),
  );
};
