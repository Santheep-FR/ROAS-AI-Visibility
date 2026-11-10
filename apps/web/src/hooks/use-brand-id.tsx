import { useMatches } from "@tanstack/react-router";
import { BRAND_ROUTE_ID, CLIENT_PORTAL_ROUTE_ID } from "@/lib/route-subject";

/**
 * The `$brand` segment is a slug or an id, so it is not something to hand to a
 * server function or use in a query key. This reads the id the brand layout
 * resolved (or, in the client portal, the one picked from the client's assigned
 * brands); the layout stays matched across brand pages, so a page left
 * mid-hydration can still read it.
 */
export function useBrandId(): string;
export function useBrandId(opts: { shouldThrow: false }): string | undefined;
export function useBrandId(opts?: { shouldThrow: false }): string | undefined {
	const brandId = useMatches({
		select: (matches) => {
			const layout = matches.find(
				(match) => match.routeId === BRAND_ROUTE_ID || match.routeId === CLIENT_PORTAL_ROUTE_ID,
			);
			return (layout?.context as { brandId?: string | null } | undefined)?.brandId ?? undefined;
		},
	});
	if (!brandId && opts?.shouldThrow !== false) throw new Error("No brand is selected on this page");
	return brandId;
}

export function useResolvedBrandId(brandId?: string): string | undefined {
	const routeBrandId = useBrandId({ shouldThrow: false });
	return brandId || routeBrandId;
}
