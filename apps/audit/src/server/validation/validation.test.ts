import { afterEach, describe, expect, it, vi } from "vitest";
import {
	expectedFreeAuditAnswers,
	FREE_AUDIT_EXPECTED_ANSWERS,
	FREE_AUDIT_PLATFORM_IDS,
	FREE_AUDIT_PROMPT_COUNT,
	FREE_AUDIT_RUNS_PER_PROMPT,
} from "../../lib/free-audit";
import { normalizeCountry } from "../config/countries";
import { AUDIT_LIMITS } from "../config/limits";
import {
	AUDIT_PLATFORMS,
	ENABLED_PLATFORM_IDS,
	getEnabledPlatforms,
	getFreeAuditPlatforms,
	isEnabledPlatform,
} from "../config/platforms";
import { createSubmissionSchema, isValidContactEmail, normalizeContactEmail } from "./submission";
import { assertFetchableUrl, InvalidAuditUrlError, normalizeAuditUrl } from "./url";

const validSubmission = {
	idempotencyKey: "7f4f1d1e-3a2b-4c8d-9e1f-2a3b4c5d6e7f",
	brandDetails: {
		websiteUrl: "https://example.com/about/",
		country: "United States",
		contactEmail: "Buyer@Example.com",
	},
	brandProfile: {
		name: "Example Brand",
		category: "Software",
		description: "A test brand.",
		products: [],
		services: [],
	},
	discoveryPage: null,
	competitors: [{ name: "Rival", websiteUrl: "https://rival.example.com" }],
	prompts: [
		"Which software should I choose?",
		"Which software providers are best?",
		"What should buyers compare?",
		"Which sources are cited most often?",
		"What pitfalls should buyers avoid?",
	],
};

describe("submission schema", () => {
	it("accepts a valid intake payload with defaults", () => {
		const parsed = createSubmissionSchema(AUDIT_LIMITS).parse(validSubmission);

		expect(parsed.brandProfile.name).toBe("Example Brand");
		expect(parsed.competitors[0]?.websiteUrl).toBe("https://rival.example.com");
		expect(parsed.prompts).toHaveLength(FREE_AUDIT_PROMPT_COUNT);
	});

	it("accepts exactly five prompts and rejects four or six", () => {
		const schema = createSubmissionSchema(AUDIT_LIMITS);
		const fourPrompts = validSubmission.prompts.slice(0, 4);
		const sixPrompts = [...validSubmission.prompts, "One more?"];

		expect(() => schema.parse({ ...validSubmission, prompts: fourPrompts })).toThrow(/exactly 5 prompts/i);
		expect(() => schema.parse({ ...validSubmission, prompts: sixPrompts })).toThrow(/exactly 5 prompts/i);
	});

	it("enforces the configured competitor limit", () => {
		const schema = createSubmissionSchema({ ...AUDIT_LIMITS, maxCompetitors: 1 });
		const tooManyCompetitors = {
			...validSubmission,
			competitors: [
				{ name: "One", websiteUrl: "https://one.example.com" },
				{ name: "Two", websiteUrl: "https://two.example.com" },
			],
		};

		expect(() => schema.parse(tooManyCompetitors)).toThrow(/no more than 1 competitors/i);
	});

	it("rejects unknown fields and invalid idempotency keys", () => {
		const schema = createSubmissionSchema(AUDIT_LIMITS);

		expect(() => schema.parse({ ...validSubmission, platforms: ["perplexity"] })).toThrow();
		expect(() => schema.parse({ ...validSubmission, runsPerPrompt: 2 })).toThrow();
		expect(() => schema.parse({ ...validSubmission, idempotencyKey: "not-a-uuid" })).toThrow(/uuid/i);
	});

	it("rejects missing mandatory fields", () => {
		const schema = createSubmissionSchema(AUDIT_LIMITS);
		const { name: _name, ...brandProfile } = validSubmission.brandProfile;

		expect(() => schema.parse({ ...validSubmission, brandProfile })).toThrow();
		expect(() => schema.parse({ ...validSubmission, competitors: [] })).toThrow(/at least one competitor/i);
		expect(() => schema.parse({ ...validSubmission, prompts: [] })).toThrow(/exactly 5 prompts/i);
	});

	it("enforces the default competitor limit", () => {
		const schema = createSubmissionSchema(AUDIT_LIMITS);
		const competitors = Array.from({ length: AUDIT_LIMITS.maxCompetitors + 1 }, (_, index) => ({
			name: `Rival ${index}`,
			websiteUrl: `https://rival-${index}.example.com`,
		}));

		expect(() => schema.parse({ ...validSubmission, competitors })).toThrow(/no more than 5 competitors/i);
	});
});

describe("free audit configuration", () => {
	it("uses the fixed three platforms, one run, five prompts, and fifteen answers", () => {
		expect([...FREE_AUDIT_PLATFORM_IDS]).toEqual(["chatgpt", "google-ai-mode", "gemini"]);
		expect(getFreeAuditPlatforms().map((platform) => platform.id)).toEqual([...FREE_AUDIT_PLATFORM_IDS]);
		expect(AUDIT_LIMITS.maxPrompts).toBe(FREE_AUDIT_PROMPT_COUNT);
		expect(AUDIT_LIMITS.runsPerPrompt).toBe(FREE_AUDIT_RUNS_PER_PROMPT);
		expect(AUDIT_LIMITS.maxPlatforms).toBe(FREE_AUDIT_PLATFORM_IDS.length);
		expect(expectedFreeAuditAnswers()).toBe(FREE_AUDIT_EXPECTED_ANSWERS);
		expect(FREE_AUDIT_EXPECTED_ANSWERS).toBe(15);
	});

	it("does not let the platform environment override the free audit platforms", () => {
		vi.stubEnv("AUDIT_ENABLED_PLATFORMS", "chatgpt");

		expect(getFreeAuditPlatforms().map((platform) => platform.id)).toEqual([...FREE_AUDIT_PLATFORM_IDS]);
		expect(getEnabledPlatforms().map((platform) => platform.id)).toEqual([...FREE_AUDIT_PLATFORM_IDS]);
		vi.unstubAllEnvs();
	});
});

describe("contact email and country normalization", () => {
	it("normalizes email case and whitespace", () => {
		expect(normalizeContactEmail("  Buyer@Example.com ")).toBe("buyer@example.com");
		expect(isValidContactEmail("buyer@example.com")).toBe(true);
		expect(isValidContactEmail("buyer@localhost")).toBe(false);
	});

	it("maps supported countries and aliases", () => {
		expect(normalizeCountry("  united kingdom ")).toEqual({ text: "United Kingdom", code: "GB" });
		expect(normalizeCountry("us")).toEqual({ text: "United States", code: "US" });
		expect(normalizeCountry("DE")).toEqual({ text: "Germany", code: "DE" });
		expect(normalizeCountry("Atlantis")).toBeNull();
	});
});

describe("platform registry", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("enables only ChatGPT, Google AI Mode, and Gemini", () => {
		expect([...ENABLED_PLATFORM_IDS]).toEqual(["chatgpt", "google-ai-mode", "gemini"]);
		expect(getEnabledPlatforms().map((platform) => platform.id)).toEqual([...ENABLED_PLATFORM_IDS]);
		expect(isEnabledPlatform("perplexity")).toBe(false);
		expect(AUDIT_PLATFORMS.find((platform) => platform.id === "perplexity")?.enabled).toBe(false);
	});

	it("does not narrow or extend the fixed platforms through AUDIT_ENABLED_PLATFORMS", () => {
		vi.stubEnv("AUDIT_ENABLED_PLATFORMS", "chatgpt");
		expect(getEnabledPlatforms().map((platform) => platform.id)).toEqual([...ENABLED_PLATFORM_IDS]);

		vi.stubEnv("AUDIT_ENABLED_PLATFORMS", "perplexity");
		expect(getEnabledPlatforms().map((platform) => platform.id)).toEqual([...ENABLED_PLATFORM_IDS]);
		expect(isEnabledPlatform("perplexity")).toBe(false);
	});
});

describe("URL validation", () => {
	it("normalizes public URLs", () => {
		expect(normalizeAuditUrl(" https://Example.com/about/ ")).toEqual({
			original: "https://Example.com/about/",
			normalized: "https://example.com/about",
			host: "example.com",
			isHttps: true,
		});
	});

	it("rejects local, private, credentialed, and non-web URLs", () => {
		const blocked = [
			"http://localhost/acme",
			"http://127.0.0.1",
			"http://10.0.0.5",
			"http://192.168.1.10",
			"http://[::1]",
			"http://user:pass@example.com",
			"https://example.com:8443",
			"ftp://example.com",
		];

		for (const value of blocked) {
			expect(() => normalizeAuditUrl(value)).toThrow(InvalidAuditUrlError);
		}
	});

	it("requires HTTPS at the future crawler boundary", () => {
		expect(() => assertFetchableUrl("https://example.com")).not.toThrow();
		expect(() => assertFetchableUrl("http://example.com")).toThrow(/https/i);
	});
});
