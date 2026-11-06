import { describe, expect, it } from "vitest";
import { assertCountryTargeting, supportsCountryTargeting } from "./country-targeting";

describe("country targeting capability", () => {
	it("allows the providers that send a country", () => {
		expect(supportsCountryTargeting({ model: "chatgpt", provider: "brightdata", webSearch: true })).toBe(true);
		expect(supportsCountryTargeting({ model: "gemini", provider: "brightdata", webSearch: true })).toBe(true);
		expect(supportsCountryTargeting({ model: "google-ai-mode", provider: "brightdata", webSearch: true })).toBe(true);
		expect(supportsCountryTargeting({ model: "claude", provider: "anthropic-api", webSearch: true })).toBe(true);
	});

	it("allows Claude only when web search is on", () => {
		expect(supportsCountryTargeting({ model: "claude", provider: "anthropic-api", webSearch: false })).toBe(false);
	});

	it("refuses providers that cannot localize a country", () => {
		expect(supportsCountryTargeting({ model: "perplexity", provider: "brightdata", webSearch: true })).toBe(false);
		expect(supportsCountryTargeting({ model: "copilot", provider: "brightdata", webSearch: true })).toBe(false);
		expect(supportsCountryTargeting({ model: "chatgpt", provider: "dataforseo", webSearch: true })).toBe(false);
		expect(supportsCountryTargeting({ model: "gemini", provider: "dataforseo", webSearch: true })).toBe(false);
		expect(supportsCountryTargeting({ model: "google-ai-mode", provider: "dataforseo", webSearch: true })).toBe(false);
		expect(supportsCountryTargeting({ model: "chatgpt", provider: "openai-api", webSearch: true })).toBe(false);
		expect(supportsCountryTargeting({ model: "google-ai-overview", provider: "brightdata", webSearch: true })).toBe(
			false,
		);
	});

	it("lets an unscoped run through and rejects a country the target cannot collect", () => {
		const perplexity = { model: "perplexity", provider: "brightdata", webSearch: true };
		expect(() => assertCountryTargeting(perplexity, null)).not.toThrow();
		expect(() => assertCountryTargeting(perplexity, "GB")).toThrow(
			/perplexity:brightdata cannot collect a country-targeted run/,
		);

		const chatgpt = { model: "chatgpt", provider: "brightdata", webSearch: true };
		expect(() => assertCountryTargeting(chatgpt, "GB")).not.toThrow();
	});
});
