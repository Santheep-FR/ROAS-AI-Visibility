import { describe, expect, it } from "vitest";
import { MAX_PROMPTS, validatePrompts } from "./audit-validation";
import { DEFAULT_PROMPTS, getExamplePrompts } from "./example-prompts";

const detail = {
	websiteUrl: "https://example.com",
	country: "United States",
	contactEmail: "buyer@example.com",
};

describe("free audit prompts", () => {
	it("provides five default and five generated examples", () => {
		expect(DEFAULT_PROMPTS).toHaveLength(5);
		expect(getExamplePrompts(detail, null)).toHaveLength(5);
	});

	it("requires exactly five prompts", () => {
		expect(MAX_PROMPTS).toBe(5);
		expect(validatePrompts([...DEFAULT_PROMPTS]).form).toBeUndefined();
		expect(validatePrompts(DEFAULT_PROMPTS.slice(0, 4)).form).toMatch(/exactly 5 prompts/i);
		expect(validatePrompts([...DEFAULT_PROMPTS, "One more?"]).form).toMatch(/exactly 5 prompts/i);
	});
});
