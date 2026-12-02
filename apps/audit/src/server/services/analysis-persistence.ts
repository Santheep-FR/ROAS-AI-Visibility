import { and, eq } from "drizzle-orm";
import { analyzeCitations } from "../analysis/citations";
import { analyzeMentions } from "../analysis/mentions";
import { SCORING_CONFIG_V1_PROVISIONAL, scoreAudits } from "../analysis/scoring";
import type {
	MentionMatch,
	MentionSentiment,
	NormalizedProviderResult,
	ScoringResult,
	SubjectMentionAnalysis,
} from "../analysis/types";
import type { AuditDb } from "../db/client";
import { auditBrandAnalyses, auditProviderCitations, auditProviderResults, auditScoringResults } from "../db/schema";
import { saveCheckpoint } from "./checkpoints";
import type { FrozenExecutionConfig } from "./execution-config";

export type AnalysisSummary = {
	providerResults: number;
	mentionAnalyses: number;
	citations: number;
	scoringVersion: string;
	overallScore: number;
};

type Sentiment = MentionSentiment;

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readSentiments(value: unknown): Record<string, Sentiment> {
	return Object.fromEntries(
		Object.entries(asRecord(value)).flatMap(([name, sentiment]) =>
			sentiment === "positive" || sentiment === "negative" || sentiment === "unknown"
				? [[name, sentiment] as const]
				: [],
		),
	);
}

function toNormalizedResult(row: typeof auditProviderResults.$inferSelect): NormalizedProviderResult {
	const metadata = asRecord(row.providerMetadataJson);
	const citationPositions = Array.isArray(metadata.citationPositions)
		? metadata.citationPositions.flatMap((entry) => {
				const position = asRecord(entry);
				return typeof position.url === "string" && typeof position.position === "number"
					? [{ url: position.url, position: position.position }]
					: [];
			})
		: [];
	return {
		resultId: row.id,
		platformId: row.platformId,
		promptPosition: row.promptPosition,
		promptText: row.promptText,
		responseText: row.responseTextRaw,
		citationUrls: Array.isArray(row.citationUrls) ? (row.citationUrls as string[]) : [],
		citationPositions,
		authoritativeMentions: {
			brand: typeof metadata.brandMentioned === "boolean" ? metadata.brandMentioned : undefined,
			competitors: Array.isArray(metadata.competitorsMentioned)
				? Object.fromEntries(
						metadata.competitorsMentioned
							.filter((name): name is string => typeof name === "string")
							.map((name) => [name, true]),
					)
				: undefined,
			brandSentiment:
				metadata.brandSentiment === "positive" ||
				metadata.brandSentiment === "negative" ||
				metadata.brandSentiment === "unknown"
					? metadata.brandSentiment
					: undefined,
			competitorSentiments: readSentiments(metadata.competitorSentiments),
		},
		executionSource: row.executionSource,
		model: row.model,
		retryCount: row.retryCount,
		executedAt: row.completedAt.toISOString(),
	};
}

type AuthoritativeMentions = NonNullable<NormalizedProviderResult["authoritativeMentions"]>;

function authoritativeMention(record: SubjectMentionAnalysis, override: AuthoritativeMentions): boolean | undefined {
	if (record.subject.kind === "brand") return override.brand;
	const competitorMentioned = override.competitors?.[record.subject.name];
	if (typeof competitorMentioned === "boolean") return competitorMentioned;
	return override.competitors ? false : undefined;
}

function syntheticMention(record: SubjectMentionAnalysis): MentionMatch {
	return {
		subjectId: record.subject.id,
		subjectName: record.subject.name,
		subjectKind: record.subject.kind,
		term: record.subject.name,
		isAlias: false,
		matchedText: record.subject.name,
		start: 0,
		end: record.subject.name.length,
		context: `Product A judged ${record.subject.name} as mentioned.`,
		contextStart: 0,
		contextEnd: record.subject.name.length,
		sourceResultId: record.sourceResultId,
		evidenceRef: {
			kind: "analysis",
			analysisId: record.analysisId,
			sourceResultId: record.sourceResultId,
			subjectId: record.subject.id,
		},
	};
}

function applyMentionState(record: SubjectMentionAnalysis, mentioned: boolean): void {
	if (mentioned && record.mentions.length === 0) {
		const synthetic = syntheticMention(record);
		record.mentions = [synthetic];
		record.prominence = {
			firstMentionPositionRatio: 0,
			mentionCount: 1,
			evidenceRefs: [synthetic.evidenceRef],
		};
		return;
	}
	if (!mentioned && record.mentions.length > 0) {
		record.mentions = [];
		record.prominence = { firstMentionPositionRatio: null, mentionCount: 0, evidenceRefs: [] };
		record.recommended = false;
	}
}

function applyAuthoritativeSentiment(
	record: SubjectMentionAnalysis,
	override: AuthoritativeMentions,
	mentioned: boolean,
): void {
	const sentiment =
		record.subject.kind === "brand" ? override.brandSentiment : override.competitorSentiments?.[record.subject.name];
	if (sentiment && sentiment !== "unknown") record.sentiment = sentiment;
	if (!mentioned) record.sentiment = "unknown";
}

function applyAuthoritativeMentions(
	records: SubjectMentionAnalysis[],
	results: readonly NormalizedProviderResult[],
): void {
	const overrides = new Map(results.map((result) => [result.resultId, result.authoritativeMentions]));
	for (const record of records) {
		const override = overrides.get(record.sourceResultId);
		if (!override) continue;
		const mentioned = authoritativeMention(record, override);
		if (typeof mentioned !== "boolean") continue;
		applyMentionState(record, mentioned);
		applyAuthoritativeSentiment(record, override, mentioned);
	}
}

export async function persistAnalysis(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
): Promise<AnalysisSummary> {
	const rows = await db
		.select()
		.from(auditProviderResults)
		.where(and(eq(auditProviderResults.auditId, config.auditId), eq(auditProviderResults.status, "succeeded")));

	const results = rows.map(toNormalizedResult);
	const subjects = [
		{
			id: "target",
			kind: "brand" as const,
			name: config.brand.name,
			aliases: config.brand.websiteHost ? [config.brand.websiteHost] : [],
		},
		...config.competitors.map((competitor) => ({
			id: `competitor:${competitor.websiteHost || competitor.name.toLowerCase()}`,
			kind: "competitor" as const,
			name: competitor.name,
			aliases: [competitor.websiteHost, competitor.websiteUrlNormalized].filter(Boolean),
		})),
	];

	const mentions = analyzeMentions(results, subjects);
	applyAuthoritativeMentions(mentions.records as SubjectMentionAnalysis[], results);
	const citationPositions = new Map(
		results.flatMap((result) =>
			(result.citationPositions ?? []).map((entry) => [`${result.resultId}:${entry.url}`, entry.position] as const),
		),
	);
	const citations = analyzeCitations(
		results.map((result) => ({
			resultId: result.resultId,
			citationUrls: result.citationUrls,
			responseText: result.responseText,
		})),
		{
			officialHosts: [config.brand.websiteHost],
			competitorHosts: config.competitors.map((competitor) => competitor.websiteHost).filter(Boolean),
		},
	);

	for (const record of mentions.records) {
		await db
			.insert(auditBrandAnalyses)
			.values({
				auditId: config.auditId,
				configId: config.configId,
				resultId: record.sourceResultId,
				subject: record.subject.name,
				subjectType: record.subject.kind === "brand" ? "target" : "competitor",
				mentioned: record.mentions.length > 0,
				recommended: record.recommended,
				prominenceJson: record.prominence,
				sentiment: record.sentiment,
				contextJson: record.mentions.map((mention) => mention.context),
				evidenceJson: record.evidenceRefs,
			})
			.onConflictDoUpdate({
				target: [auditBrandAnalyses.auditId, auditBrandAnalyses.resultId, auditBrandAnalyses.subject],
				set: {
					mentioned: record.mentions.length > 0,
					recommended: record.recommended,
					prominenceJson: record.prominence,
					sentiment: record.sentiment,
					contextJson: record.mentions.map((mention) => mention.context),
					evidenceJson: record.evidenceRefs,
					analyzedAt: new Date(),
				},
			});
	}

	for (const record of citations.records) {
		for (const occurrence of record.occurrences) {
			await db
				.insert(auditProviderCitations)
				.values({
					resultId: occurrence.sourceResultId,
					auditId: config.auditId,
					url: record.normalizedUrl,
					domain: record.domain || record.hostname,
					position: citationPositions.get(`${occurrence.sourceResultId}:${occurrence.sourceUrl}`) ?? null,
					sourceType: record.classification,
				})
				.onConflictDoNothing();
		}
	}

	const scoringResults: ScoringResult[] = results.map((result) => ({
		resultId: result.resultId,
		platformId: result.platformId,
		promptPosition: result.promptPosition,
		promptText: result.promptText,
		executionSource: result.executionSource,
		model: result.model,
		retryCount: result.retryCount,
		executedAt: result.executedAt,
	}));
	const score = scoreAudits({
		results: scoringResults,
		mentionAnalyses: mentions.records,
		citationRecords: citations.records,
		targetSubjectId: "target",
		config: SCORING_CONFIG_V1_PROVISIONAL,
	});

	await db
		.insert(auditScoringResults)
		.values({
			auditId: config.auditId,
			configId: config.configId,
			scoringVersion: score.scoringVersion,
			metricsJson: score.metrics,
			scoresJson: { overall: score.overall },
			evidenceJson: score.evidenceRefs,
		})
		.onConflictDoUpdate({
			target: [auditScoringResults.auditId, auditScoringResults.configId, auditScoringResults.scoringVersion],
			set: {
				metricsJson: score.metrics,
				scoresJson: { overall: score.overall },
				evidenceJson: score.evidenceRefs,
				calculatedAt: new Date(),
			},
		});

	await saveCheckpoint(db, {
		auditId: config.auditId,
		configId: config.configId,
		jobId,
		checkpointKey: "analysis:derived",
		stage: "analysis",
		status: results.length > 0 ? "success" : "failure",
		attemptCount: 1,
		payloadJson: {
			providerResults: results.length,
			mentionAnalyses: mentions.records.length,
			citations: citations.records.length,
		},
	});

	return {
		providerResults: results.length,
		mentionAnalyses: mentions.records.length,
		citations: citations.records.length,
		scoringVersion: score.scoringVersion,
		overallScore: score.overall.score,
	};
}
