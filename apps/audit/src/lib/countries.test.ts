import { describe, expect, it } from "vitest";
import { validateBrandDetails } from "./audit-validation";
import { COUNTRIES, findCountry, searchCountries } from "./countries";

describe("ISO country catalog", () => {
	it("contains the complete ISO 3166-1 list with unique alpha-2 codes", () => {
		expect(COUNTRIES).toHaveLength(249);
		expect(new Set(COUNTRIES.map((country) => country.code)).size).toBe(249);
	});

	it("finds canonical names and codes", () => {
		expect(findCountry("India")).toEqual({ code: "IN", name: "India" });
		expect(findCountry("  DE  ")).toEqual({ code: "DE", name: "Germany" });
		expect(findCountry("united kingdom")).toEqual({ code: "GB", name: "United Kingdom" });
		expect(findCountry("us")).toEqual({ code: "US", name: "United States" });
	});

	it("rejects unknown values instead of accepting arbitrary two-letter strings", () => {
		expect(findCountry("Atlantis")).toBeNull();
		expect(findCountry("ZZ")).toBeNull();
		expect(findCountry("")).toBeNull();
	});

	it("searches by name or code", () => {
		expect(searchCountries("united").map((country) => country.code)).toContain("GB");
		expect(searchCountries("in").map((country) => country.code)).toContain("IN");
		expect(searchCountries("", 3)).toHaveLength(3);
	});

	it("validates country selection from the shared catalog", () => {
		const details = {
			websiteUrl: "https://example.com",
			country: "India",
			contactEmail: "buyer@example.com",
		};
		expect(validateBrandDetails(details).country).toBeUndefined();
		expect(validateBrandDetails({ ...details, country: "Atlantis" }).country).toBe("Select a country from the list.");
	});
});
