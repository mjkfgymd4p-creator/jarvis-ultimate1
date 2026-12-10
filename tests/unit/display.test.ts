import { describe, expect, it } from "vitest";
import { appendText, toDisplayMessages } from "@/lib/display";
import { readNdjson } from "@/lib/ndjson";

describe("toDisplayMessages", () => {
  it("merges a tool loop into one assistant message", () => {
    const out = toDisplayMessages([
      { role: "user", content: [{ type: "text", text: "Was ist 2+2?" }] },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Rechnen." },
          { type: "tool_use", id: "t1", name: "calculate" },
        ],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "4" }] },
      { role: "assistant", content: [{ type: "text", text: "Das ist **4**." }] },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ role: "user", parts: [{ type: "text", text: "Was ist 2+2?" }] });
    expect(out[1].role).toBe("assistant");
    expect(out[1].parts).toEqual([
      { type: "thinking", text: "Rechnen." },
      { type: "tool", id: "t1", name: "calculate", status: "done" },
      { type: "text", text: "Das ist **4**." },
    ]);
  });

  it("marks failed tools and collects web sources", () => {
    const out = toDisplayMessages([
      { role: "user", content: "Hi" },
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: "t1", name: "get_weather" },
          { type: "server_tool_use", id: "s1", name: "web_search" },
          {
            type: "web_search_tool_result",
            tool_use_id: "s1",
            content: [{ type: "web_search_result", url: "https://example.com/a", title: "A" }],
          },
        ],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "x" }] },
    ]);
    const parts = out[1].parts;
    expect(parts[0]).toMatchObject({ type: "tool", status: "error" });
    expect(parts[1]).toMatchObject({ type: "tool", name: "web_search", status: "done" });
    expect(parts[2]).toEqual({ type: "sources", items: [{ url: "https://example.com/a", title: "A" }] });
  });

  it("treats a tool without result as interrupted", () => {
    const out = toDisplayMessages([
      { role: "user", content: "Hi" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "calculate" }] },
    ]);
    expect(out[1].parts[0]).toMatchObject({ status: "error" });
  });
});

describe("appendText", () => {
  it("merges consecutive parts of the same type", () => {
    let parts = appendText([], "text", "Hal");
    parts = appendText(parts, "text", "lo");
    parts = appendText(parts, "thinking", "hm");
    expect(parts).toEqual([
      { type: "text", text: "Hallo" },
      { type: "thinking", text: "hm" },
    ]);
  });
});

describe("readNdjson", () => {
  it("parses lines split across chunks", async () => {
    const enc = new TextEncoder();
    const chunks = ['{"a":1}\n{"b":', '2}\n', '{"c":3}'];
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    });
    const out: unknown[] = [];
    for await (const v of readNdjson(stream)) out.push(v);
    expect(out).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }]);
  });
});
