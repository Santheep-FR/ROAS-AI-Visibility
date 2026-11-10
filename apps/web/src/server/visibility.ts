/** Server functions for visibility and chart data. */
import { createServerFn } from "@tanstack/react-start";
import { db } from "@workspace/lib/db/db";
import { brands, competitors } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireBrandReader } from "@/server/brand-reader.server";
import { type ProcessedBatchChartDataPoint, toBatchChartData } from "@/lib/chart-utils";
import { type LookbackPeriod, lookbackSchema } from "@/lib/lookback";
import { getPerPromptDailyCompetitors, getPerPromptDailyRuns } from "@/lib/rollup-read";
import { getBrandVisibility } from "@/server/analytics-core";
import { resolveBrandWindow } from "@/server/brand-window";
import { resolveRequestedLocation } from "@/server/country-filter";
import { resolveFilteredPrompts } from "@/server/prompt-resolution";

export interface BatchChartDataResponse {
	chartData: ProcessedBatchChartDataPoint[];
	brand: {
		id: string;
		name: string;
	};
	competitors: Array<{
		id: string;
		name: string;
	}>;
	dateRange: {
		fromDate: string;
		toDate: string;
	};
}

interface VisibilityTimeSeriesPoint {
	date: string;
	visibility: number | null;
}

/** Whole-number percentage. Null when no run was plotted, which is not a visibility of 0%. */
export function heroVisibilityPercent(ratio: number | null): number | null {
	return ratio === null ? null : Math.round(ratio * 100);
}

export interface FilteredVisibilityResponse {
	/** Whole-number percentage, or null when nothing was plotted. */
	currentVisibility: number | null;
	totalRuns: number;
	totalPrompts: number;
	totalCitations: number;
	visibilityTimeSeries: VisibilityTimeSeriesPoint[];
	lookback: LookbackPeriod;
}

export const getBatchChartDataFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string(),
			lookback: lookbackSchema.default("1m"),
			model: z.string().optional(),
			country: z.string().optional(),
			market: z.string().optional(),
			tags: z.string().optional(),
			search: z.string().optional(),
			timezone: z.string().default("UTC"),
		}),
	)
	.handler(async ({ data }): Promise<BatchChartDataResponse> => {
		await requireBrandReader(data.brandId);

		const country = await resolveRequestedLocation(data.brandId, data);
		const { timezone, fromDateStr, toDateStr } = await resolveBrandWindow(data.brandId, data.lookback, data.timezone, {
			country,
		});

		// Resolve the in-scope prompts server-side from the filter criteria so
		// the client never ships the full prompt-id list (issue #68).
		const resolvedPrompts = await resolveFilteredPrompts(data.brandId, {
			tags: data.tags,
			search: data.search,
		});
		const promptIds = resolvedPrompts.map((p) => p.id);

		const [brandResult, competitorsResult] = await Promise.all([
			db.select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.id, data.brandId)).limit(1),
			db
				.select({ id: competitors.id, name: competitors.name })
				.from(competitors)
				.where(eq(competitors.brandId, data.brandId)),
		]);

		if (brandResult.length === 0) {
			throw new Error("Brand not found");
		}

		const brand = brandResult[0];

		// No prompts match the current filters — return an empty-but-valid
		// payload rather than erroring (the page renders an empty state).
		if (promptIds.length === 0) {
			return {
				chartData: [],
				brand: { id: brand.id, name: brand.name },
				competitors: competitorsResult,
				dateRange: { fromDate: fromDateStr, toDate: toDateStr },
			};
		}

		const scope = {
			brandId: data.brandId,
			from: fromDateStr,
			to: toDateStr,
			timezone,
			promptIds,
			model: data.model,
			country,
		};
		const [runs, competitorRuns] = await Promise.all([
			getPerPromptDailyRuns(scope),
			getPerPromptDailyCompetitors(scope),
		]);

		return {
			chartData: toBatchChartData(runs, competitorRuns),
			brand: { id: brand.id, name: brand.name },
			competitors: competitorsResult,
			dateRange: {
				fromDate: fromDateStr,
				toDate: toDateStr,
			},
		};
	});

export const getFilteredVisibilityFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string(),
			lookback: lookbackSchema.default("1m"),
			model: z.string().optional(),
			country: z.string().optional(),
			market: z.string().optional(),
			tags: z.string().optional(),
			search: z.string().optional(),
			timezone: z.string().default("UTC"),
		}),
	)
	.handler(async ({ data }): Promise<FilteredVisibilityResponse> => {
		await requireBrandReader(data.brandId);

		const country = await resolveRequestedLocation(data.brandId, data);
		const lookback = data.lookback;
		// Shares the chart's window so the visibility bar can't disagree with it.
		const { timezone, fromDateStr, toDateStr } = await resolveBrandWindow(data.brandId, lookback, data.timezone, {
			country,
		});

		const result = await getBrandVisibility(
			data.brandId,
			{ from: fromDateStr, to: toDateStr, timezone },
			{ model: data.model, tags: data.tags, search: data.search, country },
		);

		return {
			currentVisibility: heroVisibilityPercent(result.currentVisibility),
			totalRuns: result.totalRuns,
			totalPrompts: result.totalPrompts,
			totalCitations: result.totalCitations,
			visibilityTimeSeries: result.series.map((point) => ({
				...point,
				visibility: heroVisibilityPercent(point.visibility),
			})),
			lookback,
		};
	});
