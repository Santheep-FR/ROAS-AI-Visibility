import { describe, expect, it } from "vitest";
import {
	configuredMarketCountries,
	dashboardMarketGroups,
	MARKETS,
	marketById,
	removeSelectedCountry,
	selectMarketCountries,
	ungroupedConfiguredCountries,
} from "./markets";

const europe = MARKETS[0];

describe("markets", () => {
	it("lists the agreed countries and keeps Egypt out of the GCC", () => {
		expect(europe.countries).toEqual(["DE", "GB", "NL", "FR", "IE", "SE", "DK", "FI", "PL", "ES", "AT", "BE"]);
		expect(marketById("north america")?.countries).toEqual(["US", "CA"]);
		expect(marketById("Asia")?.countries).toEqual(["IN", "SG", "ID", "MY"]);
		expect(marketById("Australia")?.countries).toEqual(["AU"]);
		expect(marketById("GCC")?.countries).toEqual(["AE", "SA", "QA", "KW", "BH", "OM"]);
		expect(marketById("GCC")?.countries).not.toContain("EG");
		expect(marketById("Atlantis")).toBeNull();
	});

	it("selects every country in a market, and restores one that was removed", () => {
		const europeCodes = selectMarketCountries([], "Europe");
		expect(europeCodes).toEqual([...europe.countries]);
		const withoutGermany = removeSelectedCountry(europeCodes, "DE");
		expect(withoutGermany).toHaveLength(11);
		expect(withoutGermany).not.toContain("DE");
		const restored = selectMarketCountries(withoutGermany, "Europe");
		expect(restored).toHaveLength(12);
		expect(restored).toEqual(expect.arrayContaining([...europe.countries]));
	});

	it("combines markets and an individual country without dropping unrelated codes", () => {
		const selected = selectMarketCountries(selectMarketCountries(["JP"], "Europe"), "North America");
		expect(selected).toContain("JP");
		expect(selected).toContain("DE");
		expect(selected).toContain("US");
		expect(removeSelectedCountry(selected, "FR")).toContain("JP");
		expect(removeSelectedCountry(selected, "FR")).toContain("US");
		expect(removeSelectedCountry(selected, "FR")).not.toContain("FR");
	});

	it("offers a dashboard group only for markets the brand still configures", () => {
		const configured = ["GB", "FR", "US", "JP"];
		expect(dashboardMarketGroups(configured)).toEqual([
			{ id: "Europe", label: "Europe", countries: ["GB", "FR"] },
			{ id: "North America", label: "North America", countries: ["US"] },
		]);
		expect(configuredMarketCountries(europe, configured)).toEqual(["GB", "FR"]);
		expect(ungroupedConfiguredCountries(configured)).toEqual(["JP"]);
		expect(dashboardMarketGroups([])).toEqual([]);
	});
});
