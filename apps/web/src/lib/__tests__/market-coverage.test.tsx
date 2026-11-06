import { MARKETS } from "@workspace/lib/markets";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarketCoverageIndicator, MarketCoverageList } from "@/components/market-coverage-indicator";
import { describeMarketCoverage, marketCoverageQueryKey } from "@/lib/market-coverage";

const europe = [...MARKETS[0].countries];

describe("describeMarketCoverage", () => {
	it("counts only configured countries that have qualifying runs", () => {
		const summary = describeMarketCoverage(europe, ["DE", "FR", "JP"]);
		expect(summary.configured).toBe(12);
		expect(summary.evaluated).toBe(2);
		expect(summary.indicator).toBe("2 of 12 countries evaluated");
		expect(summary.notice).toBe(
			"Regional metrics currently reflect 2 of 12 configured countries. Results will update as more countries complete evaluations.",
		);
		expect(summary.countries.map((country) => country.code)).toEqual(europe);
		expect(summary.countries.find((country) => country.code === "DE")?.evaluated).toBe(true);
		expect(summary.countries.find((country) => country.code === "NL")?.evaluated).toBe(false);
	});

	it("hides the partial notice when every configured country has runs", () => {
		const summary = describeMarketCoverage(europe, europe);
		expect(summary.indicator).toBe("12 of 12 countries evaluated");
		expect(summary.notice).toBeNull();
		expect(summary.countries.every((country) => country.evaluated)).toBe(true);
	});

	it("keeps a region with no qualifying runs pending rather than evaluated", () => {
		const summary = describeMarketCoverage(["US", "CA"], []);
		expect(summary.indicator).toBe("0 of 2 countries evaluated");
		expect(summary.notice).toContain("reflect 0 of 2 configured countries");
		expect(summary.countries).toEqual([
			{ code: "US", evaluated: false },
			{ code: "CA", evaluated: false },
		]);
	});

	it("changes the coverage key when the region, date range, model, tags, or search change", () => {
		const base = { brandId: "brand", market: "Europe", lookback: "1m", model: "", tags: "", search: "" };
		expect(marketCoverageQueryKey(base)).toEqual(marketCoverageQueryKey({ ...base }));
		expect(marketCoverageQueryKey({ ...base, market: "Asia" })).not.toEqual(marketCoverageQueryKey(base));
		expect(marketCoverageQueryKey({ ...base, lookback: "7d" })).not.toEqual(marketCoverageQueryKey(base));
		expect(marketCoverageQueryKey({ ...base, model: "chatgpt" })).not.toEqual(marketCoverageQueryKey(base));
		expect(marketCoverageQueryKey({ ...base, tags: "branded" })).not.toEqual(marketCoverageQueryKey(base));
		expect(marketCoverageQueryKey({ ...base, search: "pricing" })).not.toEqual(marketCoverageQueryKey(base));
	});
});

describe("MarketCoverageList", () => {
	it("shows country names and evaluated or pending status", () => {
		const summary = describeMarketCoverage(["DE", "FR"], ["FR"]);
		const html = renderToStaticMarkup(<MarketCoverageList summary={summary} />);
		expect(html).toContain("Country Coverage");
		expect(html).toContain("Germany");
		expect(html).toContain("France");
		expect(html).toContain("Pending");
		expect(html).toContain("Evaluated");
		expect(html).not.toContain(">DE<");
		expect(html).not.toContain(">FR<");
	});

	it("shows the partial notice and hides it when coverage is complete", () => {
		const partial = renderToStaticMarkup(
			<MarketCoverageIndicator summary={describeMarketCoverage(["DE", "FR"], ["FR"])} />,
		);
		expect(partial).toContain("1 of 2 countries evaluated");
		expect(partial).toContain(
			"Regional metrics currently reflect 1 of 2 configured countries. Results will update as more countries complete evaluations.",
		);
		const complete = renderToStaticMarkup(
			<MarketCoverageIndicator summary={describeMarketCoverage(["DE", "FR"], ["DE", "FR"])} />,
		);
		expect(complete).toContain("2 of 2 countries evaluated");
		expect(complete).not.toContain("Regional metrics currently reflect");
	});
});
