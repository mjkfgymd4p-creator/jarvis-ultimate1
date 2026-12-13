// Shared between server and client: turns stored API messages into what the
// chat UI renders.

export type Source = { url: string; title: string };

export type FileInfo = { id: string; name: string; mimeType: string; preview: string | null };

export type Part =
  | { type: "text"; text: string }
  | { type: "files"; items: FileInfo[] }
  | { type: "thinking"; text: string }
  | { type: "tool"; id: string; name: string; status: "running" | "done" | "error" }
  | { type: "sources"; items: Source[] };

export type DisplayMessage = {
  id: string;
  role: "user" | "assistant";
  parts: Part[];
};

type AnyBlock = {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
  title?: string;
  source?: { type?: string; file_id?: string; media_type?: string };
};
type StoredMessage = { role: "user" | "assistant" | "system"; content: string | AnyBlock[] };

export function extractSources(content: unknown): Source[] {
  if (!Array.isArray(content)) return [];
  const out: Source[] = [];
  for (const item of content as { type?: string; url?: string; title?: string }[]) {
    if (item?.type === "web_search_result" && item.url) {
      out.push({ url: item.url, title: item.title || item.url });
    }
  }
  return out;
}

function isErrorContent(content: unknown): boolean {
  return (
    !!content &&
    !Array.isArray(content) &&
    typeof content === "object" &&
    String((content as { type?: string }).type ?? "").endsWith("_error")
  );
}

/** Adds a text delta, merging with a trailing text part. */
export function appendText(parts: Part[], type: "text" | "thinking", text: string): Part[] {
  const last = parts[parts.length - 1];
  if (last && last.type === type) {
    return [...parts.slice(0, -1), { ...last, text: last.text + text }];
  }
  return [...parts, { type, text }];
}

/** File ids referenced by image and document blocks in user messages. */
export function referencedFileIds(messages: StoredMessage[]): string[] {
  const ids = new Set<string>();
  for (const m of messages) {
    if (m.role !== "user" || typeof m.content === "string") continue;
    for (const b of m.content) {
      if ((b.type === "image" || b.type === "document") && b.source?.type === "file" && b.source.file_id) {
        ids.add(b.source.file_id);
      }
    }
  }
  return [...ids];
}

export function toDisplayMessages(
  messages: StoredMessage[],
  files: Map<string, FileInfo> = new Map(),
): DisplayMessage[] {
  const out: DisplayMessage[] = [];
  const toolIndex = new Map<string, { msg: DisplayMessage; idx: number }>();

  const currentAssistant = (): DisplayMessage => {
    const last = out[out.length - 1];
    if (last && last.role === "assistant") return last;
    const msg: DisplayMessage = { id: `a${out.length}`, role: "assistant", parts: [] };
    out.push(msg);
    return msg;
  };

  for (const m of messages) {
    if (m.role === "system") continue; // context messages are not shown
    const blocks: AnyBlock[] =
      typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;

    if (m.role === "user") {
      const attached: FileInfo[] = [];
      for (const b of blocks) {
        if ((b.type === "image" || b.type === "document") && b.source?.file_id) {
          const id = b.source.file_id;
          attached.push(
            files.get(id) ?? {
              id,
              name: b.title || (b.type === "image" ? "Bild" : "Dokument"),
              mimeType: b.type === "image" ? "image/*" : "application/octet-stream",
              preview: null,
            },
          );
        }
      }
      const text = blocks
        .filter((b) => b.type === "text")
        .map((b) => b.text ?? "")
        .join("\n");
      for (const b of blocks) {
        if (b.type === "tool_result" && b.tool_use_id) {
          const ref = toolIndex.get(b.tool_use_id);
          if (ref) {
            const part = ref.msg.parts[ref.idx];
            if (part.type === "tool") part.status = b.is_error ? "error" : "done";
          }
        }
      }
      const parts: Part[] = [];
      if (attached.length) parts.push({ type: "files", items: attached });
      if (text) parts.push({ type: "text", text });
      if (parts.length) out.push({ id: `u${out.length}`, role: "user", parts });
      continue;
    }

    const msg = currentAssistant();
    for (const b of blocks) {
      if (b.type === "text" && b.text) {
        msg.parts = appendText(msg.parts, "text", b.text);
      } else if (b.type === "thinking" && b.thinking) {
        msg.parts = appendText(msg.parts, "thinking", b.thinking);
      } else if ((b.type === "tool_use" || b.type === "server_tool_use") && b.id && b.name) {
        msg.parts.push({ type: "tool", id: b.id, name: b.name, status: "running" });
        toolIndex.set(b.id, { msg, idx: msg.parts.length - 1 });
      } else if (
        (b.type === "web_search_tool_result" || b.type === "web_fetch_tool_result") &&
        b.tool_use_id
      ) {
        const ref = toolIndex.get(b.tool_use_id);
        if (ref) {
          const part = ref.msg.parts[ref.idx];
          if (part.type === "tool") part.status = isErrorContent(b.content) ? "error" : "done";
        }
        const sources = extractSources(b.content);
        if (sources.length) msg.parts.push({ type: "sources", items: sources });
      }
    }
  }

  // Tools whose result never arrived (interrupted turn) are not "running".
  for (const msg of out) {
    for (const p of msg.parts) if (p.type === "tool" && p.status === "running") p.status = "error";
  }
  return out;
}
