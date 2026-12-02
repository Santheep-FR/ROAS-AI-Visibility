import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHATGPT_EXECUTION_SOURCE } from "./chatgpt";
import { GEMINI_EXECUTION_SOURCE } from "./gemini";
import { GOOGLE_AI_MODE_EXECUTION_SOURCE } from "./google-ai-mode";
import { getProviderAdapter, getProviderStatus } from "./registry";

describe("provider registry", () => {
	beforeEach(() => {
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "brightdata-test-token");
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("resolves only implemented adapters and leaves perplexity disabled", () => {
		expect(getProviderAdapter("chatgpt")?.platformId).toBe("chatgpt");
		expect(getProviderAdapter("google-ai-mode")?.platformId).toBe("google-ai-mode");
		expect(getProviderAdapter("gemini")?.platformId).toBe("gemini");
		expect(getProviderAdapter("perplexity")).toBeNull();
		expect(getProviderAdapter("unknown")).toBeNull();
	});

	it("reports all three platforms operational with the shared Bright Data token", () => {
		const status = getProviderStatus();

		expect(status.chatgpt).toEqual({
			label: "ChatGPT",
			operational: true,
			executionSource: CHATGPT_EXECUTION_SOURCE,
			missingCredentials: [],
		});
		expect(status["google-ai-mode"]).toEqual({
			label: "Google AI Mode",
			operational: true,
			executionSource: GOOGLE_AI_MODE_EXECUTION_SOURCE,
			missingCredentials: [],
		});
		expect(status.gemini).toEqual({
			label: "Gemini",
			operational: true,
			executionSource: GEMINI_EXECUTION_SOURCE,
			missingCredentials: [],
		});
		expect(status.perplexity).toEqual({
			label: "Perplexity",
			operational: false,
			executionSource: "disabled",
			missingCredentials: [],
		});
	});

	it("lists the shared token as missing for every Bright Data provider", () => {
		vi.stubEnv("BRIGHTDATA_API_TOKEN", undefined);

		const status = getProviderStatus();

		expect(status.chatgpt.operational).toBe(false);
		expect(status.chatgpt.missingCredentials).toEqual(["BRIGHTDATA_API_TOKEN"]);
		expect(status["google-ai-mode"].operational).toBe(false);
		expect(status["google-ai-mode"].missingCredentials).toEqual(["BRIGHTDATA_API_TOKEN"]);
		expect(status.gemini.operational).toBe(false);
		expect(status.gemini.missingCredentials).toEqual(["BRIGHTDATA_API_TOKEN"]);
	});
});
