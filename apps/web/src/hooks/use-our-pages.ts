import { useQuery } from "@tanstack/react-query";
import type { CitationFilters, CitationListQuery } from "@/hooks/use-citations";
import { useCitationUrls } from "@/hooks/use-citations";
import { useDashboardCountry } from "@/hooks/use-list-filters";
import { getOurPageAnalysisFn } from "@/server/citations";
import { getOurPagesMatrixFn } from "@/server/our-pages";

export interface OurPagesFilters extends CitationFilters {}

export interface OurPagesQuery extends Partial<CitationListQuery> {
	search?: string;
}

export function useOurPages(brandId: string, filters?: OurPagesFilters, query?: OurPagesQuery) {
	const citationQuery: CitationListQuery = {
		search: query?.search ?? "",
		category: "brand",
		pageType: query?.pageType ?? "all",
		page: query?.page ?? 0,
		pageSize: query?.pageSize ?? 50,
	};

	const result = useCitationUrls(brandId, filters, citationQuery);

	return {
		data: result.data,
		isLoading: result.isLoading,
		error: result.error,
		refetch: result.refetch,
	};
}

export function useOurPageAnalysis(brandId: string, url: string | undefined, filters?: OurPagesFilters) {
	const { country, market, ready } = useDashboardCountry();

	return useQuery({
		queryKey: ["our-page-analysis", brandId, url, filters, country, market],
		enabled: ready && !!brandId && !!url,
		queryFn: () => {
			if (!url) throw new Error("A page URL is required for analysis.");
			return getOurPageAnalysisFn({
				data: {
					brandId,
					url,
					lookback: filters?.lookback ?? "1w",
					tags: filters?.tags?.join(","),
					model: filters?.model,
					country,
					market,
				},
			});
		},
		staleTime: 30_000,
	});
}

export function useOurPagesMatrix(brandId: string, filters?: OurPagesFilters) {
	const { country, market, ready } = useDashboardCountry();

	return useQuery({
		queryKey: ["our-pages-matrix", brandId, filters, country, market],
		enabled: ready && !!brandId,
		queryFn: () =>
			getOurPagesMatrixFn({
				data: {
					brandId,
					lookback: filters?.lookback ?? "1w",
					tags: filters?.tags?.join(","),
					model: filters?.model,
					country,
					market,
				},
			}),
		staleTime: 30_000,
	});
}
