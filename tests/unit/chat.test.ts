import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { describeError, runChatTurn, type ChatEvent, type PersistMessage } from "@/lib/ai/chat";
import { mockFetch } from "@/lib/ai/mock-fetch";

function clientWith(fetchImpl: typeof fetch) {
  return new Anthropic({ apiKey: "test-key", fetch: fetchImpl, maxRetries: 0 });
}

async function run(client: Anthropic, text: string) {
  const events: ChatEvent[] = [];
  const persisted: PersistMessage[] = [];
  const requests: Record<string, unknown>[] = [];
  await runChatTurn({
    client,
    history: [{ role: "user", content: [{ type: "text", text }] }],
    onEvent: (e) => events.push(e),
    onPersist: async (m) => {
      persisted.push(m);
    },
  });
  return { events, persisted, requests };
}

describe("runChatTurn", () => {
  it("streams a plain answer and persists it", async () => {
    const { events, persisted } = await run(clientWith(mockFetch), "Hallo Jarvis");
    const text = events
      .filter((e) => e.type === "text")
      .map((e) => (e as { text: string }).text)
      .join("");
    expect(text).toContain("Hallo! Ich bin Jarvis");
    expect(persisted).toHaveLength(1);
    expect(persisted[0].role).toBe("assistant");
  });

  it("runs a client tool and persists the call with its result", async () => {
    const { events, persisted } = await run(clientWith(mockFetch), "Was ist 12*7?");
    const types = events.map((e) => e.type);
    expect(types).toContain("thinking");
    expect(types).toContain("tool_start");
    const end = events.find((e) => e.type === "tool_end") as Extract<ChatEvent, { type: "tool_end" }>;
    expect(end).toMatchObject({ name: "calculate", isError: false });
    const text = events
      .filter((e) => e.type === "text")
      .map((e) => (e as { text: string }).text)
      .join("");
    expect(text).toContain("**84**");

    // assistant(tool_use) -> user(tool_result) -> assistant(text)
    expect(persisted.map((m) => m.role)).toEqual(["assistant", "user", "assistant"]);
    const toolUse = (persisted[0].content as { type: string }[]).find((b) => b.type === "tool_use");
    expect(toolUse).toMatchObject({ name: "calculate", input: { expression: "12*7" } });
    // Thinking blocks are stored unchanged, signature included.
    expect((persisted[0].content as { type: string; signature?: string }[])[0]).toMatchObject({
      type: "thinking",
      signature: "mock-signature",
    });
    const result = (persisted[1].content as { type: string; content: unknown }[])[0];
    expect(result.type).toBe("tool_result");
    expect(JSON.stringify(result.content)).toContain("84");
  });

  it("sends the expected request settings", async () => {
    let body: Record<string, unknown> = {};
    let headers: Headers = new Headers();
    const spy: typeof fetch = async (input, init) => {
      body = JSON.parse(String(init?.body));
      headers = new Headers(init?.headers);
      return mockFetch(input, init);
    };
    await run(clientWith(spy), "Hallo");
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.stream).toBe(true);
    expect(body.thinking).toEqual({
      type: "adaptive",
      display: "summarized",
      block_binding: { prefix_mismatch_behavior: "drop_block" },
    });
    expect(body.output_config).toEqual({ effort: "medium" });
    expect(body.fallbacks).toBe("default");
    expect(headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    const toolNames = (body.tools as { name: string }[]).map((t) => t.name);
    expect(toolNames).toEqual(["get_weather", "calculate", "get_current_time", "web_search", "web_fetch"]);
  });

  it("reports a refusal without persisting it", async () => {
    const refusing: typeof fetch = async (input, init) => {
      const res = await mockFetch(input, init);
      const text = (await res.text()).replace('"stop_reason":"end_turn"', '"stop_reason":"refusal"');
      return new Response(text, { headers: res.headers });
    };
    const { events, persisted } = await run(clientWith(refusing), "Hallo");
    expect(events.at(-1)).toMatchObject({ type: "error" });
    expect(persisted).toHaveLength(0);
  });

  it("throws typed API errors with a German description", async () => {
    const unauthorized: typeof fetch = async () =>
      Response.json(
        { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
        { status: 401 },
      );
    const err = await run(clientWith(unauthorized), "Hallo").catch((e) => e);
    expect(err).toBeInstanceOf(Anthropic.AuthenticationError);
    expect(describeError(err)).toContain("API-Schlüssel ist ungültig");
  });
});
