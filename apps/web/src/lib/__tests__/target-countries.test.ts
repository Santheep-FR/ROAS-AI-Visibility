import { describe, expect, it } from "vitest";
import {
	countryName,
	normalizeTargetCountries,
	TARGET_COUNTRY_CODES,
	targetCountryOptions,
} from "@/lib/target-countries";

describe("target countries", () => {
	it("uses unique ISO 3166-1 alpha-2 codes", () => {
		expect(new Set(TARGET_COUNTRY_CODES).size).toBe(TARGET_COUNTRY_CODES.length);
		expect(TARGET_COUNTRY_CODES).toEqual(expect.arrayContaining(["US", "GB", "AU"]));
		for (const code of TARGET_COUNTRY_CODES) {
			expect(code).toMatch(/^[A-Z]{2}$/);
		}
	});

	it("shows a readable English name for a stored code", () => {
		expect(countryName("GB")).toBe("United Kingdom");
		expect(countryName("US")).toBe("United States");
		expect(countryName("AU")).toBe("Australia");
		const gb = targetCountryOptions().find((option) => option.value === "GB");
		expect(gb).toEqual({ value: "GB", label: "United Kingdom" });
	});

	it("gives every code a name that is not the code itself", () => {
		for (const code of TARGET_COUNTRY_CODES) {
			const name = countryName(code);
			expect(name).not.toBe(code);
			expect(name.toLowerCase()).not.toContain("unknown");
		}
	});

	it("normalizes a selection without inventing a country for an empty list", () => {
		expect(normalizeTargetCountries([])).toEqual({ ok: true, countries: [] });
		expect(normalizeTargetCountries(["gb", " US "])).toEqual({ ok: true, countries: ["GB", "US"] });
	});
});
