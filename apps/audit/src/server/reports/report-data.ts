import { and, desc, eq } from "drizzle-orm";
import {
	canonicalCitationUrl,
	citationHostFacts,
	matchesDomainFamily,
	matchesExactDomain,
} from "../analysis/citation-url";
import { SCORING_CONFIG_V1_PROVISIONAL } from "../analysis/scoring";
import type { CitationClassification, MetricKey } from "../analysis/types";
import { AUDIT_PLATFORMS } from "../config/platforms";
import type { AuditDb } from "../db/client";
import {
	auditBrandAnalyses,
	auditExecutionProgress,
	auditProviderCitations,
	auditProviderResults,
	auditScoringResults,
	audits,
} from "../db/schema";
import { AuditNotFoundError } from "../services/errors";
import { loadExecutionConfig } from "../services/execution-config";
import type {
	ReportCitationSource,
	ReportCompetitorComparison,
	ReportData,
	ReportDomain,
	ReportGap,
	ReportKpi,
	ReportKpiTarget,
	ReportMetric,
	ReportPlatform,
	ReportPromptResult,
	ReportReadiness,
	ReportRecommendation,
	ReportRoadmapItem,
} from "./types";

type ProviderResultRow = typeof auditProviderResults.$inferSelect;
type BrandAnalysisRow = typeof auditBrandAnalyses.$inferSelect;
type CitationRow = typeof auditProviderCitations.$inferSelect;
type ScoreRow = typeof auditScoringResults.$inferSelect;
type ProgressRow = typeof auditExecutionProgress.$inferSelect;
type ExecutionConfig = Awaited<ReturnType<typeof loadExecutionConfig>>;
type ConfiguredPlatform = ExecutionConfig["platforms"][number];
type ConfiguredPrompt = ExecutionConfig["prompts"][number];
type ConfiguredCompetitor = ExecutionConfig["competitors"][number];

const METRIC_LABELS: Readonly<Record<MetricKey, string>> = Object.freeze({
	mentionRate: "Mention rate",
	recommendationRate: "Recommendation rate",
	shareOfVoice: "Share of voice",
	citationPresence: "Citation presence",
	citationQuality: "Citation quality",
	platformVisibility: "Platform visibility",
	promptVisibility: "Prompt visibility",
});

const PLATFORM_LABELS = new Map(AUDIT_PLATFORMS.map((platform) => [platform.id, platform.label]));

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim()) {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

export function percentage(part: number, total: number): number | null {
	if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return null;
	return Math.round((part / total) * 1000) / 10;
}

export function calculateCitationShare(brandCitations: number, totalCitations: number): number | null {
	return percentage(brandCitations, totalCitations);
}

export function formatPercent(value: number | null): string {
	return value === null ? "Not available" : `${value.toFixed(1)}%`;
}

export function formatDate(value: string | Date | null | undefined): string {
	if (!value) return "Not available";
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) return "Not available";
	return new Intl.DateTimeFormat("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
		timeZone: "UTC",
	}).format(date);
}

export function safeText(value: unknown, maxLength = 500): string {
	const normalized = String(value ?? "")
		.replace(/[\u2018\u2019\u201c\u201d]/g, (character) =>
			character === "\u2018" || character === "\u2019" ? "'" : '"',
		)
		.replace(/[\u2013\u2014]/g, "-")
		.replace(/\u2026/g, "...")
		.replace(/[\uFB01\uFB02]/g, (character) => (character === "\uFB01" ? "fi" : "fl"))
		.replace(/[^\x20-\x7E]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (normalized.length <= maxLength) return normalized;
	return `${normalized.slice(0, Math.max(0, maxLength - 3)).trimEnd()}...`;
}

function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
}

function competitorLabel(name: string): string {
	return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchesCompetitor(candidate: { hostname: string; domain: string }, competitor: ConfiguredCompetitor): boolean {
	const configured = competitor.websiteHost || competitor.websiteUrlNormalized || competitor.websiteUrl;
	if (matchesDomainFamily(candidate, configured)) return true;
	const label = competitorLabel(competitor.name);
	const candidateLabel = candidate.domain.split(".")[0] ?? "";
	return label.length >= 4 && candidateLabel.length >= 4 && label === candidateLabel;
}

function citationFacts(row: CitationRow): { url: string; canonicalUrl: string; hostname: string; domain: string } {
	const url = sourceUrl(row);
	const canonical = canonicalCitationUrl(url);
	if (canonical) return { url, ...canonical };
	const fallback = citationHostFacts(row.domain || url);
	return {
		url,
		canonicalUrl: url,
		hostname: fallback.hostname,
		domain: fallback.domain || safeText(row.domain, 200),
	};
}

function classificationFor(
	row: CitationRow,
	brandHost: string,
	competitors: readonly ConfiguredCompetitor[],
): CitationClassification {
	const facts = citationFacts(row);
	if (matchesExactDomain(facts, brandHost)) return "official";
	if (competitors.some((competitor) => matchesCompetitor(facts, competitor))) return "competitor";
	return "third_party";
}

function dedupeCitationRows(rows: readonly CitationRow[]): CitationRow[] {
	const seen = new Map<string, CitationRow>();
	for (const row of rows) {
		const key = `${row.resultId}|${safeText(row.url, 2048).toLowerCase()}`;
		if (!seen.has(key)) seen.set(key, row);
	}
	return [...seen.values()];
}

function labelForPlatform(id: string): string {
	return PLATFORM_LABELS.get(id) ?? safeText(id, 80);
}

function sourceUrl(row: CitationRow): string {
	return safeText(row.url, 2048);
}

function citationSourceFor(
	row: CitationRow,
	platformId: string,
	classification: CitationClassification,
): ReportCitationSource {
	const facts = citationFacts(row);
	return {
		url: facts.url,
		canonicalUrl: facts.canonicalUrl,
		sourceUrls: [facts.url],
		domain: facts.domain || safeText(row.domain || row.url, 200),
		sourceType: classification,
		count: 1,
		platforms: platformId ? [platformId] : [],
		position: typeof row.position === "number" && row.position > 1 ? row.position : null,
	};
}

function canonicalSourceKey(source: ReportCitationSource): string {
	return source.canonicalUrl || canonicalCitationUrl(source.url)?.canonicalUrl || source.url.toLowerCase();
}

function cloneSource(source: ReportCitationSource): ReportCitationSource {
	return { ...source, platforms: [...source.platforms], sourceUrls: [...source.sourceUrls] };
}

function mergeSourceInto(current: ReportCitationSource, source: ReportCitationSource): void {
	current.count += source.count;
	for (const originalUrl of source.sourceUrls) {
		if (!current.sourceUrls.includes(originalUrl)) current.sourceUrls.push(originalUrl);
	}
	for (const platform of source.platforms) {
		if (!current.platforms.includes(platform)) current.platforms.push(platform);
	}
	if (current.position === null && source.position !== null) current.position = source.position;
}

function mergeSources(sources: ReportCitationSource[]): ReportCitationSource[] {
	const byUrl = new Map<string, ReportCitationSource>();
	for (const source of sources) {
		const key = canonicalSourceKey(source);
		const current = byUrl.get(key);
		if (!current) {
			byUrl.set(key, cloneSource(source));
			continue;
		}
		mergeSourceInto(current, source);
	}
	return [...byUrl.values()].sort((left, right) => right.count - left.count || left.domain.localeCompare(right.domain));
}

function groupDomains(sources: readonly ReportCitationSource[], totalCitations: number): ReportDomain[] {
	const byDomain = new Map<string, ReportDomain>();
	for (const source of sources) {
		const domain = source.domain;
		const current = byDomain.get(domain) ?? {
			domain,
			count: 0,
			share: null,
			classifications: [],
		};
		current.count += source.count;
		if (!current.classifications.includes(source.sourceType)) current.classifications.push(source.sourceType);
		byDomain.set(domain, current);
	}
	return [...byDomain.values()]
		.map((domain) => ({ ...domain, share: percentage(domain.count, totalCitations) }))
		.sort((left, right) => right.count - left.count || left.domain.localeCompare(right.domain));
}

function readScore(scoringRows: readonly ScoreRow[]): {
	overall: number | null;
	version: string | null;
	metrics: ReportMetric[];
} {
	const row = [...scoringRows].sort((left, right) => right.calculatedAt.getTime() - left.calculatedAt.getTime())[0];
	if (!row) return { overall: null, version: null, metrics: [] };

	const scores = asRecord(row.scoresJson);
	const overallValue = asRecord(scores.overall).score ?? scores.overall ?? scores.score;
	const metricsJson = asRecord(row.metricsJson);
	const metrics = (Object.keys(METRIC_LABELS) as MetricKey[]).map((key) => {
		const metric = asRecord(metricsJson[key]);
		return {
			key,
			label: METRIC_LABELS[key],
			score: readNumber(metric.score),
			evidence: safeText(SCORING_CONFIG_V1_PROVISIONAL.rationale[key], 220),
		};
	});

	return {
		overall: readNumber(overallValue),
		version: safeText(row.scoringVersion, 80) || null,
		metrics,
	};
}

function platformStatus(successfulRuns: number, failedRuns: number): ReportPlatform["status"] {
	if (successfulRuns > 0) return "available";
	return failedRuns > 0 ? "failed" : "missing";
}

function platformObservation(
	status: ReportPlatform["status"],
	mentionRate: number | null,
	analyzedRuns: number,
	brandCitationShare: number | null,
	totalCitations: number,
): string {
	if (status === "missing")
		return "No successful runs were recorded. Missing results are not treated as zero visibility.";
	if (status === "failed") return "Only failed runs were recorded. This platform has no reliable visibility sample.";
	return `${formatPercent(mentionRate)} brand mention rate across ${analyzedRuns} analyzed run(s); ${formatPercent(brandCitationShare)} brand citation share from ${totalCitations} recorded citation occurrence(s).`;
}

export function buildPlatformSummaries(
	config: ExecutionConfig,
	results: readonly ProviderResultRow[],
	analyses: readonly BrandAnalysisRow[],
	citations: readonly ReportCitationSource[],
): ReportPlatform[] {
	return config.platforms.map((configuredPlatform) => {
		const platformResults = results.filter((result) => result.platformId === configuredPlatform.id);
		const succeededIds = new Set(
			platformResults.filter((result) => result.status === "succeeded").map((result) => result.id),
		);
		const expectedRuns = config.prompts.length * config.limits.runsPerPrompt;
		const successfulRuns = succeededIds.size;
		const failedRuns = platformResults.filter((result) => result.status === "failed").length;
		const missingRuns = Math.max(0, expectedRuns - platformResults.length);
		const status = platformStatus(successfulRuns, failedRuns);
		const targetAnalyses = analyses.filter(
			(analysis) => analysis.subjectType === "target" && succeededIds.has(analysis.resultId ?? ""),
		);
		const brandMentions = targetAnalyses.filter((analysis) => analysis.mentioned).length;
		const mentionRate = percentage(brandMentions, targetAnalyses.length);
		const platformCitations = citations.filter((source) => source.platforms.includes(configuredPlatform.id));
		const brandCitations = platformCitations
			.filter((source) => source.sourceType === "official")
			.reduce((sum, source) => sum + source.count, 0);
		const totalCitations = platformCitations.reduce((sum, source) => sum + source.count, 0);
		const brandCitationShare = calculateCitationShare(brandCitations, totalCitations);
		const visibilityObservation = platformObservation(
			status,
			mentionRate,
			targetAnalyses.length,
			brandCitationShare,
			totalCitations,
		);

		return {
			id: configuredPlatform.id,
			label: labelForPlatform(configuredPlatform.id),
			configured: true,
			expectedRuns,
			successfulRuns,
			failedRuns,
			missingRuns,
			status,
			brandMentions: status === "available" ? brandMentions : null,
			analyzedRuns: targetAnalyses.length,
			mentionRate: status === "available" ? mentionRate : null,
			brandCitations: status === "available" ? brandCitations : null,
			brandCitationShare,
			totalCitations: status === "available" ? totalCitations : null,
			visibilityObservation,
		};
	});
}

export function buildCompetitorComparisons(
	config: ExecutionConfig,
	results: readonly ProviderResultRow[],
	analyses: readonly BrandAnalysisRow[],
	citations: readonly ReportCitationSource[],
): { competitors: ReportCompetitorComparison[]; competitorCitations: ReportData["competitorCitations"] } {
	const succeededIds = new Set(results.filter((result) => result.status === "succeeded").map((result) => result.id));
	const targetAnalyses = analyses.filter(
		(analysis) => analysis.subjectType === "target" && succeededIds.has(analysis.resultId ?? ""),
	);
	const targetMentionCount = targetAnalyses.filter((analysis) => analysis.mentioned).length;
	const totalCitationCount = citations.reduce((sum, source) => sum + source.count, 0);
	const brandCitationCount = citations
		.filter((source) => source.sourceType === "official")
		.reduce((sum, source) => sum + source.count, 0);
	const competitors = config.competitors.map((competitor) => {
		const rows = analyses.filter(
			(analysis) =>
				analysis.subjectType === "competitor" &&
				analysis.subject === competitor.name &&
				succeededIds.has(analysis.resultId ?? ""),
		);
		const mentionCount = rows.filter((row) => row.mentioned).length;
		const mentionShare = percentage(mentionCount, rows.length);
		const pages = citations.filter(
			(source) => source.sourceType === "competitor" && matchesCompetitor(citationHostFacts(source.url), competitor),
		);
		const citationCount = pages.reduce((sum, source) => sum + source.count, 0);
		return {
			comparison: {
				name: competitor.name,
				domain: safeText(competitor.websiteHost, 200),
				mentionCount,
				analyzedRuns: rows.length,
				mentionRate: mentionShare,
				recommendedCount: rows.filter((row) => row.recommended).length,
				citationCount,
				citationShare: calculateCitationShare(citationCount, totalCitationCount),
			},
			citationPages: {
				name: competitor.name,
				domain: safeText(competitor.websiteHost, 200),
				citationCount,
				citationShare: calculateCitationShare(citationCount, totalCitationCount),
				pages,
			},
		};
	});

	return {
		competitors: [
			{
				name: config.brand.name,
				domain: safeText(config.brand.websiteHost, 200),
				mentionCount: targetMentionCount,
				analyzedRuns: targetAnalyses.length,
				mentionRate: percentage(targetMentionCount, targetAnalyses.length),
				recommendedCount: targetAnalyses.filter((analysis) => analysis.recommended).length,
				citationCount: brandCitationCount,
				citationShare: calculateCitationShare(brandCitationCount, totalCitationCount),
			},
			...competitors.map((entry) => entry.comparison),
		],
		competitorCitations: competitors.map((entry) => entry.citationPages),
	};
}

function promptExecutionStatus(matching: readonly ProviderResultRow[]): ReportPromptResult["executionStatus"] {
	if (matching.some((result) => result.status === "succeeded")) return "succeeded";
	return matching.length > 0 ? "failed" : "not_run";
}

function promptObservation(
	status: ReportPromptResult["executionStatus"],
	brandMentioned: boolean | null,
	citationCount: number,
	uniqueSourceCount: number,
): string {
	if (status === "not_run") return "No result was recorded for this platform and prompt.";
	if (status === "failed") return "The recorded run did not succeed, so no visibility conclusion is drawn.";
	const mention =
		brandMentioned === null
			? "No mention analysis was recorded"
			: brandMentioned
				? "The brand was mentioned"
				: "The brand was not mentioned";
	return `${mention}; ${citationCount} citation occurrence(s) across ${uniqueSourceCount} unique cited source(s) from successful run(s).`;
}

function promptCompetitorRows(
	competitors: readonly ConfiguredCompetitor[],
	analyses: readonly BrandAnalysisRow[],
	succeededIds: ReadonlySet<string>,
): ReportPromptResult["competitors"] {
	return competitors.map((competitor) => {
		const rows = analyses.filter(
			(analysis) =>
				analysis.subjectType === "competitor" &&
				analysis.subject === competitor.name &&
				succeededIds.has(analysis.resultId ?? ""),
		);
		return {
			name: competitor.name,
			mentioned: rows.length ? rows.some((row) => row.mentioned) : null,
			recommended: rows.length ? rows.some((row) => row.recommended) : null,
		};
	});
}

function buildOnePromptResult(
	config: ExecutionConfig,
	platform: ConfiguredPlatform,
	prompt: ConfiguredPrompt,
	results: readonly ProviderResultRow[],
	analyses: readonly BrandAnalysisRow[],
	citationRows: readonly CitationRow[],
	competitors: readonly ConfiguredCompetitor[],
): ReportPromptResult {
	const matching = results.filter(
		(result) =>
			result.platformId === platform.id &&
			result.promptPosition === prompt.position &&
			safeText(result.promptText, 2048) === safeText(prompt.text, 2048),
	);
	const succeeded = matching.filter((result) => result.status === "succeeded");
	const succeededIds = new Set(succeeded.map((result) => result.id));
	const targetRows = analyses.filter(
		(analysis) => analysis.subjectType === "target" && succeededIds.has(analysis.resultId ?? ""),
	);
	const promptCitations = mergeSources(
		citationRows
			.filter((row) => succeededIds.has(row.resultId))
			.map((row) => citationSourceFor(row, platform.id, classificationFor(row, config.brand.websiteHost, competitors))),
	);
	const executionStatus = promptExecutionStatus(matching);
	const brandMentioned = targetRows.length ? targetRows.some((row) => row.mentioned) : null;
	const answer = succeeded
		.map((result) => result.responseTextRaw)
		.find((text) => typeof text === "string" && text.trim().length > 0);
	const citationOccurrences = promptCitations.reduce((sum, source) => sum + source.count, 0);
	const observation = promptObservation(executionStatus, brandMentioned, citationOccurrences, promptCitations.length);

	return {
		promptText: safeText(prompt.text, 600),
		promptPosition: prompt.position,
		platformId: platform.id,
		platformLabel: labelForPlatform(platform.id),
		executionStatus,
		runCount: matching.length,
		successfulRuns: succeeded.length,
		failedRuns: matching.length - succeeded.length,
		brandMentioned,
		competitors: promptCompetitorRows(config.competitors, analyses, succeededIds),
		citationCount: executionStatus === "succeeded" ? citationOccurrences : null,
		citedSources: executionStatus === "succeeded" ? promptCitations : [],
		answerExcerpt: executionStatus === "succeeded" && answer ? safeText(answer, 260) : null,
		observation,
	};
}

export function buildPromptResults(
	config: ExecutionConfig,
	results: readonly ProviderResultRow[],
	analyses: readonly BrandAnalysisRow[],
	citationRows: readonly CitationRow[],
): ReportPromptResult[] {
	return config.platforms.flatMap((platform) =>
		config.prompts.map((prompt) =>
			buildOnePromptResult(config, platform, prompt, results, analyses, citationRows, config.competitors),
		),
	);
}

export function buildGaps(input: {
	brandCitationShare: number | null;
	topCompetitor: ReportCompetitorComparison | null;
	brandComparison: ReportCompetitorComparison | null;
	thirdPartySources: readonly ReportCitationSource[];
	promptRows: readonly ReportPromptResult[];
	platforms: readonly ReportPlatform[];
	analyses: readonly BrandAnalysisRow[];
}): ReportGap[] {
	const gaps: ReportGap[] = [];
	const { brandCitationShare, topCompetitor, brandComparison, thirdPartySources, promptRows, platforms, analyses } =
		input;
	const competitorShare = topCompetitor?.citationShare ?? null;

	if (brandCitationShare !== null && competitorShare !== null && competitorShare > brandCitationShare) {
		gaps.push({
			title: "Brand citation share trails the leading competitor",
			evidence: `Brand share is ${formatPercent(brandCitationShare)} against ${formatPercent(competitorShare)} for ${topCompetitor?.name ?? "the leading competitor"}.`,
			opportunity:
				"Prioritize sources that already cite the leading competitor and measure whether inclusion changes the brand share at the next audit.",
		});
	}
	if (
		brandComparison?.mentionRate !== null &&
		topCompetitor?.mentionRate !== null &&
		brandComparison &&
		topCompetitor
	) {
		if (topCompetitor.mentionRate > brandComparison.mentionRate) {
			gaps.push({
				title: "Brand mention rate trails the leading competitor",
				evidence: `Brand mention rate is ${formatPercent(brandComparison.mentionRate)} against ${formatPercent(topCompetitor.mentionRate)} for ${topCompetitor.name}.`,
				opportunity:
					"Review the prompts where the competitor is mentioned and the brand is not, then define evidence-based content or listing work for those prompts.",
			});
		}
	}
	const unmentionedPrompts = promptRows.filter(
		(row) =>
			row.executionStatus === "succeeded" &&
			row.brandMentioned === false &&
			row.competitors.some((competitor) => competitor.mentioned === true),
	);
	if (unmentionedPrompts.length > 0) {
		gaps.push({
			title: "Prompt-level visibility gaps",
			evidence: `${unmentionedPrompts.length} successful prompt result(s) mention a competitor but not the brand.`,
			opportunity: "Use the appendix prompt detail to select the highest-value prompts for follow-up work.",
		});
	}
	if (thirdPartySources.length > 0) {
		const top = [...thirdPartySources].sort((left, right) => right.count - left.count)[0];
		gaps.push({
			title: "Third-party sources carry a material share of citations",
			evidence: `${top.domain} was cited ${top.count} time(s) as a third-party source.`,
			opportunity:
				"Review inclusion and data accuracy on sources that repeatedly appear in AI answers; treat this as an outreach opportunity, not proof of website quality.",
		});
	}
	const unavailable = platforms.filter((platform) => platform.status !== "available");
	if (unavailable.length > 0) {
		gaps.push({
			title: "Incomplete platform coverage",
			evidence: `${unavailable.length} configured platform(s) have no successful sample: ${unavailable.map((platform) => platform.label).join(", ")}.`,
			opportunity:
				"Complete a new authorized audit run before comparing those platforms; missing results are not zero visibility.",
		});
	}
	if (analyses.length === 0) {
		gaps.push({
			title: "No mention analyses available",
			evidence: "The audit has no persisted brand or competitor mention analyses.",
			opportunity: "Establish a complete analysis baseline before drawing content conclusions.",
		});
	}
	return gaps;
}

export function buildRecommendations(input: {
	gaps: readonly ReportGap[];
	platforms: readonly ReportPlatform[];
	brandCitationShare: number | null;
	topCompetitor: ReportCompetitorComparison | null;
	thirdPartySources: readonly ReportCitationSource[];
	scoreOverall: number | null;
}): ReportRecommendation[] {
	const recommendations: ReportRecommendation[] = [];
	const { gaps, platforms, brandCitationShare, topCompetitor, thirdPartySources, scoreOverall } = input;
	const coverageGap = gaps.find((gap) => gap.title === "Incomplete platform coverage");
	if (coverageGap) {
		recommendations.push({
			priority: "P1",
			title: "Complete the measurement baseline",
			evidence: coverageGap.evidence,
			action:
				"Run a new authorized audit for the affected platforms before treating platform gaps as performance gaps.",
			impact: "Prevents missing data from being misread as zero visibility.",
		});
	}
	if (
		brandCitationShare !== null &&
		topCompetitor?.citationShare !== null &&
		topCompetitor &&
		topCompetitor.citationShare > brandCitationShare
	) {
		recommendations.push({
			priority: "P1",
			title: "Close the citation-share gap with observed competitor sources",
			evidence: `Brand citation share is ${formatPercent(brandCitationShare)}; ${topCompetitor.name} has ${formatPercent(topCompetitor.citationShare)}.`,
			action:
				"Review the competitor source pages listed in Section 3 and prioritize inclusion or accurate brand data where a concrete listing opportunity is documented.",
			impact: "Targets sources already observed in AI answers instead of assuming a content cause.",
		});
	}
	const mentionGap = gaps.find((gap) => gap.title === "Brand mention rate trails the leading competitor");
	if (mentionGap) {
		recommendations.push({
			priority: "P1",
			title: "Improve mention visibility against the leading competitor",
			evidence: mentionGap.evidence,
			action:
				"Use the prompt-level appendix to identify where the competitor appears and the brand does not, then assign each gap a measurable follow-up.",
			impact: "Concentrates effort on observable answer-level gaps.",
		});
	}
	if (thirdPartySources.length > 0) {
		const top = [...thirdPartySources].sort((left, right) => right.count - left.count).slice(0, 3);
		recommendations.push({
			priority: "P2",
			title: "Prioritize the most frequently cited third-party sources",
			evidence: top.map((source) => `${source.domain} (${source.count})`).join(", "),
			action:
				"Verify brand listings, descriptions and factual data on these sources before considering broader outreach.",
			impact: "Focuses off-site work on sources with repeated observed citation activity.",
		});
	}
	const promptGap = gaps.find((gap) => gap.title === "Prompt-level visibility gaps");
	if (promptGap) {
		recommendations.push({
			priority: "P2",
			title: "Address prompt-level visibility gaps",
			evidence: promptGap.evidence,
			action:
				"Review the affected prompt rows in the appendix and group them by theme before deciding what content or listing work is justified.",
			impact: "Keeps recommendations tied to specific prompts and evidence.",
		});
	}
	if (scoreOverall === null || platforms.every((platform) => platform.status !== "available")) {
		recommendations.push({
			priority: "P1",
			title: "Re-run a complete audit before setting performance targets",
			evidence: "No reliable overall score or platform sample was available for this audit.",
			action: "Complete a new authorized audit and confirm scoring data is persisted.",
			impact: "Establishes a valid baseline for later comparison.",
		});
	}
	if (recommendations.length === 0) {
		recommendations.push({
			priority: "P3",
			title: "Maintain monitoring and re-measure on a fixed cadence",
			evidence: "No material gap was detected in the available audit data.",
			action: "Re-run the same frozen prompt and platform set at the next review point.",
			impact: "Preserves a consistent baseline for trend analysis.",
		});
	}
	return recommendations;
}

function buildRoadmap(recommendations: readonly ReportRecommendation[]): ReportRoadmapItem[] {
	const items: ReportRoadmapItem[] = [];
	for (const recommendation of recommendations) {
		items.push({
			window: recommendation.priority === "P1" ? "30 days" : "60 days",
			action: recommendation.action,
			owner: recommendation.priority === "P1" ? "ROAS + customer team" : "Customer team with ROAS review",
			evidence: recommendation.evidence,
		});
	}
	items.push({
		window: "60 days",
		action: "Re-measure the same platform and prompt set and compare results with the recorded baseline.",
		owner: "ROAS",
		evidence: "The report records baseline visibility metrics for comparison.",
	});
	return items;
}

function buildKpis(data: {
	overall: number | null;
	brandCitationShare: number | null;
	brandMentionRate: number | null;
	uniqueDomains: number;
	successfulRuns: number;
	expectedRuns: number;
}): ReportKpiTarget[] {
	const { overall, brandCitationShare, brandMentionRate, uniqueDomains, successfulRuns, expectedRuns } = data;
	return [
		{
			name: "Overall AI visibility score",
			baseline: overall === null ? "Not available" : `${overall.toFixed(1)} / 100`,
			proposedTarget: overall === null ? "Set a baseline after a complete run" : "Baseline +10 points (proposed)",
			note: "Proposed target only; not a guaranteed outcome.",
		},
		{
			name: "Brand citation share",
			baseline: formatPercent(brandCitationShare),
			proposedTarget:
				brandCitationShare === null
					? "Set a baseline after citations are recorded"
					: "Baseline +10 percentage points (proposed)",
			note: "Share uses recorded citation occurrences as the denominator.",
		},
		{
			name: "Brand mention rate",
			baseline: formatPercent(brandMentionRate),
			proposedTarget:
				brandMentionRate === null
					? "Set a baseline after mention analyses are recorded"
					: "Baseline +10 percentage points (proposed)",
			note: "Calculated from persisted mention analyses for successful runs.",
		},
		{
			name: "Unique cited domains",
			baseline: String(uniqueDomains),
			proposedTarget: "Maintain or increase (proposed)",
			note: "A broader source set is a proposed tracking goal, not a quality claim.",
		},
		{
			name: "Successful run coverage",
			baseline: `${successfulRuns} of ${expectedRuns}`,
			proposedTarget: `${expectedRuns} of ${expectedRuns} (proposed)`,
			note: "Missing runs are reported as unavailable, never as zero visibility.",
		},
	];
}

export async function getReportReadiness(db: AuditDb, auditId: string): Promise<ReportReadiness> {
	const [audit] = await db.select({ status: audits.status }).from(audits).where(eq(audits.id, auditId)).limit(1);
	if (!audit) throw new AuditNotFoundError();

	const [progress] = await db
		.select({ coverage: auditExecutionProgress.coverage })
		.from(auditExecutionProgress)
		.where(eq(auditExecutionProgress.auditId, auditId))
		.limit(1);
	const scoringRows = await db
		.select({ id: auditScoringResults.id })
		.from(auditScoringResults)
		.where(eq(auditScoringResults.auditId, auditId));
	const resultRows = await db
		.select({ id: auditProviderResults.id })
		.from(auditProviderResults)
		.where(eq(auditProviderResults.auditId, auditId));

	const reasons: string[] = [];
	if (audit.status !== "completed") reasons.push("The audit is not completed.");
	if (!progress) reasons.push("Execution progress was not recorded.");
	else if (progress.coverage === "incomplete") reasons.push("Provider coverage is incomplete.");
	if (scoringRows.length === 0) reasons.push("Scoring results were not persisted.");
	if (resultRows.length === 0) reasons.push("No provider results were persisted.");

	return { ready: reasons.length === 0, reasons };
}

function buildExecutiveSummary(input: {
	promptCount: number;
	platformCount: number;
	successfulRuns: number;
	expectedRuns: number;
	score: ReturnType<typeof readScore>;
	brandShare: number | null;
	brandCount: number;
	totalCitations: number;
	brandComparison: ReportCompetitorComparison | null;
	topCompetitor: ReportCompetitorComparison | null;
}): string[] {
	const {
		promptCount,
		platformCount,
		successfulRuns,
		expectedRuns,
		score,
		brandShare,
		brandCount,
		totalCitations,
		brandComparison,
		topCompetitor,
	} = input;
	return [
		`The audit covered ${promptCount} prompt(s) across ${platformCount} platform(s), with ${successfulRuns} successful run(s) from ${expectedRuns} expected run(s).`,
		score.overall === null
			? "No persisted overall score was available, so this report does not claim a visibility rating."
			: `Overall AI visibility score is ${score.overall.toFixed(1)} of 100 (${score.version ?? "scoring version unavailable"}).`,
		`Brand citation share is ${formatPercent(brandShare)} from ${brandCount} of ${totalCitations} recorded citation occurrence(s).`,
		brandComparison && brandComparison.analyzedRuns > 0
			? `Brand mention rate is ${formatPercent(brandComparison.mentionRate)} across ${brandComparison.analyzedRuns} analyzed successful run(s).`
			: "No analyzed mention data was available for the brand.",
		topCompetitor
			? `${topCompetitor.name} is the leading configured competitor by observed mention rate (${formatPercent(topCompetitor.mentionRate)}).`
			: "No competitor comparison could be calculated from the available data.",
	];
}

function buildStrengths(input: {
	brandShare: number | null;
	brandCount: number;
	brandComparison: ReportCompetitorComparison | null;
	topCompetitor: ReportCompetitorComparison | null;
	coverage: string;
}): string[] {
	const { brandShare, brandCount, brandComparison, topCompetitor, coverage } = input;
	const strengths: string[] = [];
	if (brandShare !== null && brandShare > 0)
		strengths.push(`The brand was cited in ${brandCount} recorded occurrence(s).`);
	if (
		brandComparison?.mentionRate !== null &&
		brandComparison &&
		topCompetitor &&
		brandComparison.mentionRate > (topCompetitor.mentionRate ?? 0)
	) {
		strengths.push(
			`The brand mention rate (${formatPercent(brandComparison.mentionRate)}) leads the configured competitor set.`,
		);
	}
	if (coverage === "complete") strengths.push("All configured execution runs were recorded.");
	if (strengths.length === 0)
		strengths.push("No positive visibility signal was strong enough to report from the available data.");
	return strengths;
}

function buildWeaknesses(input: {
	failedRuns: number;
	missingRuns: number;
	brandShare: number | null;
	totalCitations: number;
	thirdPartyCount: number;
	gaps: readonly ReportGap[];
}): string[] {
	const { failedRuns, missingRuns, brandShare, totalCitations, thirdPartyCount, gaps } = input;
	const weaknesses: string[] = [];
	if (missingRuns > 0 || failedRuns > 0) {
		weaknesses.push(
			`${failedRuns} failed run(s) and ${missingRuns} missing run(s) were recorded; these are data gaps, not zero visibility.`,
		);
	}
	if (brandShare !== null && brandShare === 0 && totalCitations > 0) {
		weaknesses.push("No brand-owned source was cited although citations were recorded.");
	}
	if (thirdPartyCount > 0) {
		weaknesses.push(
			`${formatPercent(percentage(thirdPartyCount, totalCitations))} of recorded citation occurrences went to third-party sources.`,
		);
	}
	if (gaps.some((gap) => gap.title === "Prompt-level visibility gaps")) {
		weaknesses.push("Some successful answers mention competitors without mentioning the brand.");
	}
	if (weaknesses.length === 0) weaknesses.push("No material weakness was detected in the recorded audit sample.");
	return weaknesses;
}

function buildOverview(input: {
	score: ReturnType<typeof readScore>;
	brandShare: number | null;
	brandCount: number;
	totalCitations: number;
	domains: readonly ReportDomain[];
	successfulRuns: number;
	expectedRuns: number;
	failedRuns: number;
	missingRuns: number;
}): ReportKpi[] {
	const {
		score,
		brandShare,
		brandCount,
		totalCitations,
		domains,
		successfulRuns,
		expectedRuns,
		failedRuns,
		missingRuns,
	} = input;
	return [
		{
			label: "Overall visibility score",
			value: score.overall === null ? "Not available" : `${score.overall.toFixed(1)} / 100`,
			note: score.version ? `Scoring model: ${score.version}` : "No scoring version recorded",
			kind: "calculated",
		},
		{
			label: "Brand citation share",
			value: formatPercent(brandShare),
			note: `${brandCount} of ${totalCitations} recorded citation occurrence(s)`,
			kind: "calculated",
		},
		{
			label: "Unique cited domains",
			value: String(domains.length),
			note: "Distinct domains across recorded citation occurrences",
			kind: "observed",
		},
		{
			label: "Successful runs",
			value: `${successfulRuns} / ${expectedRuns}`,
			note: `${failedRuns} failed, ${missingRuns} missing`,
			kind: "observed",
		},
	];
}

function buildMethodology(sources: readonly string[]): ReportData["methodology"] {
	return {
		notes: [
			"All observed findings come from persisted Product B audit configuration, provider result, analysis, citation, scoring and progress records.",
			"Citation share uses canonical URL occurrences from deduplicated provider-result and URL pairs as the denominator; the same denominator is used for the brand and every competitor.",
			"Successful runs, analyzed runs and missing runs are reported separately. Missing or failed results are never converted into zero visibility.",
			"Mention rate is calculated from brand mention analyses; citation share is calculated from recorded citation occurrences. They are reported as separate measures.",
			"Calculated metrics are derived from persisted analyses and citations. Proposed actions and targets are recommendations, not observed results.",
			"PDF generation reads the audit database only. It does not call Bright Data, run AI prompts or consume audit budget.",
		],
		limitations: [
			"The report does not crawl or evaluate website content unless verified page data is present in the audit database; Product B currently persists source URLs and classifications, not page-content quality.",
			"Citation positions were not reliably captured by the current pipeline; positions are shown only where a value above one was persisted.",
			"Unique domains and unique cited sources count distinct registrable domains and canonical URLs; occurrence counts and citation shares count every recorded citation occurrence.",
			"Competitor ownership uses configured competitor domains and matching domain labels, so regional variants of a configured competitor domain are grouped as competitor-owned.",
			"Small samples can produce unstable percentages. Read every percentage alongside the successful-run and analyzed-run counts.",
			"Missing platform results remain unknown and require a new authorized audit run before comparison.",
		],
		sources: [
			"Product B frozen execution configuration",
			"Product B provider result records",
			"Product B brand and competitor analysis records",
			"Product B citation records",
			"Product B scoring records",
			"Product B execution progress records",
			...sources.slice(0, 10).map((source) => source),
		],
	};
}

export async function buildReportData(db: AuditDb, auditId: string): Promise<ReportData> {
	const [audit] = await db.select().from(audits).where(eq(audits.id, auditId)).limit(1);
	if (!audit) throw new AuditNotFoundError();

	const config = await loadExecutionConfig(db, auditId);
	const [results, analyses, citationRows, scoringRows, progressRows] = await Promise.all([
		db
			.select()
			.from(auditProviderResults)
			.where(and(eq(auditProviderResults.auditId, auditId), eq(auditProviderResults.configId, config.configId))),
		db
			.select()
			.from(auditBrandAnalyses)
			.where(and(eq(auditBrandAnalyses.auditId, auditId), eq(auditBrandAnalyses.configId, config.configId))),
		db.select().from(auditProviderCitations).where(eq(auditProviderCitations.auditId, auditId)),
		db
			.select()
			.from(auditScoringResults)
			.where(and(eq(auditScoringResults.auditId, auditId), eq(auditScoringResults.configId, config.configId)))
			.orderBy(desc(auditScoringResults.calculatedAt)),
		db.select().from(auditExecutionProgress).where(eq(auditExecutionProgress.auditId, auditId)).limit(1),
	]);

	const progress: ProgressRow | undefined = progressRows[0];
	const resultById = new Map(results.map((result) => [result.id, result]));
	const dedupedRows = dedupeCitationRows(citationRows);
	const citationSources = dedupedRows.map((row) => {
		const result = resultById.get(row.resultId);
		const classification = classificationFor(row, config.brand.websiteHost, config.competitors);
		return citationSourceFor(row, result?.platformId ?? "", classification);
	});
	const mergedSources = mergeSources(citationSources);
	const domains = groupDomains(
		mergedSources,
		mergedSources.reduce((sum, source) => sum + source.count, 0),
	);
	const officialSources = mergedSources.filter((source) => source.sourceType === "official");
	const competitorOwned = mergedSources.filter((source) => source.sourceType === "competitor");
	const thirdParty = mergedSources.filter((source) => source.sourceType === "third_party");
	const totalCitations = mergedSources.reduce((sum, source) => sum + source.count, 0);
	const brandCount = officialSources.reduce((sum, source) => sum + source.count, 0);
	const competitorCount = competitorOwned.reduce((sum, source) => sum + source.count, 0);
	const thirdPartyCount = thirdParty.reduce((sum, source) => sum + source.count, 0);
	const brandShare = calculateCitationShare(brandCount, totalCitations);
	const score = readScore(scoringRows);
	const platforms = buildPlatformSummaries(config, results, analyses, mergedSources);
	const comparison = buildCompetitorComparisons(config, results, analyses, mergedSources);
	const brandComparison = comparison.competitors[0] ?? null;
	const competitors = comparison.competitors.slice(1);
	const topCompetitor =
		[...competitors]
			.filter((competitor) => competitor.analyzedRuns > 0)
			.sort((left, right) => {
				const leftRate = left.mentionRate ?? -1;
				const rightRate = right.mentionRate ?? -1;
				return rightRate - leftRate || (right.citationShare ?? -1) - (left.citationShare ?? -1);
			})[0] ?? null;
	const promptRows = buildPromptResults(config, results, analyses, dedupedRows);
	const gaps = buildGaps({
		brandCitationShare: brandShare,
		topCompetitor,
		brandComparison,
		thirdPartySources: thirdParty,
		promptRows,
		platforms,
		analyses,
	});
	const recommendations = buildRecommendations({
		gaps,
		platforms,
		brandCitationShare: brandShare,
		topCompetitor,
		thirdPartySources: thirdParty,
		scoreOverall: score.overall,
	});
	const expectedRuns = config.prompts.length * config.platforms.length * config.limits.runsPerPrompt;
	const successfulRuns = results.filter((result) => result.status === "succeeded").length;
	const failedRuns = results.filter((result) => result.status === "failed").length;
	const missingRuns = Math.max(0, expectedRuns - results.length);
	const coverage = safeText(progress?.coverage ?? "incomplete", 40);
	const readiness = await getReportReadiness(db, auditId);
	const reportingEnd = progress?.finishedAt ?? progress?.updatedAt ?? audit.updatedAt;
	const reportingStart = progress?.startedAt ?? audit.submittedAt ?? audit.createdAt;

	const executiveSummary = buildExecutiveSummary({
		promptCount: config.prompts.length,
		platformCount: config.platforms.length,
		successfulRuns,
		expectedRuns,
		score,
		brandShare,
		brandCount,
		totalCitations,
		brandComparison,
		topCompetitor,
	});
	const strengths = buildStrengths({ brandShare, brandCount, brandComparison, topCompetitor, coverage });
	const weaknesses = buildWeaknesses({ failedRuns, missingRuns, brandShare, totalCitations, thirdPartyCount, gaps });
	const overview = buildOverview({
		score,
		brandShare,
		brandCount,
		totalCitations,
		domains,
		successfulRuns,
		expectedRuns,
		failedRuns,
		missingRuns,
	});
	const sourceReferences = mergedSources
		.slice(0, 10)
		.flatMap((source) => source.sourceUrls.slice(0, 3).map((url) => `${source.domain}: ${url}`));
	const methodology = buildMethodology(sourceReferences);

	return {
		meta: {
			title: "AI Visibility Analysis",
			brandName: safeText(config.brand.name, 160),
			brandWebsite: safeText(config.brand.websiteUrl, 400),
			targetCountry: safeText(config.brand.countryCode || config.brand.category, 120) || "Not specified",
			category: safeText(config.brand.category, 160),
			brandProfile: {
				description: safeText(config.brand.profile.description, 600),
				products: config.brand.profile.products.map((product) => safeText(product, 120)).slice(0, 12),
				services: config.brand.profile.services.map((service) => safeText(service, 120)).slice(0, 12),
			},
			reportDate: formatDate(new Date()),
			reportingPeriodStart: formatDate(reportingStart),
			reportingPeriodEnd: formatDate(reportingEnd),
			reference: safeText(audit.publicId, 100),
			competitors: config.competitors.map((competitor) => safeText(competitor.name, 160)),
			platforms: config.platforms.map((platform) => labelForPlatform(platform.id)),
			prompts: config.prompts.map((prompt) => safeText(prompt.text, 600)),
			expectedRuns,
			successfulRuns,
			failedRuns,
			missingRuns,
			coverage,
		},
		score,
		overview,
		executive: {
			summary: executiveSummary,
			strengths,
			weaknesses,
			recommendations: recommendations.slice(0, 3).map((recommendation) => recommendation.title),
		},
		citations: {
			total: totalCitations,
			uniqueDomains: domains.length,
			brandCount,
			brandShare,
			competitorCount,
			competitorShare: calculateCitationShare(competitorCount, totalCitations),
			thirdPartyCount,
			thirdPartyShare: calculateCitationShare(thirdPartyCount, totalCitations),
			domains,
			sources: mergedSources,
			brandOwned: officialSources,
			competitorOwned,
			thirdParty,
		},
		platforms,
		competitors: comparison.competitors,
		competitorCitations: comparison.competitorCitations,
		prompts: promptRows,
		gaps,
		recommendations,
		roadmap: buildRoadmap(recommendations),
		kpis: buildKpis({
			overall: score.overall,
			brandCitationShare: brandShare,
			brandMentionRate: brandComparison?.mentionRate ?? null,
			uniqueDomains: domains.length,
			successfulRuns,
			expectedRuns,
		}),
		methodology,
		readiness,
	};
}

export function isReportUrl(value: string): boolean {
	return isHttpUrl(value);
}
