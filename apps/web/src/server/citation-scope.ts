import { extractDomain } from "@workspace/lib/citations/domain-categories";
import { db } from "@workspace/lib/db/db";
import { brands, competitors, prompts, SYSTEM_TAGS } from "@workspace/lib/db/schema";
import { getEffectiveBrandedStatus } from "@workspace/lib/tag-utils";
import { and, eq } from "drizzle-orm";
import { citationDateWindow } from "@/lib/chart-utils";
import type { OwnedDomains } from "@/lib/citation-read";
import type { LookbackPeriod } from "@/lib/lookback";
import { customRangeEnd } from "@/lib/lookback";
import { resolveBrandLookbackDays } from "@/server/brand-window";
import { resolveRequestedLocation } from "@/server/country-filter";
import { parseTagFilter } from "@/server/prompt-resolution";

export interface CitationScopeFilters {
	brandId: string;
	lookback: LookbackPeriod;
	tags?: string;
	model?: string;
	country?: string;
	market?: string;
}

/**
 * Prompt ids matching the tag filter. Branded/unbranded are derived rather than
 * stored, so they resolve through getEffectiveBrandedStatus; every other tag
 * matches against the prompt's own tags or its system tags.
 */
function promptIdsMatchingTags(
	allPrompts: { id: string; tags: string[] | null; systemTags: string[] | null }[],
	tagFilter: string[],
): string[] {
	const wantsBranded = tagFilter.includes(SYSTEM_TAGS.BRANDED);
	const wantsUnbranded = tagFilter.includes(SYSTEM_TAGS.UNBRANDED);
	const userTagFilter = tagFilter.filter((tag) => tag !== SYSTEM_TAGS.BRANDED && tag !== SYSTEM_TAGS.UNBRANDED);

	return allPrompts
		.filter((prompt) => {
			const systemTags = prompt.systemTags || [];
			const userTags = prompt.tags || [];
			if (wantsBranded || wantsUnbranded) {
				const { isBranded } = getEffectiveBrandedStatus(systemTags, userTags);
				if (isBranded ? wantsBranded : wantsUnbranded) return true;
			}
			const allTags = [...systemTags, ...userTags].map((tag) => tag.toLowerCase());
			return userTagFilter.some((tag) => allTags.includes(tag));
		})
		.map((prompt) => prompt.id);
}

/** All UTC, so the server's zone doesn't matter. */
export async function resolveCitationScope(data: CitationScopeFilters) {
	const country = await resolveRequestedLocation(data.brandId, data);
	const days = await resolveBrandLookbackDays(data.brandId, data.lookback, { country });
	const endDate = customRangeEnd(data.lookback);
	const window = citationDateWindow(endDate ? new Date(`${endDate}T00:00:00Z`) : new Date(), days);

	const [brandResult, competitorsList, allPrompts] = await Promise.all([
		db.select().from(brands).where(eq(brands.id, data.brandId)).limit(1),
		db.select().from(competitors).where(eq(competitors.brandId, data.brandId)),
		db
			.select({ id: prompts.id, value: prompts.value, tags: prompts.tags, systemTags: prompts.systemTags })
			.from(prompts)
			.where(and(eq(prompts.brandId, data.brandId), eq(prompts.enabled, true))),
	]);
	const brand = brandResult[0];

	const brandDomains = new Set(
		[extractDomain(brand?.website || ""), ...(brand?.additionalDomains || []).map(extractDomain)].filter(Boolean),
	);
	const competitorDomains = new Set(competitorsList.flatMap((c) => c.domains.map(extractDomain)).filter(Boolean));
	const owned: OwnedDomains = { brandDomains: [...brandDomains], competitorDomains: [...competitorDomains] };

	const tagFilter = parseTagFilter(data.tags);
	const promptIds = tagFilter.length > 0 ? promptIdsMatchingTags(allPrompts, tagFilter) : allPrompts.map((p) => p.id);
	const scope = {
		brandId: data.brandId,
		from: window.fromDateStr,
		to: window.toDateStr,
		timezone: "UTC",
		promptIds,
		model: data.model,
		country,
	};
	return {
		days,
		dateRange: window.dateRange,
		brand,
		competitorsList,
		allPrompts,
		brandDomains,
		competitorDomains,
		owned,
		scope,
		previousScope: { ...scope, from: window.prevFromDateStr, to: window.prevToDateStr },
	};
}
