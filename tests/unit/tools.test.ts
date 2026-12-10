import { afterEach, describe, expect, it, vi } from "vitest";
import { calculate, currentTime, getWeather } from "@/lib/ai/tools";

describe("calculate", () => {
  it("evaluates arithmetic exactly", () => {
    expect(calculate("249.90 * (1 - 0.18)")).toBe("204.918");
    expect(calculate("2^10")).toBe("1024");
    expect(calculate("sqrt(16) + 1")).toBe("5");
  });

  it("supports units", () => {
    expect(calculate("5 km to m")).toBe("5000 m");
  });

  it("blocks dangerous functions", () => {
    expect(() => calculate('import({}, {})')).toThrow();
    expect(() => calculate('evaluate("1+1")')).toThrow();
    expect(() => calculate('parse("1+1")')).toThrow();
    expect(() => calculate('createUnit("foo")')).toThrow();
  });

  it("rejects empty and oversized input", () => {
    expect(() => calculate("  ")).toThrow("Leerer Ausdruck");
    expect(() => calculate("1+".repeat(300) + "1")).toThrow("zu lang");
  });
});

describe("currentTime", () => {
  it("formats a time in the given timezone", () => {
    const out = JSON.parse(currentTime("Europe/Berlin", new Date("2026-12-10T12:00:00Z")));
    expect(out.timezone).toBe("Europe/Berlin");
    expect(out.local).toContain("13:00");
    expect(out.local).toContain("Dezember 2026");
    expect(out.iso_utc).toBe("2026-12-10T12:00:00.000Z");
  });

  it("rejects unknown timezones", () => {
    expect(() => currentTime("Mars/Olympus")).toThrow("Unbekannte Zeitzone");
  });
});

describe("getWeather", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("geocodes the place and summarizes the forecast", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("geocoding-api")) {
        return Response.json({
          results: [{ name: "Berlin", latitude: 52.52, longitude: 13.4, country: "Deutschland", admin1: "Berlin" }],
        });
      }
      return Response.json({
        current: {
          time: "2026-12-10T12:00",
          temperature_2m: 3.2,
          apparent_temperature: 0.5,
          relative_humidity_2m: 80,
          precipitation: 0,
          weather_code: 3,
          wind_speed_10m: 12,
        },
        daily: {
          time: ["2026-12-10", "2026-12-11"],
          weather_code: [3, 61],
          temperature_2m_max: [4, 6],
          temperature_2m_min: [-1, 2],
          precipitation_probability_max: [10, 70],
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = JSON.parse(await getWeather("Berlin", 2));
    expect(out.ort).toBe("Berlin, Berlin, Deutschland");
    expect(out.aktuell.wetter).toBe("bedeckt");
    expect(out.vorhersage[1].wetter).toBe("leichter Regen");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("forecast_days=2");
  });

  it("reports unknown places", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    await expect(getWeather("Xyzzyplatz")).rejects.toThrow("Ort nicht gefunden");
  });

  it("reports HTTP errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 503 })));
    await expect(getWeather("Berlin")).rejects.toThrow("HTTP 503");
  });
});
