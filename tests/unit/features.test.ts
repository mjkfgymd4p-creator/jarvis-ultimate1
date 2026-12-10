import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { runChatTurn, type ChatEvent, type PersistMessage } from "@/lib/ai/chat";
import { buildContextMessage, lastContext, normalizeHistory } from "@/lib/ai/context";
import { mockFetch } from "@/lib/ai/mock-fetch";
import { createTools, parseDueAt, type ToolContext } from "@/lib/ai/tools";
import { referencedFileIds, toDisplayMessages } from "@/lib/display";
import { createInMemoryStores } from "@/lib/stores";
import { uploadKind } from "@/lib/uploads";
import { takeSentences } from "@/components/voice-mode";

function ctx(): ToolContext & ReturnType<typeof createInMemoryStores> {
  const stores = createInMemoryStores();
  return { ...stores, timezone: "Europe/Berlin" };
}

type RunnableTool = { name: string; run: (input: unknown) => Promise<string> };
function tool(c: ToolContext, name: string): RunnableTool {
  const t = createTools(c).find((x) => "name" in x && x.name === name);
  if (!t) throw new Error(`tool ${name} missing`);
  return t as unknown as RunnableTool;
}

describe("memory and item tools", () => {
  it("only adds per-user tools when a context is given", () => {
    const names = (tools: ReturnType<typeof createTools>) =>
      tools.map((t) => ("name" in t ? t.name : t.type));
    expect(names(createTools())).not.toContain("remember");
    expect(names(createTools(ctx()))).toEqual([
      "get_weather",
      "calculate",
      "get_current_time",
      "remember",
      "forget",
      "create_item",
      "list_items",
      "update_item",
      "delete_item",
      "web_search",
      "web_fetch",
    ]);
  });

  it("remembers and forgets facts", async () => {
    const c = ctx();
    const out = JSON.parse(await tool(c, "remember").run({ fact: "Wohnt in Hamburg." }));
    expect(out.gespeichert).toBe(true);
    expect((await c.memory.list()).map((m) => m.content)).toEqual(["Wohnt in Hamburg."]);
    await tool(c, "forget").run({ id: out.id });
    expect(await c.memory.list()).toHaveLength(0);
    await expect(tool(c, "forget").run({ id: "nope" })).rejects.toThrow("Keine gespeicherte");
  });

  it("creates, lists, completes and deletes items", async () => {
    const c = ctx();
    const created = JSON.parse(
      await tool(c, "create_item").run({
        kind: "reminder",
        title: "Zahnarzt",
        due_at: "2026-12-11T09:00:00+01:00",
      }),
    );
    expect(created.eintrag.faellig).toContain("11. Dezember 2026");
    expect(created.eintrag.faellig).toContain("09:00");
    const id = created.eintrag.id;

    await expect(
      tool(c, "create_item").run({ kind: "reminder", title: "ohne Zeit" }),
    ).rejects.toThrow("braucht due_at");

    let list = JSON.parse(await tool(c, "list_items").run({}));
    expect(list.anzahl).toBe(1);

    await tool(c, "update_item").run({ id, done: true });
    list = JSON.parse(await tool(c, "list_items").run({}));
    expect(list.anzahl).toBe(0);
    list = JSON.parse(await tool(c, "list_items").run({ include_done: true }));
    expect(list.eintraege[0].erledigt).toBe(true);

    await tool(c, "delete_item").run({ id });
    expect(await c.items.list({ includeDone: true })).toHaveLength(0);
  });

  it("requires an offset in due dates", () => {
    expect(parseDueAt("2026-12-11T09:00:00Z").toISOString()).toBe("2026-12-11T09:00:00.000Z");
    expect(parseDueAt("2026-12-11T09:00+01:00").toISOString()).toBe("2026-12-11T08:00:00.000Z");
    expect(() => parseDueAt("2026-12-11T09:00:00")).toThrow("Offset");
    expect(() => parseDueAt("morgen")).toThrow();
  });
});

describe("context messages", () => {
  it("lists memories, time zone and voice mode", () => {
    const text = buildContextMessage({
      memories: [{ id: "m1", content: "Heißt Tony." }],
      timezone: "Europe/Berlin",
      voice: true,
    });
    expect(text).toContain("- m1: Heißt Tony.");
    expect(text).toContain("Europe/Berlin");
    expect(text).toContain("Sprachmodus: AN");
  });

  it("drops context messages not followed by an answer", () => {
    const history = normalizeHistory([
      { role: "user", content: "a" },
      { role: "system", content: "ctx1" },
      { role: "assistant", content: "b" },
      { role: "user", content: "c" },
      { role: "system", content: "ctx2" }, // turn failed here
      { role: "user", content: "d" },
      { role: "system", content: "ctx3" }, // trailing
    ]);
    expect(history.map((m) => m.role)).toEqual(["user", "system", "assistant", "user", "user"]);
    expect(lastContext(history)).toBe("ctx1");
  });

  it("sends the context as a system message and the memory tools to the API", async () => {
    let body: { messages: { role: string }[]; tools: { name: string }[] } | null = null;
    const spy: typeof fetch = async (input, init) => {
      body ??= JSON.parse(String(init?.body));
      return mockFetch(input, init);
    };
    const c = ctx();
    const persisted: PersistMessage[] = [];
    const events: ChatEvent[] = [];
    await runChatTurn({
      client: new Anthropic({ apiKey: "k", fetch: spy, maxRetries: 0 }),
      history: [
        { role: "user", content: [{ type: "text", text: "Merk dir: Ich heiße Tony." }] },
        { role: "system", content: "Nutzerkontext" },
      ],
      toolContext: c,
      onEvent: (e) => events.push(e),
      onPersist: async (m) => void persisted.push(m),
    });
    expect(body!.messages.map((m) => m.role)).toEqual(["user", "system"]);
    expect(body!.tools.map((t) => t.name)).toContain("remember");
    expect((await c.memory.list())[0].content).toBe("Ich heiße Tony.");
    const text = events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("");
    expect(text).toContain("gemerkt");
  });
});

describe("attachments", () => {
  it("classifies upload types", () => {
    expect(uploadKind("image/png", "a.png")).toEqual({ block: "image", mimeType: "image/png" });
    expect(uploadKind("application/pdf", "a.pdf")?.block).toBe("document");
    expect(uploadKind("", "notes.md")).toEqual({ block: "document", mimeType: "text/plain" });
    expect(uploadKind("text/csv", "x.csv")?.mimeType).toBe("text/plain");
    expect(uploadKind("application/zip", "a.zip")).toBeNull();
    expect(uploadKind("image/svg+xml", "a.svg")).toBeNull();
  });

  it("shows files in user messages and hides system messages", () => {
    const stored = [
      {
        role: "user" as const,
        content: [
          { type: "image", source: { type: "file", file_id: "file_1" } },
          { type: "document", source: { type: "file", file_id: "file_2" }, title: "Brief.pdf" },
          { type: "text", text: "Was steht da?" },
        ],
      },
      { role: "system" as const, content: "Nutzerkontext" },
      { role: "assistant" as const, content: [{ type: "text", text: "Ein Brief." }] },
    ];
    expect(referencedFileIds(stored)).toEqual(["file_1", "file_2"]);
    const out = toDisplayMessages(
      stored,
      new Map([["file_1", { id: "file_1", name: "Foto.jpg", mimeType: "image/jpeg", preview: "data:x" }]]),
    );
    expect(out).toHaveLength(2);
    expect(out[0].parts[0]).toMatchObject({
      type: "files",
      items: [{ name: "Foto.jpg", preview: "data:x" }, { name: "Brief.pdf" }],
    });
    expect(out[0].parts[1]).toEqual({ type: "text", text: "Was steht da?" });
  });
});

describe("voice mode sentence splitting", () => {
  it("emits complete sentences and keeps the rest", () => {
    expect(takeSentences("Heute wird es sonnig. Morgen reg", false)).toEqual({
      sentences: ["Heute wird es sonnig."],
      rest: "Morgen reg",
    });
    expect(takeSentences("Ja. Das ist eine gute Idee! Und", false).sentences).toEqual([
      "Ja. Das ist eine gute Idee!",
    ]);
    expect(takeSentences("Es sind 3.5 Grad", true).sentences).toEqual(["Es sind 3.5 Grad"]);
  });
});
