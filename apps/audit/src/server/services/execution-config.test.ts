import { describe, expect, it } from "vitest";
import { expectedFreeAuditAnswers, FREE_AUDIT_EXPECTED_ANSWERS, FREE_AUDIT_PLATFORM_IDS } from "../../lib/free-audit";
import { AUDIT_LIMITS } from "../config/limits";
import { ValidationFailedError } from "./errors";
import type { FrozenExecutionConfig } from "./execution-config";
import { assertFreeAuditExecutionConfig, estimateExecution } from "./execution-config";

function config(overrides: Partial<FrozenExecutionConfig> = {}): FrozenExecutionConfig {
	return {
		auditId: "audit-1",
		configId: "config-1",
		configHash: "free-hash",
		brand: {
			name: "Northwind",
			websiteUrl: "https://northwind.example",
			websiteHost: "northwind.example",
			category: "Software",
			description: "",
			profile: { name: "Northwind", category: "Software", description: "", products: [], services: [] },
			countryCode: "US",
		},
		competitors: [],
		prompts: Array.from({ length: 5 }, (_, index) => ({ text: `Prompt ${index + 1}?`, position: index + 1 })),
		platforms: FREE_AUDIT_PLATFORM_IDS.map((id, index) => ({ id, model: "default", position: index + 1 })),
		limits: AUDIT_LIMITS,
		...overrides,
	};
}

describe("frozen free audit configuration", () => {
	it("accepts five prompts, the three fixed platforms, one run, and fifteen answers", () => {
		const frozen = config();

		expect(() => assertFreeAuditExecutionConfig(frozen)).not.toThrow();
		expect(frozen.prompts.length * frozen.platforms.length * frozen.limits.runsPerPrompt).toBe(15);
		expect(expectedFreeAuditAnswers()).toBe(FREE_AUDIT_EXPECTED_ANSWERS);
		expect(estimateExecution(frozen).answerOperations).toBe(FREE_AUDIT_EXPECTED_ANSWERS);
	});

	it("rejects any prompt, platform, or run count that changes the answer total", () => {
		expect(() => assertFreeAuditExecutionConfig(config({ prompts: config().prompts.slice(0, 4) }))).toThrow(
			ValidationFailedError,
		);
		expect(() =>
			assertFreeAuditExecutionConfig(config({ prompts: [...config().prompts, { text: "One more?", position: 6 }] })),
		).toThrow(ValidationFailedError);
		expect(() => assertFreeAuditExecutionConfig(config({ platforms: config().platforms.slice(0, 2) }))).toThrow(
			ValidationFailedError,
		);
		expect(() => assertFreeAuditExecutionConfig(config({ limits: { ...AUDIT_LIMITS, runsPerPrompt: 2 } }))).toThrow(
			ValidationFailedError,
		);
		expect(() =>
			assertFreeAuditExecutionConfig(config({ platforms: [{ id: "perplexity", model: "default", position: 1 }] })),
		).toThrow(ValidationFailedError);
	});
});
