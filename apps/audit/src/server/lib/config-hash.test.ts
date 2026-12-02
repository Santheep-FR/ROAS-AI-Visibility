import { describe, expect, it } from "vitest";
import { AUDIT_LIMITS } from "../config/limits";
import { buildConfigHash, type FrozenConfigInput } from "./config-hash";

const baseInput: FrozenConfigInput = {
	brandName: "Example Brand",
	websiteUrlNormalized: "https://example.com",
	websiteHost: "example.com",
	countryCode: "US",
	category: "Software",
	description: "A test brand.",
	competitors: [{ name: "Rival", websiteUrlNormalized: "https://rival.example.com", websiteHost: "rival.example.com" }],
	prompts: ["Which product should I choose?"],
	platforms: getPlatforms(),
	limits: AUDIT_LIMITS,
};

function getPlatforms() {
	return [
		{ id: "chatgpt", model: "default" },
		{ id: "google-ai-mode", model: "default" },
		{ id: "gemini", model: "default" },
	];
}

describe("frozen configuration hash", () => {
	it("is stable for identical configuration", () => {
		expect(buildConfigHash(baseInput)).toBe(buildConfigHash({ ...baseInput }));
	});

	it("changes when execution-relevant fields change", () => {
		const original = buildConfigHash(baseInput);

		expect(buildConfigHash({ ...baseInput, prompts: ["A different prompt?"] })).not.toBe(original);
		expect(buildConfigHash({ ...baseInput, platforms: getPlatforms().slice(0, 2) })).not.toBe(original);
		expect(
			buildConfigHash({
				...baseInput,
				limits: { ...AUDIT_LIMITS, maxEstimatedCostCents: AUDIT_LIMITS.maxEstimatedCostCents + 1 },
			}),
		).not.toBe(original);
	});
});
