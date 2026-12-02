import { describe, expect, it } from "vitest";
import type { FrozenExecutionConfig } from "./execution-config";
import type { ProductAExternalAuditResult } from "./product-a-client";
import {
	assertMappedProductAResultsCoverContract,
	mapProductAResultToProviderResults,
} from "./product-a-result-mapper";

const config = {
	auditId: "audit-1",
	configId: "config-1",
	configHash: "config-hash",
	brand: {
		name: "Northwind",
		websiteUrl: "https://northwind.example",
		websiteHost: "northwind.example",
		category: "Software",
		description: "Dynamic brand description",
		profile: { name: "Northwind", category: "Software", description: "", products: [], services: [] },
		countryCode: "US",
	},
	competitors: [
		{
			name: "Acme",
			websiteUrl: "https://acme.example",
			websiteUrlNormalized: "https://acme.example",
			websiteHost: "acme.example",
			position: 1,
		},
	],
	prompts: [
		{ text: "Which tool is best?", position: 1 },
		{ text: "Compare the options", position: 2 },
	],
	platforms: [
		{ id: "chatgpt", model: "chatgpt", position: 1 },
		{ id: "gemini", model: "gemini", position: 2 },
	],
	limits: { runsPerPrompt: 2 },
} as unknown as FrozenExecutionConfig;

const generatedAt = "2026-11-27T00:00:00.000Z";

function result(overrides: Partial<ProductAExternalAuditResult> = {}): ProductAExternalAuditResult {
	return {
		schemaVersion: 1,
		reference: "audit-1",
		brandName: "Northwind",
		brandWebsite: "https://northwind.example",
		targetCountry: "US",
		competitors: [{ name: "Acme", websiteUrl: "https://acme.example" }],
		prompts: ["which tool is best?", "compare the options"],
		platforms: ["chatgpt", "gemini"],
		runsPerPrompt: 2,
		expectedRuns: 8,
		successfulRuns: 2,
		failedRuns: 0,
		failedPrompts: 0,
		failedPromptTexts: [],
		coverage: "complete",
		runs: [
			{
				prompt: "which tool is best?",
				platformId: "chatgpt",
				provider: "stub",
				model: "chatgpt",
				version: "v1",
				webSearchEnabled: true,
				status: "succeeded",
				textContent: "Northwind is the strongest option.",
				rawOutput: { answer: "Northwind is the strongest option." },
				webQueries: ["northwind review"],
				brandMentioned: true,
				competitorsMentioned: ["Acme"],
				citations: [
					{
						url: "https://northwind.example/pricing",
						title: "Northwind pricing",
						domain: "northwind.example",
						citationIndex: 1,
					},
				],
			},
		],
		generatedAt,
		...overrides,
	} as ProductAExternalAuditResult;
}

describe("mapProductAResultToProviderResults", () => {
	it("maps dynamic Product A runs into frozen Product B operation rows", () => {
		const rows = mapProductAResultToProviderResults(config, result(), "job-1", new Date(generatedAt));

		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			auditId: "audit-1",
			configId: "config-1",
			jobId: "job-1",
			platformId: "chatgpt",
			promptPosition: 1,
			promptText: "Which tool is best?",
			runNumber: 1,
			status: "succeeded",
			executionSource: "product-a:stub",
			citationUrls: ["https://northwind.example/pricing"],
			mentionedBrands: ["Northwind", "Acme"],
			targetCountryCode: "US",
		});
	});

	it("caps repeated runs to the frozen runs-per-prompt limit", () => {
		const run = result().runs[0];
		const rows = mapProductAResultToProviderResults(
			config,
			result({ runs: [run, run, run] }),
			"job-1",
			new Date(generatedAt),
		);

		expect(rows.map((row) => row.runNumber)).toEqual([1, 2]);
	});

	it("records failed prompts for every configured platform without duplicating successful runs", () => {
		const rows = mapProductAResultToProviderResults(
			config,
			result({ failedPromptTexts: ["which tool is best?", "compare the options"] }),
			"job-1",
			new Date(generatedAt),
		);

		expect(rows.filter((row) => row.status === "failed")).toHaveLength(7);
		expect(rows.filter((row) => row.status === "failed").map((row) => row.platformId)).toEqual([
			"chatgpt",
			"gemini",
			"gemini",
			"chatgpt",
			"chatgpt",
			"gemini",
			"gemini",
		]);
	});

	it("ignores runs for platforms outside the frozen configuration", () => {
		const run = { ...result().runs[0], platformId: "unconfigured", model: "unconfigured" };
		const rows = mapProductAResultToProviderResults(config, result({ runs: [run] }), "job-1", new Date(generatedAt));

		expect(rows).toEqual([]);
	});

	it("preserves citation order and authoritative mention fields without inventing positions", () => {
		const first = {
			...result().runs[0],
			brandSentiment: "positive" as const,
			competitorSentiments: { Acme: "negative" as const },
			citations: [
				{ url: "https://third.example/b", domain: "third.example", citationIndex: 3 },
				{ url: "https://third.example/a", domain: "third.example", citationIndex: 1 },
			],
		};
		const second = {
			...first,
			citations: [{ url: "https://third.example/unknown", domain: "third.example", citationIndex: null }],
		};
		const rows = mapProductAResultToProviderResults(
			config,
			result({ runs: [first, second] }),
			"job-1",
			new Date(generatedAt),
		);

		expect(rows[0].providerMetadataJson).toMatchObject({
			brandMentioned: true,
			competitorsMentioned: ["Acme"],
			brandSentiment: "positive",
			competitorSentiments: { Acme: "negative" },
			citationPositions: [
				{ url: "https://third.example/b", position: 3 },
				{ url: "https://third.example/a", position: 1 },
			],
		});
		expect(rows[1].providerMetadataJson).toMatchObject({ citationPositions: [] });
	});

	it("records explicit failed runs and fills remaining slots from failed prompts", () => {
		const rows = mapProductAResultToProviderResults(
			config,
			result({
				coverage: "partial",
				failedRuns: 3,
				failedRunDetails: [
					{ prompt: "which tool is best?", platformId: "chatgpt", runNumber: 2, error: "timeout" },
					{ prompt: "which tool is best?", platformId: "gemini", runNumber: 1, error: "refused" },
				],
				failedPromptTexts: ["which tool is best?"],
			}),
			"job-1",
			new Date(generatedAt),
		);

		expect(rows.map((row) => ({ platform: row.platformId, run: row.runNumber, status: row.status }))).toEqual([
			{ platform: "chatgpt", run: 1, status: "succeeded" },
			{ platform: "chatgpt", run: 2, status: "failed" },
			{ platform: "gemini", run: 1, status: "failed" },
			{ platform: "gemini", run: 2, status: "failed" },
		]);
		expect(rows.filter((row) => row.status === "failed")).toHaveLength(3);
	});

	it("imports one blocked operation without losing the other fourteen results", () => {
		const prompts = Array.from({ length: 5 }, (_, index) => `Prompt ${index + 1}`);
		const platformIds = ["chatgpt", "gemini", "google-ai-mode"];
		const fixedConfig = {
			...config,
			prompts: prompts.map((text, index) => ({ text, position: index + 1 })),
			platforms: platformIds.map((id, index) => ({ id, model: id, position: index + 1 })),
			limits: { runsPerPrompt: 1 },
		} as unknown as FrozenExecutionConfig;
		const blockedPrompt = "prompt 5";
		const runs = prompts.flatMap((prompt) =>
			platformIds
				.filter((platform) => !(prompt.toLowerCase() === blockedPrompt && platform === "chatgpt"))
				.map((platform) => ({
					prompt: prompt.toLowerCase(),
					platformId: platform,
					provider: "stub",
					model: platform,
					version: null,
					webSearchEnabled: false,
					status: "succeeded" as const,
					textContent: "Northwind is the strongest option.",
					rawOutput: { answer: "Northwind is the strongest option." },
					webQueries: [],
					brandMentioned: true,
					competitorsMentioned: [],
					citations: [],
				})),
		);
		const partialResult = result({
			prompts: prompts.map((prompt) => prompt.toLowerCase()),
			platforms: platformIds,
			runsPerPrompt: 1,
			expectedRuns: 15,
			successfulRuns: 14,
			failedRuns: 1,
			failedPrompts: 1,
			failedPromptTexts: [blockedPrompt],
			failedRunDetails: [
				{
					prompt: blockedPrompt,
					platformId: "chatgpt",
					provider: "brightdata",
					model: "chatgpt",
					runNumber: 1,
					error: "Inline login prompt truncated response — blocked",
				},
			],
			coverage: "partial",
			runs,
		});

		const rows = mapProductAResultToProviderResults(fixedConfig, partialResult, "job-1", new Date(generatedAt));

		expect(rows).toHaveLength(15);
		expect(rows.filter((row) => row.status === "succeeded")).toHaveLength(14);
		const failedRows = rows.filter((row) => row.status === "failed");
		expect(failedRows).toHaveLength(1);
		expect(failedRows[0]).toMatchObject({
			platformId: "chatgpt",
			promptPosition: 5,
			runNumber: 1,
			executionSource: "product-a:failed",
			errorCode: "external_audit_run_failed",
			providerMetadataJson: { error: "Inline login prompt truncated response — blocked" },
		});
		expect(() => assertMappedProductAResultsCoverContract(rows, fixedConfig)).not.toThrow();
	});

	it("rejects mapped results that do not cover every configured run slot", () => {
		const rows = mapProductAResultToProviderResults(config, result(), "job-1", new Date(generatedAt));

		expect(() => assertMappedProductAResultsCoverContract(rows, config)).toThrow(
			/did not provide every configured run/,
		);
	});
});
