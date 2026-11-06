import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";
import type { CountryScope } from "@/lib/analytics-sql";
import { selectBrandCountry, selectBrandLocation } from "@/lib/country-filter";

/** Resolves a dashboard country against the brand. Null is the unscoped group. */
export async function resolveBrandCountry(brandId: string, country: string | null | undefined): Promise<string | null> {
	const raw = country?.trim();
	if (!raw || raw.toLowerCase() === "unscoped") return null;
	const [brand] = await db
		.select({ targetCountries: brands.targetCountries })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	return selectBrandCountry(raw, brand?.targetCountries ?? []);
}

/** A country, a market's configured countries, or unscoped. */
export async function resolveRequestedLocation(
	brandId: string,
	input: { country?: string | null; market?: string | null },
): Promise<CountryScope> {
	const [brand] = await db
		.select({ targetCountries: brands.targetCountries })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	return selectBrandLocation(input, brand?.targetCountries ?? []);
}
