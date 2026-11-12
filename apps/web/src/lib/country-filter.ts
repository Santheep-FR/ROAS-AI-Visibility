import { configuredMarketCountries, marketById } from "@workspace/lib/markets";
import { providerCountry } from "@workspace/lib/target-countries";
import type { CountryScope } from "@/lib/analytics-sql";

/** Null is unscoped. A code must be one of the brand's configured countries. */
export function selectBrandCountry(
	requested: string | null | undefined,
	targetCountries: readonly string[],
): string | null {
	const raw = requested?.trim();
	if (!raw || raw.toLowerCase() === "unscoped") return null;

	const code = providerCountry(raw);
	if (!code || !targetCountries.includes(code)) {
		throw new Error("Country is not configured for this brand");
	}

	return code;
}

/**
 * One country, one market's configured countries, or unscoped.
 * A market and a country together are ambiguous, so that request is refused.
 */
export function selectBrandLocation(
	input: { country?: string | null; market?: string | null },
	targetCountries: readonly string[],
): CountryScope {
	const countryRaw = input.country?.trim() ?? "";
	const marketRaw = input.market?.trim() ?? "";
	const hasCountry = countryRaw.length > 0 && countryRaw.toLowerCase() !== "unscoped";
	const hasMarket = marketRaw.length > 0;

	if (hasCountry && hasMarket) {
		throw new Error("Choose a country or a market, not both");
	}

	if (!hasMarket) {
		return selectBrandCountry(input.country, targetCountries);
	}

	const market = marketById(marketRaw);
	if (!market) throw new Error("Unknown market");

	const countries = configuredMarketCountries(market, targetCountries);
	if (countries.length === 0) throw new Error("Market is not configured for this brand");

	return countries;
}

/**
 * Dashboard URL selection.
 * For brands with configured countries, missing or invalid URL selections
 * default to the first country in the brand's saved Target Countries order.
 * Brands with no configured countries retain the legacy unscoped fallback.
 */
export function dashboardSelection(
	search: { country?: string | null; market?: string | null },
	targetCountries: readonly string[],
): { country?: string; market?: string } {
	const defaultCountry = targetCountries[0];

	try {
		const location = selectBrandLocation(search, targetCountries);

		if (Array.isArray(location)) {
			const market = marketById(search.market);
			return market ? { market: market.id } : defaultCountry ? { country: defaultCountry } : {};
		}

		if (typeof location === "string") {
			return { country: location };
		}

		return defaultCountry ? { country: defaultCountry } : {};
	} catch {
		return defaultCountry ? { country: defaultCountry } : {};
	}
}

/** Radio values from the country menu, written so a market never keeps a country param. */
export function locationSearchFromRadio(value: string): { country?: string; market?: string } {
	if (value === "unscoped") return { country: undefined, market: undefined };
	if (value.startsWith("market:")) {
		return { market: value.slice("market:".length), country: undefined };
	}
	return { country: value, market: undefined };
}

/**
 * Opportunities reports are cached by location. A market stores no country,
 * and a country stores no market, so one cannot be served as the other.
 */
export function opportunitiesLocationKey(
	country: CountryScope,
	market: string | null,
): { country: string; market: string } {
	return {
		country: typeof country === "string" ? country : "",
		market: market ?? "",
	};
}
