import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { countryFilter, scopeFilter } from "@/lib/analytics-sql";
import {
	dashboardSelection,
	locationSearchFromRadio,
	opportunitiesLocationKey,
	selectBrandCountry,
	selectBrandLocation,
} from "@/lib/country-filter";

const dialect = new PgDialect();
const render = (query: Parameters<PgDialect["sqlToQuery"]>[0]) => dialect.sqlToQuery(query);

const scope = {
	brandId: "brand",
	from: "2026-01-01",
	to: "2026-01-31",
	timezone: "UTC",
	promptIds: ["00000000-0000-4000-8000-000000000001"],
};

describe("dashboard country scope", () => {
	it.each(["US", "GB", "AU"])("keeps %s rollups separate from every other country", (country) => {
		const { sql, params } = render(scopeFilter({ ...scope, country }, { time: "bucket" }));
		expect(sql).toContain("IS NOT DISTINCT FROM");
		expect(params).toContain(country);
		expect(params).toEqual(expect.arrayContaining(["chatgpt", "gemini", "google-ai-mode", "claude", "brightdata"]));
		expect(params).not.toEqual(expect.arrayContaining(["perplexity"]));
		expect(params).not.toContain("copilot");
		expect(params).not.toContain("dataforseo");
		expect(params).not.toContain("openai-api");
	});

	it("keeps unscoped rollups on NULL and does not apply provider localization", () => {
		const { sql, params } = render(countryFilter(null));
		expect(sql).toContain("IS NOT DISTINCT FROM");
		expect(params).toContain(null);
		expect(params).not.toContain("chatgpt");
	});

	it("changes the bound country when the filter changes", () => {
		const us = render(countryFilter("US")).params;
		const gb = render(countryFilter("GB")).params;
		expect(us).toContain("US");
		expect(us).not.toContain("GB");
		expect(gb).toContain("GB");
		expect(gb).not.toContain("US");
	});

	it("accepts a configured country and rejects anything else", () => {
		const configured = ["US", "GB", "AU"];
		expect(selectBrandCountry(undefined, configured)).toBeNull();
		expect(selectBrandCountry("unscoped", configured)).toBeNull();
		expect(selectBrandCountry("gb", configured)).toBe("GB");
		expect(() => selectBrandCountry("UK", configured)).toThrow(/Invalid country code/);
		expect(() => selectBrandCountry("FR", configured)).toThrow(/not configured/);
		expect(() => selectBrandCountry("US", [])).toThrow(/not configured/);
	});

	it("sums only the brand's countries in a market", () => {
		const configured = ["DE", "FR", "US", "CA", "JP"];
		expect(selectBrandLocation({ market: "europe" }, configured)).toEqual(["DE", "FR"]);
		expect(selectBrandLocation({ market: "North America" }, configured)).toEqual(["US", "CA"]);
		expect(selectBrandLocation({ country: "JP" }, configured)).toBe("JP");
		expect(selectBrandLocation({ country: "unscoped" }, configured)).toBeNull();
		expect(() => selectBrandLocation({ market: "Atlantis" }, configured)).toThrow(/Unknown market/);
		expect(() => selectBrandLocation({ market: "GCC" }, configured)).toThrow(/not configured/);
		expect(() => selectBrandLocation({ country: "DE", market: "Europe" }, configured)).toThrow(/not both/);
		expect(dashboardSelection({ country: "DE", market: "Europe" }, configured)).toEqual({});
		expect(dashboardSelection({ market: "nope" }, configured)).toEqual({});
		expect(dashboardSelection({ country: "MX" }, configured)).toEqual({});
		expect(dashboardSelection({ market: "Europe" }, configured)).toEqual({ market: "Europe" });
		expect(dashboardSelection({ country: "JP" }, configured)).toEqual({ country: "JP" });
		expect(dashboardSelection({}, configured)).toEqual({});
	});

	it("switches the URL between a market, a country, and unscoped without keeping both", () => {
		expect(locationSearchFromRadio("market:Europe")).toEqual({ market: "Europe", country: undefined });
		expect(locationSearchFromRadio("market:North America")).toEqual({ market: "North America", country: undefined });
		expect(locationSearchFromRadio("GB")).toEqual({ country: "GB", market: undefined });
		expect(locationSearchFromRadio("unscoped")).toEqual({ country: undefined, market: undefined });
		expect(opportunitiesLocationKey(["DE", "FR"], "Europe")).toEqual({ country: "", market: "Europe" });
		expect(opportunitiesLocationKey("AU", null)).toEqual({ country: "AU", market: "" });
		expect(opportunitiesLocationKey(["AU"], "Australia")).toEqual({ country: "", market: "Australia" });
		expect(opportunitiesLocationKey(null, null)).toEqual({ country: "", market: "" });
		expect(opportunitiesLocationKey(["US", "CA"], "North America")).not.toEqual(opportunitiesLocationKey("US", null));
	});

	it("keeps a removed country out of the regional total and out of unscoped rows", () => {
		const withoutGermany = ["GB", "NL", "FR", "IE", "SE", "DK", "FI", "PL", "ES", "AT", "BE"];
		expect(selectBrandLocation({ market: "Europe" }, withoutGermany)).toEqual(withoutGermany);
		const { sql, params } = render(countryFilter(withoutGermany));
		expect(sql).toContain(" IN (");
		expect(sql).not.toContain("IS NOT DISTINCT FROM");
		expect(params).toEqual(expect.arrayContaining(withoutGermany));
		expect(params).not.toContain("DE");
		expect(params).not.toContain(null);
		expect(params).toEqual(expect.arrayContaining(["chatgpt", "brightdata"]));
		expect(params).not.toContain("perplexity");
	});
});
