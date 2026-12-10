import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaToolUnion } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { all, create } from "mathjs";
import { z } from "zod";
import { ITEM_KINDS, type ItemRecord, type ItemStore, type MemoryStore } from "../stores";

// ---------------------------------------------------------------------------
// Calculator (sandboxed mathjs instance)
// ---------------------------------------------------------------------------

const math = create(all);
const evaluateExpression = math.evaluate.bind(math);
// Lock down functions that could be abused from an expression.
math.import(
  {
    import: () => {
      throw new Error("Funktion deaktiviert");
    },
    createUnit: () => {
      throw new Error("Funktion deaktiviert");
    },
    evaluate: () => {
      throw new Error("Funktion deaktiviert");
    },
    parse: () => {
      throw new Error("Funktion deaktiviert");
    },
    simplify: () => {
      throw new Error("Funktion deaktiviert");
    },
    derivative: () => {
      throw new Error("Funktion deaktiviert");
    },
  },
  { override: true },
);

export function calculate(expression: string): string {
  const expr = expression.trim();
  if (!expr) throw new Error("Leerer Ausdruck");
  if (expr.length > 500) throw new Error("Ausdruck ist zu lang (max. 500 Zeichen)");
  const result = evaluateExpression(expr);
  if (typeof result === "function") throw new Error("Ergebnis ist keine Zahl");
  return math.format(result, { precision: 14 });
}

// ---------------------------------------------------------------------------
// Current time
// ---------------------------------------------------------------------------

export const DEFAULT_TIMEZONE = "Europe/Berlin";

export function currentTime(timezone: string = DEFAULT_TIMEZONE, now = new Date()) {
  let tz = timezone;
  try {
    new Intl.DateTimeFormat("de-DE", { timeZone: tz });
  } catch {
    throw new Error(`Unbekannte Zeitzone: ${timezone}`);
  }
  const formatted = new Intl.DateTimeFormat("de-DE", {
    timeZone: tz,
    dateStyle: "full",
    timeStyle: "long",
  }).format(now);
  tz = tz || DEFAULT_TIMEZONE;
  return JSON.stringify({ timezone: tz, local: formatted, iso_utc: now.toISOString() });
}

// ---------------------------------------------------------------------------
// Weather (Open-Meteo, no API key required)
// ---------------------------------------------------------------------------

const WEATHER_CODES: Record<number, string> = {
  0: "klar",
  1: "überwiegend klar",
  2: "teilweise bewölkt",
  3: "bedeckt",
  45: "Nebel",
  48: "gefrierender Nebel",
  51: "leichter Nieselregen",
  53: "Nieselregen",
  55: "starker Nieselregen",
  56: "gefrierender Nieselregen",
  57: "starker gefrierender Nieselregen",
  61: "leichter Regen",
  63: "Regen",
  65: "starker Regen",
  66: "gefrierender Regen",
  67: "starker gefrierender Regen",
  71: "leichter Schneefall",
  73: "Schneefall",
  75: "starker Schneefall",
  77: "Schneegriesel",
  80: "leichte Regenschauer",
  81: "Regenschauer",
  82: "heftige Regenschauer",
  85: "leichte Schneeschauer",
  86: "starke Schneeschauer",
  95: "Gewitter",
  96: "Gewitter mit leichtem Hagel",
  99: "Gewitter mit starkem Hagel",
};

async function fetchJson(url: string, timeoutMs = 8000): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Wetterdienst antwortete mit HTTP ${res.status}`);
  return res.json();
}

const geoSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        country: z.string().optional(),
        admin1: z.string().optional(),
        timezone: z.string().optional(),
      }),
    )
    .optional(),
});

const forecastSchema = z.object({
  current: z.object({
    time: z.string(),
    temperature_2m: z.number(),
    apparent_temperature: z.number(),
    relative_humidity_2m: z.number(),
    precipitation: z.number(),
    weather_code: z.number(),
    wind_speed_10m: z.number(),
  }),
  daily: z.object({
    time: z.array(z.string()),
    weather_code: z.array(z.number()),
    temperature_2m_max: z.array(z.number()),
    temperature_2m_min: z.array(z.number()),
    precipitation_probability_max: z.array(z.number().nullable()),
  }),
});

export async function getWeather(location: string, days = 3): Promise<string> {
  const geo = geoSchema.parse(
    await fetchJson(
      `https://geocoding-api.open-meteo.com/v1/search?count=1&language=de&format=json&name=${encodeURIComponent(location)}`,
    ),
  );
  const place = geo.results?.[0];
  if (!place) throw new Error(`Ort nicht gefunden: ${location}`);

  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current:
      "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
    daily:
      "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "auto",
    forecast_days: String(Math.min(Math.max(days, 1), 7)),
  });
  const fc = forecastSchema.parse(
    await fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`),
  );

  return JSON.stringify({
    ort: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
    aktuell: {
      zeit: fc.current.time,
      temperatur_c: fc.current.temperature_2m,
      gefuehlt_c: fc.current.apparent_temperature,
      luftfeuchte_prozent: fc.current.relative_humidity_2m,
      niederschlag_mm: fc.current.precipitation,
      wind_kmh: fc.current.wind_speed_10m,
      wetter: WEATHER_CODES[fc.current.weather_code] ?? `Code ${fc.current.weather_code}`,
    },
    vorhersage: fc.daily.time.map((day, i) => ({
      datum: day,
      wetter: WEATHER_CODES[fc.daily.weather_code[i]] ?? `Code ${fc.daily.weather_code[i]}`,
      max_c: fc.daily.temperature_2m_max[i],
      min_c: fc.daily.temperature_2m_min[i],
      regenwahrscheinlichkeit_prozent: fc.daily.precipitation_probability_max[i],
    })),
  });
}

// ---------------------------------------------------------------------------
// Tool definitions for the Claude tool runner
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Memory, notes, to-dos and reminders (per user)
// ---------------------------------------------------------------------------

export type ToolContext = {
  memory: MemoryStore;
  items: ItemStore;
  /** IANA time zone of the user, used to show dates. */
  timezone: string;
};

/** Parses an ISO 8601 date-time; an explicit offset (or Z) is required. */
export function parseDueAt(value: string): Date {
  const v = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(v)) {
    throw new Error(
      `Ungültiges Datum "${value}". Erwartet ISO 8601 mit Zeitzonen-Offset, z. B. 2026-12-24T18:00:00+01:00.`,
    );
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error(`Ungültiges Datum "${value}".`);
  return d;
}

export function formatLocal(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("de-DE", {
      timeZone: timezone,
      dateStyle: "full",
      timeStyle: "short",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

const KIND_LABEL: Record<string, string> = { note: "Notiz", todo: "Aufgabe", reminder: "Erinnerung" };

function describeItem(i: ItemRecord, timezone: string) {
  return {
    id: i.id,
    art: KIND_LABEL[i.kind] ?? i.kind,
    titel: i.title,
    ...(i.details ? { details: i.details } : {}),
    ...(i.dueAt
      ? { faellig: formatLocal(i.dueAt, timezone), faellig_iso: i.dueAt.toISOString() }
      : {}),
    erledigt: i.done,
  };
}

function userDataTools(ctx: ToolContext) {
  const remember = betaZodTool({
    name: "remember",
    description:
      "Speichert dauerhaft eine Information über den Nutzer (z. B. Name, Wohnort, Vorlieben, Familie, Beruf, wiederkehrende Wünsche), die in künftigen Gesprächen nützlich ist. Nutze es, wenn der Nutzer dich bittet, dir etwas zu merken, oder wenn er etwas Dauerhaftes über sich erzählt. Speichere einen kurzen, eigenständigen Satz in der dritten Person. Speichere keine Passwörter, PINs oder Zugangsdaten.",
    inputSchema: z.object({
      fact: z.string().trim().min(2).max(500).describe("Die Information als kurzer Satz, z. B. 'Wohnt in Hamburg.'"),
    }),
    run: async ({ fact }) => {
      const rec = await ctx.memory.add(fact);
      return JSON.stringify({ gespeichert: true, id: rec.id, fakt: rec.content });
    },
    eager_input_streaming: true,
  });

  const forget = betaZodTool({
    name: "forget",
    description:
      "Löscht eine gespeicherte Information über den Nutzer anhand ihrer id (die ids stehen im Nutzerkontext). Nutze es, wenn der Nutzer sagt, dass etwas nicht mehr stimmt oder vergessen werden soll. Um eine Information zu ändern: erst die alte löschen, dann die neue mit remember speichern.",
    inputSchema: z.object({ id: z.string().min(1).max(64) }),
    run: async ({ id }) => {
      const ok = await ctx.memory.remove(id);
      if (!ok) throw new Error(`Keine gespeicherte Information mit id ${id}`);
      return JSON.stringify({ geloescht: true, id });
    },
    eager_input_streaming: true,
  });

  const createItem = betaZodTool({
    name: "create_item",
    description:
      "Legt eine Notiz, Aufgabe (To-do) oder Erinnerung für den Nutzer an. Erinnerungen brauchen due_at; die App benachrichtigt den Nutzer zu diesem Zeitpunkt. Aufgaben können optional ein Fälligkeitsdatum haben. Für relative Angaben ('morgen um 9', 'in 2 Stunden') rufe vorher get_current_time auf.",
    inputSchema: z.object({
      kind: z.enum(ITEM_KINDS).describe("note = Notiz, todo = Aufgabe, reminder = Erinnerung"),
      title: z.string().trim().min(1).max(200).describe("Kurzer Titel"),
      details: z.string().trim().max(5000).optional().describe("Optionaler längerer Text"),
      due_at: z
        .string()
        .max(40)
        .optional()
        .describe("Zeitpunkt als ISO 8601 mit Offset, z. B. 2026-12-24T18:00:00+01:00"),
    }),
    run: async ({ kind, title, details, due_at }) => {
      const dueAt = due_at ? parseDueAt(due_at) : null;
      if (kind === "reminder" && !dueAt) throw new Error("Eine Erinnerung braucht due_at.");
      const rec = await ctx.items.create({ kind, title, details: details || null, dueAt });
      return JSON.stringify({ angelegt: true, eintrag: describeItem(rec, ctx.timezone) });
    },
    eager_input_streaming: true,
  });

  const listItems = betaZodTool({
    name: "list_items",
    description:
      "Listet die Notizen, Aufgaben und Erinnerungen des Nutzers auf (standardmäßig nur offene). Nutze es für Fragen wie 'Was steht an?', 'Zeig meine Notizen' oder bevor du einen Eintrag änderst.",
    inputSchema: z.object({
      kind: z.enum(ITEM_KINDS).optional().describe("Nur diese Art anzeigen"),
      include_done: z.boolean().optional().describe("Auch erledigte Einträge anzeigen"),
    }),
    run: async ({ kind, include_done }) => {
      const rows = await ctx.items.list({ kind, includeDone: include_done ?? false });
      return JSON.stringify({
        anzahl: rows.length,
        eintraege: rows.slice(0, 100).map((r) => describeItem(r, ctx.timezone)),
      });
    },
    eager_input_streaming: true,
  });

  const updateItem = betaZodTool({
    name: "update_item",
    description:
      "Ändert einen Eintrag (Notiz, Aufgabe, Erinnerung) anhand seiner id: Titel, Details, Zeitpunkt oder erledigt-Status. Die id bekommst du von list_items oder create_item.",
    inputSchema: z.object({
      id: z.string().min(1).max(64),
      title: z.string().trim().min(1).max(200).optional(),
      details: z.string().trim().max(5000).nullable().optional(),
      due_at: z
        .string()
        .max(40)
        .nullable()
        .optional()
        .describe("Neuer Zeitpunkt (ISO 8601 mit Offset) oder null zum Entfernen"),
      done: z.boolean().optional().describe("true = erledigt"),
    }),
    run: async ({ id, title, details, due_at, done }) => {
      const rec = await ctx.items.update(id, {
        title,
        details: details === undefined ? undefined : details || null,
        dueAt: due_at === undefined ? undefined : due_at === null ? null : parseDueAt(due_at),
        done,
      });
      if (!rec) throw new Error(`Kein Eintrag mit id ${id}`);
      return JSON.stringify({ geaendert: true, eintrag: describeItem(rec, ctx.timezone) });
    },
    eager_input_streaming: true,
  });

  const deleteItem = betaZodTool({
    name: "delete_item",
    description: "Löscht einen Eintrag (Notiz, Aufgabe, Erinnerung) endgültig anhand seiner id.",
    inputSchema: z.object({ id: z.string().min(1).max(64) }),
    run: async ({ id }) => {
      const ok = await ctx.items.remove(id);
      if (!ok) throw new Error(`Kein Eintrag mit id ${id}`);
      return JSON.stringify({ geloescht: true, id });
    },
    eager_input_streaming: true,
  });

  return [remember, forget, createItem, listItems, updateItem, deleteItem];
}

// ---------------------------------------------------------------------------
// Tool definitions for the Claude tool runner
// ---------------------------------------------------------------------------

export const TOOL_LABELS: Record<string, string> = {
  get_weather: "Wetter abrufen",
  calculate: "Rechnen",
  get_current_time: "Uhrzeit",
  web_search: "Websuche",
  web_fetch: "Webseite lesen",
  remember: "Merken",
  forget: "Vergessen",
  create_item: "Eintrag anlegen",
  list_items: "Einträge ansehen",
  update_item: "Eintrag ändern",
  delete_item: "Eintrag löschen",
};

/**
 * The tool set. It must stay the same for every request of a conversation
 * (tools are part of the cached, thinking-bound prefix), so the per-user tools
 * are always included when a context is given.
 */
export function createTools(ctx?: ToolContext) {
  const weatherTool = betaZodTool({
    name: "get_weather",
    description:
      "Liefert das aktuelle Wetter und eine Vorhersage (bis 7 Tage) für einen Ort. Nutze es für jede Frage nach Wetter, Temperatur, Regen oder Wind.",
    inputSchema: z.object({
      location: z.string().min(1).max(120).describe("Ortsname, z. B. 'Berlin' oder 'München'"),
      days: z.number().int().min(1).max(7).optional().describe("Anzahl Vorhersagetage (Standard 3)"),
    }),
    run: async ({ location, days }) => getWeather(location, days ?? 3),
    eager_input_streaming: true,
  });

  const calculatorTool = betaZodTool({
    name: "calculate",
    description:
      "Wertet einen mathematischen Ausdruck exakt aus (mathjs-Syntax), z. B. '23.5 * 19 / 100', 'sqrt(2)^3', '5 km to mi', 'det([1,2;3,4])'. Nutze es für jede nicht-triviale Rechnung statt im Kopf zu rechnen.",
    inputSchema: z.object({
      expression: z.string().min(1).max(500).describe("Der auszuwertende Ausdruck"),
    }),
    run: async ({ expression }) => calculate(expression),
    eager_input_streaming: true,
  });

  const timeTool = betaZodTool({
    name: "get_current_time",
    description:
      "Gibt aktuelles Datum und Uhrzeit zurück. Nutze es, wenn nach Datum, Uhrzeit, Wochentag oder relativen Zeitangaben gefragt wird.",
    inputSchema: z.object({
      timezone: z
        .string()
        .max(64)
        .optional()
        .describe(`IANA-Zeitzone, z. B. 'Europe/Berlin' (Standard) oder 'America/New_York'`),
    }),
    run: async ({ timezone }) => currentTime(timezone || DEFAULT_TIMEZONE),
    eager_input_streaming: true,
  });

  const serverTools: BetaToolUnion[] = [
    { type: "web_search_20260318", name: "web_search", max_uses: 5 },
    { type: "web_fetch_20260318", name: "web_fetch", max_uses: 5 },
  ];

  return [
    weatherTool,
    calculatorTool,
    timeTool,
    ...(ctx ? userDataTools(ctx) : []),
    ...serverTools,
  ];
}
