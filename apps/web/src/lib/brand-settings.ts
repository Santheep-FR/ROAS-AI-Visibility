import { cleanAndValidateDomain } from "@workspace/lib/citations/domain-categories";
import { validateWebsiteUrl } from "@/lib/brand-website";
import { normalizeTargetCountries } from "@/lib/target-countries";

/**
 * Pure normalization/validation for the "edit brand settings" flow, extracted
 * from the updateBrand server function so the rules can be unit-tested without a
 * database or auth session (issue #107). The server function applies auth and
 * persistence; this owns the field-level rules:
 *
 *  - name: trimmed; must be non-empty when provided
 *  - website: validated + normalized to a full URL (path preserved)
 *  - additionalDomains: each cleaned/validated (hard error listing the invalid
 *    ones), then de-duplicated
 *  - aliases: trimmed, empties dropped, de-duplicated
 *  - targetCountries: ISO 3166-1 alpha-2, uppercased and de-duplicated. An empty
 *    list is kept, so clearing the field returns the brand to unscoped tracking.
 *
 * Only keys present on the input are touched, so a partial edit leaves the rest
 * of the brand untouched.
 */
export interface BrandUpdateInput {
	name?: string;
	website?: string;
	additionalDomains?: string[];
	aliases?: string[];
	targetCountries?: string[];
}

interface BrandUpdateFields {
	name?: string;
	website?: string;
	additionalDomains?: string[];
	aliases?: string[];
	targetCountries?: string[];
}

export type NormalizeBrandUpdateResult = { ok: true; updates: BrandUpdateFields } | { ok: false; error: string };

export function normalizeBrandUpdate(input: BrandUpdateInput): NormalizeBrandUpdateResult {
	const updates: BrandUpdateFields = {};

	if (input.name !== undefined) {
		if (!input.name.trim()) {
			return { ok: false, error: "Brand name must be a non-empty string" };
		}
		updates.name = input.name.trim();
	}

	if (input.website !== undefined) {
		const urlValidation = validateWebsiteUrl(input.website);
		if (!urlValidation.isValid) {
			return { ok: false, error: urlValidation.error };
		}
		updates.website = urlValidation.formattedUrl;
	}

	if (input.additionalDomains !== undefined) {
		const cleaned = input.additionalDomains.map((d) => cleanAndValidateDomain(d));
		const invalid = input.additionalDomains.filter((_, i) => !cleaned[i]);
		if (invalid.length > 0) {
			return { ok: false, error: `Invalid domain(s): ${invalid.join(", ")}` };
		}
		updates.additionalDomains = [...new Set(cleaned.filter(Boolean) as string[])];
	}

	if (input.aliases !== undefined) {
		updates.aliases = [...new Set(input.aliases.map((a) => a.trim()).filter(Boolean))];
	}

	// if (input.targetCountries !== undefined) {
	// 	const countries = normalizeTargetCountries(input.targetCountries);
	// 	if (!countries.ok) return countries;
	// 	updates.targetCountries = countries.countries;
	// }

	if (input.targetCountries !== undefined) {
		const countries = normalizeTargetCountries(input.targetCountries);
		if (!countries.ok) return countries;

		if (countries.countries.length === 0) {
			return { ok: false, error: "Select at least one target country." };
		}

		updates.targetCountries = countries.countries;
	}

	return { ok: true, updates };
}
