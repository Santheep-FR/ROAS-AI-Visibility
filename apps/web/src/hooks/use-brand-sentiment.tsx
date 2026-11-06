import { useQuery } from "@tanstack/react-query";
import { useResolvedBrandId } from "@/hooks/use-brand-id";
import { useDashboardCountry } from "@/hooks/use-list-filters";
import type { ShareOfVoiceFilters } from "@/hooks/use-share-of-voice";
import { getBrandSentimentFn } from "@/server/analysis";

export function useBrandSentiment(brandId?: string, filters?: ShareOfVoiceFilters) {
	const resolvedBrandId = useResolvedBrandId(brandId);
	const { country, market, ready } = useDashboardCountry();
	return useQuery({
		queryKey: ["brand-sentiment", resolvedBrandId || "", filters, country, market] as const,
		queryFn: () =>
			getBrandSentimentFn({
				data: {
					brandId: resolvedBrandId!,
					lookback: filters?.lookback ?? "1m",
					model: filters?.model,
					country,
					market,
					tags: filters?.tags?.join(","),
					timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
				},
			}),
		enabled: !!resolvedBrandId && ready,
		staleTime: 30_000,
		placeholderData: (prev) => prev,
	});
}
