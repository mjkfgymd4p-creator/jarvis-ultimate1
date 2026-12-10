import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaToolUnion } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { all, create } from "mathjs";
import { z } from "zod";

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

export const TOOL_LABELS: Record<string, string> = {
  get_weather: "Wetter abrufen",
  calculate: "Rechnen",
  get_current_time: "Uhrzeit",
  web_search: "Websuche",
  web_fetch: "Webseite lesen",
};

export function createTools() {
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

  return [weatherTool, calculatorTool, timeTool, ...serverTools];
}
