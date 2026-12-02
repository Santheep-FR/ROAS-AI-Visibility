import { describe, expect, it } from "vitest";
import { extractCitations } from "./citations";
import { extractMentions } from "./mentions";
import { roundTo, SCORING_CONFIG_V1_PROVISIONAL, scoreAudits } from "./scoring";
import type { MentionSubjectInput, NormalizedProviderResult, ScoringResult } from "./types";

const subjects: readonly MentionSubjectInput[] = [
	{ id: "brand", kind: "brand", name: "Elmo" },
	{ id: "rival", kind: "competitor", name: "Rival" },
];

function makeResult(overrides: Partial<NormalizedProviderResult>): NormalizedProviderResult {
	return {
		resultId: "result-1",
		platformId: "chatgpt",
		promptPosition: 1,
		promptText: "Which tool should I use?",
		responseText: "",
		citationUrls: [],
		executionSource: "vendor",
		model: "model-1",
		retryCount: 0,
		executedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

function scoringResult(result: NormalizedProviderResult): ScoringResult {
	return {
		resultId: result.resultId,
		platformId: result.platformId,
		promptPosition: result.promptPosition,
		promptText: result.promptText,
		executionSource: result.executionSource,
		model: result.model,
		retryCount: result.retryCount,
		executedAt: result.executedAt,
	};
}

function buildScore(results: readonly NormalizedProviderResult[]) {
	const mentions = extractMentions(results, subjects);
	const citations = extractCitations(results, { officialHosts: ["example.com"], competitorHosts: [] });
	return scoreAudits({
		results: results.map(scoringResult),
		mentionAnalyses: mentions.records,
		citationRecords: citations.records,
		targetSubjectId: "brand",
	});
}

const results = [
	makeResult({
		resultId: "r1",
		platformId: "chatgpt",
		promptText: "best tool",
		responseText: "I recommend Elmo. Elmo cites https://example.com/guide.",
	}),
	makeResult({
		resultId: "r2",
		platformId: "claude",
		promptText: "best tool",
		responseText: "Rival is decent. Elmo is decent.",
	}),
	makeResult({
		resultId: "r3",
		platformId: "chatgpt",
		promptPosition: 2,
		promptText: "other topic",
		responseText: "Rival is decent.",
	}),
] as const;

describe("provisional scoring", () => {
	it("computes every raw metric and normalized score from analysis records", () => {
		const score = buildScore(results);

		expect(score.metrics.mentionRate).toEqual(expect.objectContaining({ raw: 0.6667, score: 66.67 }));
		expect(score.metrics.recommendationRate).toEqual(expect.objectContaining({ raw: 0.3333, score: 33.33 }));
		expect(score.metrics.shareOfVoice).toEqual(expect.objectContaining({ raw: 0.6, score: 60 }));
		expect(score.metrics.citationPresence).toEqual(expect.objectContaining({ raw: 0.3333, score: 33.33 }));
		expect(score.metrics.citationQuality).toEqual(expect.objectContaining({ raw: 1, score: 100 }));
		expect(score.metrics.platformVisibility).toEqual(expect.objectContaining({ raw: 1, score: 100 }));
		expect(score.metrics.promptVisibility).toEqual(expect.objectContaining({ raw: 0.5, score: 50 }));
		expect(score.overall.score).toBe(60.25);
	});

	it("traces each score back to analysis evidence", () => {
		const score = buildScore(results);
		const metricKeys = Object.keys(score.metrics) as (keyof typeof score.metrics)[];

		for (const key of metricKeys) {
			expect(score.metrics[key].evidenceRefs.length).toBeGreaterThan(0);
		}
		expect(score.metrics.mentionRate.evidenceRefs[0]).toEqual(
			expect.objectContaining({ kind: "mention", sourceResultId: "r1", subjectId: "brand" }),
		);
		expect(score.metrics.recommendationRate.evidenceRefs.some((ref) => ref.kind === "recommendation")).toBe(true);
		expect(
			score.metrics.shareOfVoice.evidenceRefs.some((ref) => ref.kind !== "citation" && ref.subjectId === "rival"),
		).toBe(true);
		const citationRef = score.metrics.citationPresence.evidenceRefs[0];
		expect(citationRef?.kind === "citation" && citationRef.sourceUrl).toContain("https://example.com/guide");
		expect(score.overall.evidenceRefs).toEqual(expect.arrayContaining([score.metrics.mentionRate.evidenceRefs[0]]));
	});

	it("uses an explicit versioned provisional configuration", () => {
		const weights = SCORING_CONFIG_V1_PROVISIONAL.weights;
		const weightSum = Object.values(weights).reduce((total, weight) => total + weight, 0);

		expect(SCORING_CONFIG_V1_PROVISIONAL.version).toBe("v1-provisional");
		expect(Object.isFrozen(SCORING_CONFIG_V1_PROVISIONAL)).toBe(true);
		expect(weightSum).toBeCloseTo(1, 10);
		expect(Object.values(SCORING_CONFIG_V1_PROVISIONAL.rationale)).toHaveLength(Object.keys(weights).length);
		expect(buildScore(results).scoringVersion).toBe(SCORING_CONFIG_V1_PROVISIONAL.version);
	});

	it("keeps rounding stable and honors a supplied config identity", () => {
		expect(roundTo(0.1 + 0.2, 2)).toBe(0.3);
		expect(roundTo(-0)).toBe(0);
		expect(buildScore(results)).toEqual(buildScore(results));

		const customConfig = {
			...SCORING_CONFIG_V1_PROVISIONAL,
			version: "test-config",
			weights: { ...SCORING_CONFIG_V1_PROVISIONAL.weights },
			rationale: { ...SCORING_CONFIG_V1_PROVISIONAL.rationale },
		};
		const mentions = extractMentions(results, subjects);
		const citations = extractCitations(results, { officialHosts: ["example.com"], competitorHosts: [] });
		const score = scoreAudits({
			results: results.map(scoringResult),
			mentionAnalyses: mentions.records,
			citationRecords: citations.records,
			targetSubjectId: "brand",
			config: customConfig,
		});
		expect(score.scoringVersion).toBe("test-config");
		expect(score.overall.score).toBe(60.25);
	});
});
