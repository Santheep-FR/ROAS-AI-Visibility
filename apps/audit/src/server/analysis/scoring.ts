import type {
	AnalysisEvidenceRef,
	AuditScore,
	CitationAnalysisRecord,
	MetricKey,
	MetricScore,
	ScoreAuditInput,
	ScoringConfig,
	ScoringResult,
	SubjectMentionAnalysis,
} from "./types";

const METRIC_KEYS = [
	"mentionRate",
	"recommendationRate",
	"shareOfVoice",
	"citationPresence",
	"citationQuality",
	"platformVisibility",
	"promptVisibility",
] as const satisfies readonly MetricKey[];

export const SCORING_CONFIG_V1_PROVISIONAL = Object.freeze({
	version: "v1-provisional",
	weights: Object.freeze({
		mentionRate: 0.3,
		recommendationRate: 0.2,
		shareOfVoice: 0.15,
		citationPresence: 0.1,
		citationQuality: 0.1,
		platformVisibility: 0.075,
		promptVisibility: 0.075,
	}),
	rationale: Object.freeze({
		mentionRate: "Being named is the primary observable outcome.",
		recommendationRate: "Endorsement is rarer and more commercially useful than a bare mention.",
		shareOfVoice: "Relative presence against the caller's competitor set limits brand-only inflation.",
		citationPresence: "Citable answers carry more audit value than uncited answers.",
		citationQuality: "Official sources outweigh third-party sources when citations exist.",
		platformVisibility: "Consistent coverage across the selected platforms matters more than one loud platform.",
		promptVisibility: "Coverage across the frozen prompt set prevents a single prompt from dominating.",
	}),
	roundingDigits: 2,
}) satisfies ScoringConfig;

export function roundTo(value: number, digits: number = SCORING_CONFIG_V1_PROVISIONAL.roundingDigits): number {
	const factor = 10 ** digits;
	const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
	return Object.is(rounded, -0) ? 0 : rounded;
}

function ratio(numerator: number, denominator: number): number {
	return denominator === 0 ? 0 : numerator / denominator;
}

function clamp01(value: number): number {
	return Math.min(1, Math.max(0, value));
}

function recordKey(resultId: string, subjectId: string): string {
	return `${resultId}\u0000${subjectId}`;
}

function promptKey(result: ScoringResult): string {
	return result.promptText.trim()
		? `${result.promptPosition}\u0000${result.promptText}`
		: `position:${result.promptPosition}`;
}

function indexMentionAnalyses(analyses: readonly SubjectMentionAnalysis[]): Map<string, SubjectMentionAnalysis> {
	const indexed = new Map<string, SubjectMentionAnalysis>();
	for (const record of analyses) {
		const key = recordKey(record.sourceResultId, record.subject.id);
		if (!indexed.has(key)) indexed.set(key, record);
	}
	return indexed;
}

function analysisRef(record: SubjectMentionAnalysis): AnalysisEvidenceRef {
	const firstMention = record.mentions[0];
	if (firstMention) return firstMention.evidenceRef;
	return {
		kind: "analysis",
		analysisId: record.analysisId,
		sourceResultId: record.sourceResultId,
		subjectId: record.subject.id,
	};
}

function mentionRefsForRecords(records: readonly SubjectMentionAnalysis[]): AnalysisEvidenceRef[] {
	return records.map(analysisRef);
}

function recommendationRef(record: SubjectMentionAnalysis): AnalysisEvidenceRef {
	const cueRef = record.recommendation.evidenceRefs.find((ref) => ref.kind === "recommendation");
	return cueRef ?? analysisRef(record);
}

function uniqueRefs(refs: readonly AnalysisEvidenceRef[]): AnalysisEvidenceRef[] {
	const seen = new Set<string>();
	const unique: AnalysisEvidenceRef[] = [];
	for (const ref of refs) {
		const key = JSON.stringify(ref);
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(ref);
	}
	return unique;
}

function makeMetric(
	key: MetricKey,
	raw: number,
	evidenceRefs: readonly AnalysisEvidenceRef[],
	config: ScoringConfig,
): MetricScore {
	return {
		key,
		raw: roundTo(raw, 4),
		score: roundTo(clamp01(raw) * 100, config.roundingDigits),
		evidenceRefs: uniqueRefs(evidenceRefs),
	};
}

function targetRecordsForResult(
	indexed: ReadonlyMap<string, SubjectMentionAnalysis>,
	resultId: string,
	targetSubjectId: string,
): SubjectMentionAnalysis | undefined {
	return indexed.get(recordKey(resultId, targetSubjectId));
}

function citationOccurrenceRefs(records: readonly CitationAnalysisRecord[], resultId: string): AnalysisEvidenceRef[] {
	const refs: AnalysisEvidenceRef[] = [];
	for (const record of records) {
		const occurrence = record.occurrences.find((item) => item.sourceResultId === resultId);
		if (occurrence) refs.push(occurrence.evidenceRef);
	}
	return refs;
}

function visibilityRefs(
	results: readonly ScoringResult[],
	indexed: ReadonlyMap<string, SubjectMentionAnalysis>,
	targetSubjectId: string,
	identity: (result: ScoringResult) => string,
): AnalysisEvidenceRef[] {
	const chosen = new Map<string, SubjectMentionAnalysis>();
	for (const result of results) {
		const key = identity(result);
		const record = targetRecordsForResult(indexed, result.resultId, targetSubjectId);
		if (!record) continue;
		const existing = chosen.get(key);
		if (!existing || (record.mentions.length > 0 && existing.mentions.length === 0)) {
			chosen.set(key, record);
		}
	}
	return [...chosen.values()].map(analysisRef);
}

function computeMetrics(
	input: ScoreAuditInput,
	indexed: ReadonlyMap<string, SubjectMentionAnalysis>,
): Record<MetricKey, MetricScore> {
	const config = input.config ?? SCORING_CONFIG_V1_PROVISIONAL;
	const resultIds = input.results.map((result) => result.resultId);
	const targetRecords = input.mentionAnalyses.filter((record) => record.subject.id === input.targetSubjectId);
	const competitorRecords = input.mentionAnalyses.filter((record) => record.subject.kind === "competitor");
	const mentionedTargetRecords = targetRecords.filter((record) => record.mentions.length > 0);
	const recommendedTargetRecords = targetRecords.filter((record) => record.recommended);
	const targetMentionCount = targetRecords.reduce((total, record) => total + record.mentions.length, 0);
	const competitorMentionCount = competitorRecords.reduce((total, record) => total + record.mentions.length, 0);
	const resultsWithTargetIds = new Set(mentionedTargetRecords.map((record) => record.sourceResultId));
	const resultsRecommendedIds = new Set(recommendedTargetRecords.map((record) => record.sourceResultId));
	const resultIdSet = new Set(resultIds);
	const resultsWithCitationIds = new Set(
		input.citationRecords
			.flatMap((record) => record.occurrences.map((occurrence) => occurrence.sourceResultId))
			.filter((id) => resultIdSet.has(id)),
	);
	const officialCitationRefs = input.citationRecords
		.filter((record) => record.classification === "official")
		.flatMap((record) => record.evidenceRefs);
	const platforms = new Set(input.results.map((result) => result.platformId));
	const prompts = new Set(input.results.map(promptKey));
	const platformRefs = visibilityRefs(input.results, indexed, input.targetSubjectId, (result) => result.platformId);
	const promptRefs = visibilityRefs(input.results, indexed, input.targetSubjectId, promptKey);
	const platformVisibilityNumerator = platformRefs.filter(
		(ref) => ref.kind === "mention" || ref.kind === "recommendation",
	).length;
	const promptVisibilityNumerator = promptRefs.filter(
		(ref) => ref.kind === "mention" || ref.kind === "recommendation",
	).length;

	return {
		mentionRate: makeMetric(
			"mentionRate",
			ratio(resultsWithTargetIds.size, input.results.length),
			resultIds.flatMap((resultId) => {
				const record = targetRecordsForResult(indexed, resultId, input.targetSubjectId);
				return record ? [analysisRef(record)] : [];
			}),
			config,
		),
		recommendationRate: makeMetric(
			"recommendationRate",
			ratio(resultsRecommendedIds.size, input.results.length),
			resultIds.flatMap((resultId) => {
				const record = targetRecordsForResult(indexed, resultId, input.targetSubjectId);
				return record ? [recommendationRef(record)] : [];
			}),
			config,
		),
		shareOfVoice: makeMetric(
			"shareOfVoice",
			ratio(targetMentionCount, targetMentionCount + competitorMentionCount),
			mentionRefsForRecords([...targetRecords, ...competitorRecords]),
			config,
		),
		citationPresence: makeMetric(
			"citationPresence",
			ratio(resultsWithCitationIds.size, input.results.length),
			resultIds.flatMap((resultId) =>
				resultsWithCitationIds.has(resultId) ? citationOccurrenceRefs(input.citationRecords, resultId) : [],
			),
			config,
		),
		citationQuality: makeMetric(
			"citationQuality",
			ratio(
				input.citationRecords.filter((record) => record.classification === "official").length,
				input.citationRecords.length,
			),
			officialCitationRefs,
			config,
		),
		platformVisibility: makeMetric(
			"platformVisibility",
			ratio(platformVisibilityNumerator, platforms.size),
			platformRefs,
			config,
		),
		promptVisibility: makeMetric(
			"promptVisibility",
			ratio(promptVisibilityNumerator, prompts.size),
			promptRefs,
			config,
		),
	};
}

function composite(
	metrics: Readonly<Record<MetricKey, MetricScore>>,
	config: ScoringConfig,
): { raw: number; score: number; evidenceRefs: AnalysisEvidenceRef[] } {
	let raw = 0;
	let score = 0;
	const evidenceRefs: AnalysisEvidenceRef[] = [];
	for (const key of METRIC_KEYS) {
		const metric = metrics[key];
		raw += metric.raw * config.weights[key];
		score += metric.score * config.weights[key];
		evidenceRefs.push(...metric.evidenceRefs);
	}
	return { raw: roundTo(raw, 4), score: roundTo(score, config.roundingDigits), evidenceRefs: uniqueRefs(evidenceRefs) };
}

export function scoreAudits(input: ScoreAuditInput): AuditScore {
	const config = input.config ?? SCORING_CONFIG_V1_PROVISIONAL;
	const indexed = indexMentionAnalyses(input.mentionAnalyses);
	const metrics = computeMetrics(input, indexed);
	const overall = composite(metrics, config);
	return {
		scoringVersion: config.version,
		metrics,
		overall,
		evidenceRefs: overall.evidenceRefs,
	};
}
