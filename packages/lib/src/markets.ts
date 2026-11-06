/**
 * Regional markets a brand can track. The saved brand stores only the ISO
 * country codes; a market is a way to choose or read those codes together.
 */
export interface Market {
	id: string;
	label: string;
	countries: readonly string[];
}

export const MARKETS: readonly Market[] = [
	{
		id: "Europe",
		label: "Europe",
		countries: ["DE", "GB", "NL", "FR", "IE", "SE", "DK", "FI", "PL", "ES", "AT", "BE"],
	},
	{ id: "North America", label: "North America", countries: ["US", "CA"] },
	{ id: "Asia", label: "Asia", countries: ["IN", "SG", "ID", "MY"] },
	{ id: "Australia", label: "Australia", countries: ["AU"] },
	{ id: "GCC", label: "GCC", countries: ["AE", "SA", "QA", "KW", "BH", "OM"] },
];

const MARKETS_BY_ID = new Map(MARKETS.map((market) => [market.id.toLowerCase(), market]));

export function marketById(raw: string | null | undefined): Market | null {
	const key = raw?.trim().toLowerCase();
	if (!key) return null;
	return MARKETS_BY_ID.get(key) ?? null;
}

/** Configured countries that belong to the market, in the market's order. */
export function configuredMarketCountries(market: Market, configured: readonly string[]): string[] {
	const selected = new Set(configured);
	return market.countries.filter((code) => selected.has(code));
}

/**
 * Add every country in the market that is not already selected. Selecting the
 * market again puts back a country that was removed on its own.
 */
export function selectMarketCountries(selected: readonly string[], marketId: string): string[] {
	const market = marketById(marketId);
	if (!market) throw new Error("Unknown market");
	const next = [...selected];
	const seen = new Set(next);
	for (const code of market.countries) {
		if (seen.has(code)) continue;
		seen.add(code);
		next.push(code);
	}
	return next;
}

/** Drop one country and leave every other selection in place. */
export function removeSelectedCountry(selected: readonly string[], code: string): string[] {
	const target = code.trim().toUpperCase();
	return selected.filter((item) => item !== target);
}

export function dashboardMarketGroups(
	configured: readonly string[],
): { id: string; label: string; countries: string[] }[] {
	return MARKETS.flatMap((market) => {
		const countries = configuredMarketCountries(market, configured);
		return countries.length > 0 ? [{ id: market.id, label: market.label, countries }] : [];
	});
}

/** Configured countries that are not part of any market. */
export function ungroupedConfiguredCountries(configured: readonly string[]): string[] {
	const grouped = new Set(MARKETS.flatMap((market) => market.countries));
	return configured.filter((code) => !grouped.has(code));
}
