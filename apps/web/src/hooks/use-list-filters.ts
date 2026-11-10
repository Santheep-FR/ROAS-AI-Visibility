import { useNavigate, useSearch } from "@tanstack/react-router";
import { ALL_MODELS_VALUE } from "@workspace/config/model-filter";
import { useCallback, useMemo } from "react";
import { useBrand } from "@/hooks/use-brands";
import { getDefaultLookbackPeriod } from "@/lib/chart-utils";
import { dashboardSelection } from "@/lib/country-filter";
import { type LookbackPeriod, lookbackSchema } from "@/lib/lookback";

/** The shared dashboard filter params. Validated once at the `$brand` layout
 *  route (`validateSearch: validateBrandFilterSearch`) so every child route
 *  inherits them and links/filtered views stay shareable. `tags` remains a
 *  comma-joined string so existing shared links continue to resolve;
 *  consumers split/join via `splitTags`/`joinTags`. */
export type BrandFilterSearch = {
	model?: string;
	lookback?: string;
	tags?: string;
	q?: string;
	/** ISO alpha-2. Absent is the unscoped group. */
	country?: string;
	/** Regional market id, such as Europe. Absent unless a market is selected. */
	market?: string;
};

// The router's default search parser JSON-parses each value, so `?q=123`
// arrives as a number and a stale `?tags=["a","b"]` link as an array.
// Normalize everything back to plain strings; absent/empty means "no filter".
function asString(value: unknown): string | undefined {
	if (typeof value === "string") return value || undefined;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return undefined;
}

export function validateBrandFilterSearch(search: Record<string, unknown>): BrandFilterSearch {
	return {
		model: asString(search.model),
		lookback: asString(search.lookback),
		tags: Array.isArray(search.tags) ? search.tags.map(String).join(",") : asString(search.tags),
		q: asString(search.q),
		country: asString(search.country)?.toUpperCase(),
		market: asString(search.market),
	};
}

export function splitTags(tags: string | undefined): string[] {
	return tags ? tags.split(",").filter(Boolean) : [];
}

export function joinTags(tags: readonly string[]): string | undefined {
	return tags.length > 0 ? tags.join(",") : undefined;
}

export function coerceLookback(raw: string | null | undefined, fallback: LookbackPeriod): LookbackPeriod {
	const parsed = lookbackSchema.safeParse(raw);
	return parsed.success ? parsed.data : fallback;
}

/** Read side of the filter URL state, for the admin brand route and the client portal alike. */
export function useBrandFilterSearch<T>(select: (search: BrandFilterSearch) => T): T {
	const selected: unknown = useSearch({
		strict: false,
		select: (search: unknown) => select(search as BrandFilterSearch),
	} as never);
	return selected as T;
}

/** Write side of the filter URL state: one router navigation per interaction
 *  (`replace`, no scroll reset, so filter clicks never grow history or jump
 *  the page). Setting a key to `undefined` removes it from the URL — pass
 *  that for a filter's default value so default state keeps a clean URL. */
export function useFilterNavigate() {
	const navigate = useNavigate();
	return useCallback(
		(updates: Partial<BrandFilterSearch>) =>
			navigate({
				to: ".",
				search: (prev: Record<string, unknown>) => ({ ...prev, ...updates }),
				replace: true,
				resetScroll: false,
			}),
		[navigate],
	);
}

/** URL-persisted state for the standard dashboard filter set (search, tags,
 *  model, lookback). Page-specific keys (e.g. the fan-out `tab`) live in
 *  their own route's `validateSearch` instead.
 *
 *  This subscribes to the whole search object — use it in the component that
 *  composes the page's data query. Display widgets (the filter-bar dropdowns)
 *  keep their own per-key `useSearch` selectors so a lookback click doesn't
 *  re-render the whole bar. */
export function useListFilters() {
	const { data: brand } = useBrand();
	const defaultLookback = useMemo(() => getDefaultLookbackPeriod(brand?.earliestDataDate), [brand?.earliestDataDate]);

	const urlFilters = useBrandFilterSearch((search) => search);
	const setFilters = useFilterNavigate();
	const { country: selectedCountry, market: selectedMarket } = useDashboardCountry();
	const country = selectedCountry ?? null;
	const market = selectedMarket ?? null;

	const model = urlFilters.model ?? ALL_MODELS_VALUE;
	const tags = useMemo(() => splitTags(urlFilters.tags), [urlFilters.tags]);
	const search = urlFilters.q ?? "";

	return {
		model,
		lookback: coerceLookback(urlFilters.lookback, defaultLookback),
		tags,
		search,
		country,
		market,
		/** True when any narrowing filter is active (lookback never narrows to
		 *  zero on its own, so it doesn't count). Gates which empty state a
		 *  page shows: "no data" vs "no matches for your filters". */
		isFiltered: Boolean(search) || tags.length > 0 || model !== ALL_MODELS_VALUE || country !== null || market !== null,
		clearFilters: () =>
			setFilters({ q: undefined, tags: undefined, model: undefined, country: undefined, market: undefined }),
	};
}

/** The country in the URL when it is one of this brand's configured countries. */
export function useSelectedCountry(): string | undefined {
	return useDashboardCountry().country;
}

/**
 * `ready` stays false while a country or market is in the URL and the brand's
 * configured countries are still loading, so a query does not run against unscoped rows first.
 */
export function useDashboardCountry(): { country: string | undefined; market: string | undefined; ready: boolean } {
	const rawCountry = useBrandFilterSearch((search) => search.country);
	const rawMarket = useBrandFilterSearch((search) => search.market);
	const { data: brand, isLoading } = useBrand();
	const requested = dashboardSelection({ country: rawCountry, market: rawMarket }, brand?.targetCountries ?? []);
	const waiting = Boolean(rawCountry || rawMarket) && (isLoading || !brand);
	if (waiting) return { country: undefined, market: undefined, ready: false };
	return { country: requested.country, market: requested.market, ready: true };
}

/** The shell only reads this subset of `useListFilters()`'s return. */
export interface ListFilterState {
	isFiltered: boolean;
	clearFilters: () => void;
}
