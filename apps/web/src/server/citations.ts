/** Server functions for citation data. */
import { createServerFn } from "@tanstack/react-start";
import {
	CITATION_CATEGORIES,
	CITATION_PAGE_TYPES,
	type CitationCategory,
	type CitationPageType,
	cleanAndValidateDomain,
	emptyCategoryCounts,
	emptyPageTypeCounts,
	extractDomain,
	toRoundedPercentages,
} from "@workspace/lib/citations/domain-categories";
import { categorizeDomain as categorizeDomainShared } from "@workspace/lib/citations/domain-lists";
import {
	type ResolvedPageClass,
	resolveOwnedPageClass,
	resolvePageClass,
} from "@workspace/lib/citations/page-classification";
import type { CitationUrl } from "@workspace/lib/citations/rollup";
import { db } from "@workspace/lib/db/db";
import { citations, promptRuns, prompts, runExtractions, SYSTEM_TAGS } from "@workspace/lib/db/schema";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { countryFilter } from "@/lib/analytics-sql";
import { applyPerPromptKeyedLVCF } from "@/lib/chart-utils";
import type { CitationFlowRow } from "@/lib/citation-flow";
import {
	type CitationClassTotalRow,
	type CitationDomainStatsRow,
	type CitationSummary,
	type CitationUrlListRow,
	getCitationDomainPage,
	getCitationFlowRows,
	getCitationSummary,
	getCitationUrlPage,
} from "@/lib/citation-read";
import {
	buildGoogleModule,
	emptyGoogleModule,
	type GoogleModule,
	googleModuleTotals,
	pageGoogleList,
} from "@/lib/google-module";
import { locationSeriesKey } from "@/lib/location-series";
import { lookbackSchema } from "@/lib/lookback";
import {
	getPerPromptCitationDomains,
	getPerPromptDailyCitationClasses,
	getPerPromptGooglePages,
	type PerPromptCitationDomainRow,
	type PerPromptDailyCitationClassRow,
} from "@/lib/rollup-read";
import { isRedditDomain, type Subreddit, summarizeSubreddits } from "@/lib/subreddits";
import { requireBrandReader } from "@/server/brand-reader.server";
import { resolveCitationScope } from "@/server/citation-scope";

type WhatsChangedUrl = { url: string; domain: string; count: number; promptCount: number; category: CitationCategory };

interface WhatsChanged {
	newUrls: WhatsChangedUrl[];
	droppedUrls: {
		url: string;
		domain: string;
		previousCount: number;
		currentCount: number;
		category: CitationCategory;
	}[];
	newDomains: { domain: string; count: number; category: CitationCategory }[];
	droppedDomains: { domain: string; previousCount: number; category: CitationCategory }[];
}

interface CitationsResult {
	totalCitations: number;
	uniqueDomains: number;
	categoryCounts: Record<CitationCategory, number>;
	pageTypeDistribution: { pageType: CitationPageType; count: number }[];
	googleModule: GoogleModule;
	subreddits: Subreddit[];
	availableTags: string[];
	citationTimeSeries: ({ date: string } & Record<CitationCategory, number>)[];
	pageTypeTimeSeries: ({ date: string } & Record<CitationPageType, number>)[];
	competitors: { id: string; name: string; domains: string[] }[];
	competitorOnlyPrompts: { id: string; value: string; competitorCitationCount: number; uniqueCompetitors: number }[];
	whatsChanged: WhatsChanged;
	/** How many days the window spans, which "all" only settles on the server. */
	days: number;
}

/** A URL or domain needs this many citations before it counts as a real change. */
const MIN_COUNT_FOR_WHATS_CHANGED = 2;

const WHATS_CHANGED_LIMIT = 10;

const MAX_LIST_PAGE_SIZE = 50;

/**
 * Per-day percentage trends over the window, smoothed per prompt so a
 * staggered cadence doesn't read as a gap.
 */
function buildClassTimeSeries<K extends string>(args: {
	rows: PerPromptDailyCitationClassRow[];
	keyFor: (resolved: ResolvedPageClass) => K;
	dateRange: string[];
	cadenceHours: number | null | undefined;
	allKeys: readonly K[];
	emptyCounts: () => Record<K, number>;
}): ({ date: string } & Record<K, number>)[] {
	const keyedRows = args.rows.flatMap((row) => {
		const resolved = resolveOwnedPageClass(row);
		if (!resolved) return [];
		return [
			{
				prompt_id: locationSeriesKey(row.prompt_id, row.country),
				date: String(row.date),
				key: args.keyFor(resolved),
				count: Number(row.count),
			},
		];
	});

	const smoothed = applyPerPromptKeyedLVCF(keyedRows, args.dateRange, args.cadenceHours, args.allKeys);
	return args.dateRange.map((date) => {
		const counts = smoothed.get(date);
		return { date, ...(counts ? (toRoundedPercentages(counts) as Record<K, number>) : args.emptyCounts()) };
	});
}

function buildWhatsChanged(
	summary: CitationSummary,
	brandDomains: Set<string>,
	competitorDomains: Set<string>,
	categorizeDomain: (domain: string) => CitationCategory,
): WhatsChanged {
	return {
		newUrls: summary.newUrls.map((url) => ({
			url: url.url,
			domain: url.domain,
			count: url.count,
			promptCount: url.prompt_count,
			category: url.category as CitationCategory,
		})),
		droppedUrls: summary.droppedUrls.flatMap((page) => {
			const resolved = resolvePageClass(page, brandDomains, competitorDomains);
			if (!resolved) return [];
			return [
				{
					url: page.url,
					domain: page.domain,
					previousCount: page.previous_count,
					currentCount: page.current_count,
					category: resolved.category,
				},
			];
		}),
		newDomains: summary.newDomains.map((domain) => ({
			domain: domain.domain,
			count: domain.count,
			category: (domain.category ?? categorizeDomain(domain.domain)) as CitationCategory,
		})),
		droppedDomains: summary.droppedDomains.map((domain) => ({
			domain: domain.domain,
			previousCount: domain.previous_count,
			category: categorizeDomain(domain.domain),
		})),
	};
}

function tallyClasses(rows: CitationClassTotalRow[]) {
	const categoryCounts = emptyCategoryCounts();
	const pageTypeCounts = emptyPageTypeCounts();
	let totalCitations = 0;
	for (const row of rows) {
		categoryCounts[row.category as CitationCategory] += row.count;
		pageTypeCounts[row.page_type as CitationPageType] += row.count;
		totalCitations += row.count;
	}
	return {
		categoryCounts,
		totalCitations,
		pageTypeDistribution: CITATION_PAGE_TYPES.map((pageType) => ({ pageType, count: pageTypeCounts[pageType] })).filter(
			(entry) => entry.count > 0,
		),
	};
}

/**
 * Prompts whose answers cite competitors but never the brand — the clearest
 * "you are missing from this conversation" signal the citation data carries.
 */
function buildCompetitorOnlyPrompts(args: {
	pages: PerPromptCitationDomainRow[];
	competitorsList: { id: string; domains: string[] }[];
	promptValue: (promptId: string) => string | undefined;
	categorizeDomain: (domain: string) => CitationCategory;
}): CitationsResult["competitorOnlyPrompts"] {
	const competitorByDomain = args.competitorsList
		.flatMap((competitor) => competitor.domains.map((domain) => ({ domain: extractDomain(domain), id: competitor.id })))
		.filter((entry) => entry.domain);

	const competitorFor = (citationDomain: string): string | undefined => {
		const normalized = extractDomain(citationDomain);
		return competitorByDomain.find((entry) => normalized === entry.domain || normalized.endsWith(`.${entry.domain}`))
			?.id;
	};

	const byPrompt = new Map<string, { hasBrand: boolean; hasCompetitor: boolean; count: number; ids: Set<string> }>();
	for (const row of args.pages) {
		const category = args.categorizeDomain(row.domain);
		let entry = byPrompt.get(row.prompt_id);
		if (!entry) {
			entry = { hasBrand: false, hasCompetitor: false, count: 0, ids: new Set() };
			byPrompt.set(row.prompt_id, entry);
		}
		if (category === "brand") entry.hasBrand = true;
		if (category !== "competitor") continue;
		entry.hasCompetitor = true;
		entry.count += Number(row.count);
		const competitorId = competitorFor(row.domain);
		if (competitorId) entry.ids.add(competitorId);
	}

	return [...byPrompt.entries()]
		.filter(([, entry]) => entry.hasCompetitor && !entry.hasBrand)
		.map(([promptId, entry]) => ({
			id: promptId,
			value: args.promptValue(promptId),
			competitorCitationCount: entry.count,
			uniqueCompetitors: entry.ids.size,
		}))
		.filter((prompt): prompt is CitationsResult["competitorOnlyPrompts"][number] => prompt.value !== undefined)
		.sort((a, b) => b.competitorCitationCount - a.competitorCitationCount);
}

export const citationFiltersSchema = z.object({
	brandId: z.string(),
	lookback: lookbackSchema.default("1w"),
	tags: z.string().optional(),
	model: z.string().optional(),
	country: z.string().optional(),
	market: z.string().optional(),
});

export type CitationFilters = z.infer<typeof citationFiltersSchema>;

/**
 * The response shape when no prompt matches the tag filter. Built here rather
 * than inline so it cannot drift from the populated response beside it.
 */
function emptyCitationsResult(
	availableTags: string[],
	competitorSummary: CitationsResult["competitors"],
	days: number,
): CitationsResult {
	return {
		days,
		totalCitations: 0,
		uniqueDomains: 0,
		categoryCounts: emptyCategoryCounts(),
		pageTypeDistribution: [],
		googleModule: emptyGoogleModule(),
		subreddits: [],
		availableTags,
		citationTimeSeries: [],
		pageTypeTimeSeries: [],
		competitors: competitorSummary,
		competitorOnlyPrompts: [],
		whatsChanged: { newUrls: [], droppedUrls: [], newDomains: [], droppedDomains: [] },
	};
}

export const getCitationsFn = createServerFn({ method: "GET" })
	.validator(citationFiltersSchema)
	.handler(async ({ data }): Promise<CitationsResult> => {
		await requireBrandReader(data.brandId);
		const resolved = await resolveCitationScope(data);
		const { brand, competitorsList, allPrompts, brandDomains, competitorDomains, owned, scope, previousScope } =
			resolved;

		const userTags = new Set(allPrompts.flatMap((prompt) => prompt.tags || []));
		const availableTags = [
			SYSTEM_TAGS.BRANDED,
			SYSTEM_TAGS.UNBRANDED,
			...[...userTags]
				.filter((tag) => tag.toLowerCase() !== SYSTEM_TAGS.BRANDED && tag.toLowerCase() !== SYSTEM_TAGS.UNBRANDED)
				.sort(),
		];
		const competitorSummary = competitorsList.map((c) => ({ id: c.id, name: c.name, domains: c.domains }));
		if (scope.promptIds.length === 0) return emptyCitationsResult(availableTags, competitorSummary, resolved.days);

		const [summary, perPromptDailyClasses, googlePages, promptDomains] = await Promise.all([
			getCitationSummary(scope, previousScope, owned, {
				minCount: MIN_COUNT_FOR_WHATS_CHANGED,
				limit: WHATS_CHANGED_LIMIT,
			}),
			getPerPromptDailyCitationClasses(scope, owned),
			getPerPromptGooglePages(scope),
			getPerPromptCitationDomains(scope),
		]);

		const categorizeDomain = (domain: string): CitationCategory =>
			categorizeDomainShared(domain, brandDomains, competitorDomains);
		const { categoryCounts, totalCitations, pageTypeDistribution } = tallyClasses(summary.classes);
		const whatsChanged = buildWhatsChanged(summary, brandDomains, competitorDomains, categorizeDomain);

		// Google AI Mode module: Shopping products (brand vs competitor) + search
		// queries, each tied to the prompts that triggered them.
		const promptsById = new Map(allPrompts.map((prompt) => [prompt.id, prompt]));
		const promptValue = (id: string) => promptsById.get(id)?.value;
		const googleModule = googleModuleTotals(
			buildGoogleModule(
				googlePages,
				brand?.name ?? "",
				competitorsList.map((c) => ({ id: c.id, name: c.name })),
				promptValue,
			),
		);

		const timeSeriesArgs = {
			rows: perPromptDailyClasses,
			dateRange: resolved.dateRange,
			cadenceHours: brand?.delayOverrideHours,
		};
		const citationTimeSeries = buildClassTimeSeries({
			...timeSeriesArgs,
			keyFor: (resolvedClass) => resolvedClass.category,
			allKeys: CITATION_CATEGORIES,
			emptyCounts: emptyCategoryCounts,
		});
		const pageTypeTimeSeries = buildClassTimeSeries({
			...timeSeriesArgs,
			keyFor: (resolvedClass) => resolvedClass.pageType,
			allKeys: CITATION_PAGE_TYPES,
			emptyCounts: emptyPageTypeCounts,
		});

		return {
			days: resolved.days,
			totalCitations,
			uniqueDomains: summary.uniqueDomains,
			categoryCounts,
			pageTypeDistribution,
			googleModule,
			subreddits: summarizeSubreddits(
				summary.redditPages.map((page) => ({
					url: page.url,
					title: page.title ?? undefined,
					count: page.count,
					isNew: page.is_new,
				})),
				whatsChanged.droppedUrls.filter((url) => isRedditDomain(url.domain)).map((url) => url.url),
			),
			availableTags,
			citationTimeSeries,
			pageTypeTimeSeries,
			competitors: competitorSummary,
			competitorOnlyPrompts: buildCompetitorOnlyPrompts({
				pages: promptDomains,
				competitorsList,
				promptValue,
				categorizeDomain,
			}),
			whatsChanged,
		};
	});

const listPageSchema = {
	search: z.string().max(200).optional(),
	category: z.string().optional(),
	page: z.number().int().min(0).default(0),
	pageSize: z.number().int().min(1).max(MAX_LIST_PAGE_SIZE).default(20),
};

export type CitationUrlListItem = CitationUrl & { promptCount: number; isNew: boolean };

export const getCitationUrlsFn = createServerFn({ method: "GET" })
	.validator(citationFiltersSchema.extend({ ...listPageSchema, pageType: z.string().optional() }))
	.handler(async ({ data }): Promise<{ items: CitationUrlListItem[]; total: number }> => {
		await requireBrandReader(data.brandId);
		const { scope, previousScope, owned } = await resolveCitationScope(data);
		if (scope.promptIds.length === 0) return { items: [], total: 0 };

		const { rows, total } = await getCitationUrlPage(
			scope,
			previousScope,
			owned,
			{ search: data.search, category: data.category, pageType: data.pageType },
			data.pageSize,
			data.page * data.pageSize,
		);
		return { items: rows.map(toUrlListItem), total };
	});

function toUrlListItem(row: CitationUrlListRow): CitationUrlListItem {
	return {
		url: row.url,
		title: row.title ?? undefined,
		domain: row.domain,
		count: row.count,
		category: row.category as CitationCategory,
		pageType: row.page_type as CitationPageType,
		avgPosition: row.avg_position,
		promptCount: row.prompt_count,
		isNew: row.is_new,
	};
}

export interface CitationDomainListItem {
	domain: string;
	count: number;
	category: CitationCategory;
	exampleTitle?: string;
	previousCount: number;
	changePercent: number | null;
}

export const getCitationDomainsFn = createServerFn({ method: "GET" })
	.validator(citationFiltersSchema.extend(listPageSchema))
	.handler(async ({ data }): Promise<{ items: CitationDomainListItem[]; total: number }> => {
		await requireBrandReader(data.brandId);
		const { scope, previousScope, owned } = await resolveCitationScope(data);
		if (scope.promptIds.length === 0) return { items: [], total: 0 };

		const { rows, total } = await getCitationDomainPage(
			scope,
			previousScope,
			owned,
			{ search: data.search, category: data.category },
			data.pageSize,
			data.page * data.pageSize,
		);
		return { items: rows.map(toDomainListItem), total };
	});

function toDomainListItem(row: CitationDomainStatsRow): CitationDomainListItem {
	return {
		domain: row.domain,
		count: row.count,
		category: (row.category ?? "other") as CitationCategory,
		exampleTitle: row.example_title ?? undefined,
		previousCount: row.previous_count,
		changePercent:
			row.previous_count > 0 ? Math.round(((row.count - row.previous_count) / row.previous_count) * 100) : null,
	};
}

export const getGoogleShoppingFn = createServerFn({ method: "GET" })
	.validator(
		citationFiltersSchema.extend({
			list: z.enum(["products", "queries"]),
			attribution: z.enum(["all", "brand", "competitor", "other"]).default("all"),
			page: listPageSchema.page,
			pageSize: listPageSchema.pageSize,
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandReader(data.brandId);
		const { scope, brand, competitorsList, allPrompts } = await resolveCitationScope(data);
		const promptsById = new Map(allPrompts.map((prompt) => [prompt.id, prompt.value]));
		const googleModule = buildGoogleModule(
			scope.promptIds.length > 0 ? await getPerPromptGooglePages(scope) : [],
			brand?.name ?? "",
			competitorsList.map((c) => ({ id: c.id, name: c.name })),
			(id) => promptsById.get(id),
		);
		const list =
			data.list === "products" ? { kind: "products" as const, filter: data.attribution } : { kind: "queries" as const };
		return pageGoogleList(googleModule, list, data.page * data.pageSize, data.pageSize);
	});

export const getCitationFlowFn = createServerFn({ method: "GET" })
	.validator(citationFiltersSchema.extend({ domain: z.string().min(1).max(253) }))
	.handler(async ({ data }): Promise<CitationFlowRow[]> => {
		await requireBrandReader(data.brandId);
		const domain = cleanAndValidateDomain(data.domain);
		const { scope } = await resolveCitationScope(data);
		if (scope.promptIds.length === 0 || !domain) return [];
		return getCitationFlowRows(scope, domain);
	});

// ============================================================================
// Our Pages — Question-level citation intelligence
// ============================================================================

export const getOurPageAnalysisFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string(),
			url: z.string().url(),
			lookback: lookbackSchema.default("1w"),
			tags: z.string().optional(),
			model: z.string().optional(),
			country: z.string().optional(),
			market: z.string().optional(),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandReader(data.brandId);

		const { scope } = await resolveCitationScope(data);

		const emptyAnalysis = {
			url: data.url,
			totalCitations: 0,
			totalQuestions: 0,
			questions: [] as { question: string; promptId: string; citations: number; models: string[] }[],
			models: [] as { model: string; citations: number; percentage: number; uniqueQuestions: number }[],
			evidence: [] as {
				citationId: string;
				question: string;
				model: string;
				provider: string | null;
				url: string;
				title: string | null;
				citationIndex: number;
				createdAt: Date;
				runCreatedAt: Date;
				responseText: string | null;
				rawOutput: string | null;
				runId: string;
			}[],
		};
		if (scope.promptIds.length === 0) return emptyAnalysis;

		const rows = await db
			.select({
				citationId: citations.id,
				url: citations.url,
				title: citations.title,
				citationIndex: citations.citationIndex,
				model: citations.model,
				createdAt: citations.createdAt,
				runCreatedAt: promptRuns.createdAt,
				promptId: prompts.id,
				question: prompts.value,
				runId: promptRuns.id,
				provider: promptRuns.provider,
				rawOutput: promptRuns.rawOutput,
				responseText: runExtractions.textContent,
			})
			.from(citations)
			.innerJoin(promptRuns, eq(citations.promptRunId, promptRuns.id))
			.innerJoin(prompts, eq(citations.promptId, prompts.id))
			.leftJoin(runExtractions, eq(promptRuns.id, runExtractions.runId))
			.where(
				sql`${and(
					eq(citations.brandId, data.brandId),
					eq(citations.url, data.url),
					inArray(citations.promptId, scope.promptIds),
					gte(citations.createdAt, new Date(`${scope.from}T00:00:00Z`)),
					lte(citations.createdAt, new Date(`${scope.to}T23:59:59Z`)),
					...(scope.model ? [eq(citations.model, scope.model)] : []),
				)} ${countryFilter(scope.country, "prompt_runs")}`,
			)
			.orderBy(citations.createdAt);

		const questions = new Map<
			string,
			{
				question: string;
				promptId: string;
				citations: number;
				models: Set<string>;
			}
		>();

		const models = new Map<
			string,
			{
				citations: number;
				questions: Set<string>;
			}
		>();

		for (const row of rows) {
			const question = questions.get(row.promptId) ?? {
				question: row.question,
				promptId: row.promptId,
				citations: 0,
				models: new Set<string>(),
			};

			question.citations++;
			question.models.add(row.model);
			questions.set(row.promptId, question);

			const model = models.get(row.model) ?? {
				citations: 0,
				questions: new Set<string>(),
			};

			model.citations++;
			model.questions.add(row.promptId);
			models.set(row.model, model);
		}

		return {
			url: data.url,
			totalCitations: rows.length,
			totalQuestions: questions.size,
			questions: [...questions.values()].map((question) => ({
				...question,
				models: [...question.models],
			})),
			models: [...models.entries()].map(([model, value]) => ({
				model,
				citations: value.citations,
				percentage: rows.length ? Math.round((value.citations / rows.length) * 100) : 0,
				uniqueQuestions: value.questions.size,
			})),
			evidence: rows.map((row) => ({
				citationId: row.citationId,
				question: row.question,
				model: row.model,
				provider: row.provider,
				url: row.url,
				title: row.title,
				citationIndex: row.citationIndex,
				createdAt: row.createdAt,
				runCreatedAt: row.runCreatedAt,
				responseText: row.responseText,
				rawOutput: row.rawOutput == null ? null : JSON.stringify(row.rawOutput),
				runId: row.runId,
			})),
		};
	});
