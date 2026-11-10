import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireBrandReader } from "@/server/brand-reader.server";
import { lookbackSchema } from "@/lib/lookback";
import { getCountriesWithRuns } from "@/lib/rollup-read";
import { resolveBrandWindow } from "@/server/brand-window";
import { resolveRequestedLocation } from "@/server/country-filter";
import { resolveFilteredPrompts } from "@/server/prompt-resolution";

export const getMarketCoverageFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string(),
			market: z.string(),
			lookback: lookbackSchema.default("1m"),
			model: z.string().optional(),
			tags: z.string().optional(),
			search: z.string().optional(),
			timezone: z.string().default("UTC"),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandReader(data.brandId);
		const country = await resolveRequestedLocation(data.brandId, { market: data.market });
		if (!Array.isArray(country)) return { configured: [], withRuns: [] };
		const { timezone, fromDateStr, toDateStr } = await resolveBrandWindow(data.brandId, data.lookback, data.timezone, {
			country,
		});
		const narrowed = Boolean(data.tags?.trim() || data.search?.trim());
		const promptIds = narrowed
			? (await resolveFilteredPrompts(data.brandId, { tags: data.tags, search: data.search })).map(
					(prompt) => prompt.id,
				)
			: undefined;
		const withRuns = await getCountriesWithRuns({
			brandId: data.brandId,
			from: fromDateStr,
			to: toDateStr,
			timezone,
			model: data.model,
			country,
			promptIds,
		});
		return { configured: [...country], withRuns };
	});
