/**
 * How the client portal keeps (or clears) dashboard filters in the URL.
 *
 * Same-brand navigation must keep the active filters so a tag or lookback
 * chosen on Overview still scopes Visibility and Citations. Brand switches
 * must drop those filters: a tag that exists only on brand A must not narrow
 * brand B's charts to an empty, misleading slice.
 */

/** Keep the current filters and pin the selected brand (section changes, in-page links). */
export function keepPortalFilters(
	previous: Record<string, unknown>,
	brandId: string,
	updates?: Record<string, unknown>,
): Record<string, unknown> {
	return { ...previous, ...updates, brand: brandId };
}

/** Drop brand-scoped filters when the client picks a different assigned brand. */
export function switchPortalBrand(brandId: string): { brand: string } {
	return { brand: brandId };
}
