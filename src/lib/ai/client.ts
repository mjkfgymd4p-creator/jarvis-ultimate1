import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { mockFetch } from "./mock-fetch";

export const isMockMode = () => process.env.JARVIS_MOCK === "1";

/** Returns a configured client, or null when no API key is available. */
export function getAnthropicClient(): Anthropic | null {
  if (isMockMode()) {
    return new Anthropic({ apiKey: "mock-key", fetch: mockFetch, maxRetries: 0 });
  }
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) return null;
  return new Anthropic({ maxRetries: 2, timeout: 10 * 60 * 1000 });
}
