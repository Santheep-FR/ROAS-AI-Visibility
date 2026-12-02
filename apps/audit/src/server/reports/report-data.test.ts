import { describe, expect, it } from "vitest";
import { AUDIT_LIMITS } from "../config/limits";
import type { auditBrandAnalyses, auditProviderCitations, auditProviderResults } from "../db/schema";
import type { FrozenExecutionConfig } from "../services/execution-config";
import {
	buildCompetitorComparisons,
	buildGaps,
	buildPlatformSummaries,
	buildPromptResults,
	buildRecommendations,
	calculateCitationShare,
	percentage,
} from "./report-data";
import type { ReportCitationSource, ReportCompetitorComparison, ReportPlatform } from "./types";

type ProviderResultRow = typeof auditProviderResults.$inferSelect;
type AnalysisRow = typeof auditBrandAnalyses.$inferSelect;
type CitationRow = typeof auditProviderCitations.$inferSelect;

const AUDIT_ID = "11111111-1111-4111-8111-111111111111";
const CONFIG_ID = "22222222-2222-4222-8222-222222222222";
const PROMPT = "Which product should I choose?";

function config(): FrozenExecutionConfig {
	return {
		auditId: AUDIT_ID,
		configId: CONFIG_ID,
		configHash: "test-config-hash",
		brand: {
			name: "Brand",
			websiteUrl: "https://brand.example.com",
			websiteHost: "brand.example.com",
			category: "Software",
			description: "A test brand.",
			profile: {
				name: "Brand",
				category: "Software",
				description: "A test brand.",
				products: ["Alpha"],
				services: ["Consulting"],
			},
			countryCode: "US",
		},
		competitors: [
			{
				name: "Rival",
				websiteUrl: "https://rival.example.com",
				websiteUrlNormalized: "https://rival.example.com/",
				websiteHost: "rival.example.com",
				position: 1,
			},
		],
		prompts: [{ text: PROMPT, position: 1 }],
		platforms: [
			{ id: "chatgpt", model: "default", position: 1 },
			{ id: "google-ai-mode", model: "default", position: 2 },
			{ id: "gemini", model: "default", position: 3 },
		],
		limits: AUDIT_LIMITS,
	};
}

function australianConfig(): FrozenExecutionConfig {
	const base = config();
	return {
		...base,
		brand: {
			...base.brand,
			name: "Arcsite",
			websiteUrl: "https://arcsite.com.au/",
			websiteHost: "arcsite.com.au",
		},
		competitors: [
			{
				name: "Mybos",
				websiteUrl: "https://mybos.com/",
				websiteUrlNormalized: "https://mybos.com",
				websiteHost: "mybos.com",
				position: 1,
			},
			{
				name: "Onsite",
				websiteUrl: "https://onsite.fm/",
				websiteUrlNormalized: "https://onsite.fm",
				websiteHost: "onsite.fm",
				position: 2,
			},
		],
	};
}

function result(overrides: Partial<ProviderResultRow> = {}): ProviderResultRow {
	return {
		id: "33333333-3333-4333-8333-333333333333",
		auditId: AUDIT_ID,
		configId: CONFIG_ID,
		jobId: null,
		checkpointId: null,
		platformId: "chatgpt",
		promptPosition: 1,
		promptText: PROMPT,
		runNumber: 1,
		logicalOperationKey: "answer:chatgpt:1:1",
		executionSource: "test",
		model: "test-model",
		engine: null,
		responseTextRaw: "Brand is a useful choice.",
		citationUrls: [],
		mentionedBrands: [],
		providerMetadataJson: {},
		status: "succeeded",
		retryCount: 0,
		vendorRequestId: null,
		targetCountryCode: "US",
		errorCode: null,
		startedAt: new Date("2026-01-01T00:00:00.000Z"),
		completedAt: new Date("2026-01-01T00:01:00.000Z"),
		...overrides,
	};
}

function analysis(overrides: Partial<AnalysisRow> = {}): AnalysisRow {
	return {
		id: "44444444-4444-4444-8444-444444444444",
		auditId: AUDIT_ID,
		configId: CONFIG_ID,
		resultId: "33333333-3333-4333-8333-333333333333",
		subject: "Brand",
		subjectType: "target",
		mentioned: true,
		recommended: false,
		prominenceJson: {},
		sentiment: "neutral",
		contextJson: [],
		evidenceJson: [],
		analyzedAt: new Date("2026-01-01T00:02:00.000Z"),
		...overrides,
	};
}

function citation(overrides: Partial<CitationRow> = {}): CitationRow {
	return {
		id: "55555555-5555-4555-8555-555555555555",
		resultId: "33333333-3333-4333-8333-333333333333",
		auditId: AUDIT_ID,
		url: "https://third.example.com/article",
		domain: "third.example.com",
		position: 1,
		sourceType: "third_party",
		createdAt: new Date("2026-01-01T00:03:00.000Z"),
		...overrides,
	};
}

function source(overrides: Partial<ReportCitationSource> = {}): ReportCitationSource {
	return {
		url: "https://third.example.com/article",
		canonicalUrl: "https://third.example.com/article",
		sourceUrls: ["https://third.example.com/article"],
		domain: "third.example.com",
		sourceType: "third_party",
		count: 1,
		platforms: ["chatgpt"],
		position: null,
		...overrides,
	};
}

function competitor(overrides: Partial<ReportCompetitorComparison> = {}): ReportCompetitorComparison {
	return {
		name: "Rival",
		domain: "rival.example.com",
		mentionCount: 5,
		analyzedRuns: 10,
		mentionRate: 50,
		recommendedCount: 1,
		citationCount: 5,
		citationShare: 50,
		...overrides,
	};
}

describe("report-data aggregation", () => {
	it("uses one explicit denominator for citation share", () => {
		expect(calculateCitationShare(2, 8)).toBe(25);
		expect(percentage(1, 3)).toBe(33.3);
		expect(calculateCitationShare(0, 0)).toBeNull();
		expect(calculateCitationShare(1, -2)).toBeNull();
	});

	it("separates available, failed and missing platform samples", () => {
		const results = [
			result(),
			result({
				id: "33333333-3333-4333-8333-333333333334",
				platformId: "google-ai-mode",
				status: "failed",
				responseTextRaw: null,
			}),
		];
		const analyses = [analysis()];
		const sources = [
			source({ url: "https://brand.example.com/product", domain: "brand.example.com", sourceType: "official" }),
			source(),
		];

		const platforms = buildPlatformSummaries(config(), results, analyses, sources);

		expect(platforms.map((platform) => platform.id)).toEqual(["chatgpt", "google-ai-mode", "gemini"]);
		expect(platforms[0]).toMatchObject({
			status: "available",
			successfulRuns: 1,
			brandMentions: 1,
			mentionRate: 100,
			brandCitationShare: 50,
		});
		expect(platforms[1]).toMatchObject({ status: "failed", successfulRuns: 0, failedRuns: 1 });
		expect(platforms[1]?.mentionRate).toBeNull();
		expect(platforms[2]).toMatchObject({ status: "missing", successfulRuns: 0, missingRuns: 1 });
		expect(platforms[2]?.brandMentions).toBeNull();
	});

	it("groups prompt results by configured platform and prompt without inventing outcomes", () => {
		const results = [
			result(),
			result({
				id: "33333333-3333-4333-8333-333333333334",
				platformId: "google-ai-mode",
				status: "failed",
				responseTextRaw: null,
			}),
		];
		const analyses = [analysis()];
		const citationRows = [
			citation({ url: "https://brand.example.com/product", domain: "brand.example.com", sourceType: "official" }),
			citation(),
			citation({
				id: "55555555-5555-4555-8555-555555555556",
				url: "https://rival.example.com/product",
				domain: "rival.example.com",
				sourceType: "competitor",
			}),
		];

		const rows = buildPromptResults(config(), results, analyses, citationRows);

		expect(rows).toHaveLength(3);
		expect(rows[0]).toMatchObject({
			platformId: "chatgpt",
			executionStatus: "succeeded",
			brandMentioned: true,
			citationCount: 3,
			competitors: [{ name: "Rival", mentioned: null, recommended: null }],
		});
		expect(rows[1]).toMatchObject({ platformId: "google-ai-mode", executionStatus: "failed", citationCount: null });
		expect(rows[1]?.brandMentioned).toBeNull();
		expect(rows[2]).toMatchObject({ platformId: "gemini", executionStatus: "not_run", citationCount: null });
		expect(rows[2]?.citedSources).toEqual([]);
	});

	it("compares brand and competitor from the same successful-run and citation samples", () => {
		const results = [result()];
		const analyses = [
			analysis(),
			analysis({
				id: "44444444-4444-4444-8444-444444444445",
				subject: "Rival",
				subjectType: "competitor",
				mentioned: false,
			}),
		];
		const sources = [
			source({ url: "https://brand.example.com/product", domain: "brand.example.com", sourceType: "official" }),
			source({
				url: "https://rival.example.com/product",
				domain: "rival.example.com",
				sourceType: "competitor",
			}),
			source({
				url: "https://rival.example.com/guide",
				domain: "rival.example.com",
				sourceType: "competitor",
			}),
			source(),
		];

		const comparison = buildCompetitorComparisons(config(), results, analyses, sources);

		expect(comparison.competitors[0]).toMatchObject({
			name: "Brand",
			mentionCount: 1,
			analyzedRuns: 1,
			mentionRate: 100,
		});
		expect(comparison.competitors[1]).toMatchObject({
			name: "Rival",
			mentionCount: 0,
			mentionRate: 0,
			citationCount: 2,
			citationShare: 50,
		});
		expect(comparison.competitorCitations[0]?.pages).toHaveLength(2);
	});

	it("normalizes Australian citation domains and URL variants before classification and share calculation", () => {
		const config = australianConfig();
		const results = [result()];
		const analyses = [
			analysis({ subject: "Arcsite" }),
			analysis({
				id: "44444444-4444-4444-8444-444444444445",
				subject: "Mybos",
				subjectType: "competitor",
				mentioned: true,
			}),
			analysis({
				id: "44444444-4444-4444-8444-444444444446",
				subject: "Onsite",
				subjectType: "competitor",
				mentioned: false,
			}),
		];
		const citationRows = [
			citation({
				url: "https://buildinglink.io?utm_source=chatgpt.com",
				domain: "buildinglink.io",
			}),
			citation({
				id: "55555555-5555-4555-8555-555555555556",
				url: "https://www.buildinglink.io/?utm_source=chatgpt.com",
				domain: "buildinglink.io",
				sourceType: "provider_reported",
			}),
			citation({
				id: "55555555-5555-4555-8555-555555555557",
				url: "https://mybos.com.au/?utm_source=chatgpt.com",
				domain: "com.au",
				sourceType: "official",
			}),
			citation({
				id: "55555555-5555-4555-8555-555555555558",
				url: "https://mybos.com.au?utm_source=chatgpt.com",
				domain: "com.au",
				sourceType: "official",
			}),
			citation({
				id: "55555555-5555-4555-8555-555555555559",
				url: "https://onsite.com.au/?utm_source=chatgpt.com",
				domain: "com.au",
				sourceType: "official",
			}),
			citation({
				id: "55555555-5555-4555-8555-55555555555a",
				url: "https://www.towerdesk.com.au/best-strata-management-software-australia.html?utm_source=chatgpt.com",
				domain: "com.au",
				sourceType: "official",
			}),
			citation({
				id: "55555555-5555-4555-8555-55555555555b",
				url: "https://www.arcsite.com.au/?utm_source=chatgpt.com",
				domain: "com.au",
				sourceType: "third_party",
			}),
		];

		const promptRows = buildPromptResults(config, results, analyses, citationRows);
		const sources = promptRows[0]?.citedSources ?? [];
		const buildinglink = sources.find((item) => item.domain === "buildinglink.io");
		const mybos = sources.find((item) => item.domain === "mybos.com.au");

		expect(sources.map((item) => item.domain)).toEqual([
			"buildinglink.io",
			"mybos.com.au",
			"arcsite.com.au",
			"onsite.com.au",
			"towerdesk.com.au",
		]);
		expect(sources.every((item) => item.domain !== "com.au")).toBe(true);
		expect(buildinglink).toMatchObject({ count: 2, sourceType: "third_party" });
		expect(buildinglink?.sourceUrls).toEqual([
			"https://buildinglink.io?utm_source=chatgpt.com",
			"https://www.buildinglink.io/?utm_source=chatgpt.com",
		]);
		expect(mybos).toMatchObject({ count: 2, sourceType: "competitor" });
		expect(promptRows[0]).toMatchObject({ citationCount: 7 });
		expect(promptRows[0]?.observation).toContain("7 citation occurrence(s) across 5 unique cited source(s)");

		const comparison = buildCompetitorComparisons(config, results, analyses, sources);
		expect(comparison.competitors[0]).toMatchObject({ citationCount: 1, citationShare: 14.3 });
		expect(comparison.competitors[1]).toMatchObject({ citationCount: 2, citationShare: 28.6 });
		expect(comparison.competitors[2]).toMatchObject({ citationCount: 1, citationShare: 14.3 });
		expect(comparison.competitorCitations[0]?.pages).toHaveLength(1);
		expect(comparison.competitorCitations[1]?.pages).toHaveLength(1);
	});

	it("ties each recommendation to recorded gap evidence", () => {
		const gaps = buildGaps({
			brandCitationShare: 20,
			topCompetitor: competitor(),
			brandComparison: competitor({ name: "Brand", mentionRate: 20 }),
			thirdPartySources: [source({ count: 3, domain: "third.example.com" })],
			promptRows: [],
			platforms: [sourcePlatform("missing")],
			analyses: [analysis()],
		});

		const recommendations = buildRecommendations({
			gaps,
			platforms: [sourcePlatform("missing")],
			brandCitationShare: 20,
			topCompetitor: competitor(),
			thirdPartySources: [source({ count: 3, domain: "third.example.com" })],
			scoreOverall: 40,
		});

		expect(gaps.some((gap) => gap.title === "Brand citation share trails the leading competitor")).toBe(true);
		expect(recommendations.some((item) => item.priority === "P1" && item.evidence.includes("20.0%"))).toBe(true);
		expect(recommendations.some((item) => item.title === "Complete the measurement baseline")).toBe(true);
		for (const item of recommendations) expect(item.evidence.length).toBeGreaterThan(0);
	});
});

function sourcePlatform(status: ReportPlatform["status"]): ReportPlatform {
	return {
		id: "gemini",
		label: "Gemini",
		configured: true,
		expectedRuns: 1,
		successfulRuns: 0,
		failedRuns: 0,
		missingRuns: 1,
		status,
		brandMentions: null,
		analyzedRuns: 0,
		mentionRate: null,
		brandCitations: null,
		brandCitationShare: null,
		totalCitations: null,
		visibilityObservation: "No successful runs were recorded.",
	};
}
