export interface MarketCoverageCountry {
	code: string;
	evaluated: boolean;
}

export interface MarketCoverageSummary {
	evaluated: number;
	configured: number;
	countries: MarketCoverageCountry[];
	indicator: string;
	notice: string | null;
}

/**
 * Coverage for one selected region. The denominator is that region's configured
 * countries. A country counts as evaluated only when it is in the set of
 * countries that already have qualifying runs. Configured countries with no
 * runs stay pending and are not treated as zero.
 */
export function describeMarketCoverage(
	configured: readonly string[],
	withRuns: readonly string[],
): MarketCoverageSummary {
	const evaluatedCodes = new Set(withRuns);
	const countries = configured.map((code) => ({ code, evaluated: evaluatedCodes.has(code) }));
	const evaluated = countries.filter((country) => country.evaluated).length;
	const total = configured.length;
	const indicator = `${evaluated} of ${total} countries evaluated`;
	const notice =
		evaluated < total
			? `Regional metrics currently reflect ${evaluated} of ${total} configured countries. Results will update as more countries complete evaluations.`
			: null;
	return { evaluated, configured: total, countries, indicator, notice };
}

export function marketCoverageQueryKey(input: {
	brandId: string;
	market: string;
	lookback: string;
	model?: string;
	tags?: string;
	search?: string;
}): readonly string[] {
	return [
		"market-coverage",
		input.brandId,
		input.market,
		input.lookback,
		input.model ?? "",
		input.tags ?? "",
		input.search ?? "",
	];
}
