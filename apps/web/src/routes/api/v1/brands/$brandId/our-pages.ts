/**
 * GET /api/v1/brands/:brandId/our-pages
 *
 * Returns brand-owned URLs cited by AI responses.
 * Reuses the existing citation analytics pipeline and filters
 * citations to the brand category.
 */

import { createFileRoute } from "@tanstack/react-router";
import {
	analyticsListPaging,
	pagination,
	parseAnalyticsFilters,
	parseAnalyticsWindow,
	publicRange,
} from "@/lib/api/analytics-range";
import { createApiHandler, withMethodGuard } from "@/lib/api/handler";
import { requireBrandInScope } from "@/lib/api/scope";
import { getBrandCitationUrls } from "@/server/analytics-core";

export const Route = createFileRoute("/api/v1/brands/$brandId/our-pages")({
	server: {
		handlers: withMethodGuard({
			GET: createApiHandler({
				scopes: ["read"],
				handle: async ({ params, request, auth }) => {
					const brand = await requireBrandInScope(auth, params.brandId);
					const url = new URL(request.url);

					const range = parseAnalyticsWindow(url);
					const { page, limit, offset } = analyticsListPaging(url.searchParams);

					const filters = parseAnalyticsFilters(url);

					const { urls, total, totals } = await getBrandCitationUrls(brand.id, range, filters, {
						search: url.searchParams.get("q") ?? undefined,
						category: "brand",
						pageType: url.searchParams.get("pageType") ?? undefined,
						limit,
						offset,
					});

					return {
						brandId: brand.id,
						range: publicRange(range),
						totals,
						data: urls,
						pagination: pagination(page, limit, total),
					};
				},
			}),
		}),
	},
});
