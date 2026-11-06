import { useQuery } from "@tanstack/react-query";
import { useDashboardCountry } from "@/hooks/use-list-filters";
import type { LookbackPeriod } from "@/lib/lookback";
import { getPromptStatsFn } from "@/server/prompts";

const promptStatsKeys = {
	all: ["prompt-stats"] as const,
	detail: (promptId: string, lookback: LookbackPeriod, country?: string, market?: string) =>
		[...promptStatsKeys.all, promptId, lookback, country, market] as const,
};

export function usePromptStats(promptId?: string, options?: { lookback?: LookbackPeriod }) {
	const lookback = options?.lookback ?? "1w";
	const { country, market, ready } = useDashboardCountry();

	const query = useQuery({
		queryKey: promptStatsKeys.detail(promptId || "", lookback, country, market),
		queryFn: () => getPromptStatsFn({ data: { promptId: promptId!, lookback, country, market } }),
		enabled: !!promptId && ready,
		staleTime: 30_000,
		refetchOnWindowFocus: true,
		placeholderData: (prev) => prev,
	});

	return {
		data: query.data,
		isLoading: query.isLoading,
		error: query.error,
		refetch: query.refetch,
	};
}
