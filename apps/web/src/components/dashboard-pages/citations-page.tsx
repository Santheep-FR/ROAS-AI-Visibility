import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { extractDomain } from "@workspace/lib/citations/domain-categories";
import { Card, CardContent, CardHeader } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useMemo } from "react";
import { CitationsDisplay } from "@/components/citations-display";
import { ALL_MODELS_VALUE } from "@/components/filter-bar";
import { FilteredListShell } from "@/components/filtered-list-shell";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { brandKeys, useBrand } from "@/hooks/use-brands";
import { citationKeys, useCitations } from "@/hooks/use-citations";
import { dashboardKeys } from "@/hooks/use-dashboard-summary";
import { useListFilters } from "@/hooks/use-list-filters";
import { useOptionalBrandParams } from "@/hooks/use-route-params";
import { ExportDialog } from "@/components/export-dialog";
import { exportCitationsCsv, exportCitationsExcel, exportCitationsPdf } from "@/lib/citations-export";


export function CitationsPage() {
	const brandParams = useOptionalBrandParams();
	const brandId = useBrandId();
	const queryClient = useQueryClient();

	const filters = useListFilters();

	const { data: brand } = useBrand(brandId);
	const trackedTargets = brand?.trackedTargets ?? [];

	const modelParam = filters.model === ALL_MODELS_VALUE ? undefined : filters.model;
	const citationFilters = {
		lookback: filters.lookback,
		tags: filters.tags.length > 0 ? filters.tags : undefined,
		model: modelParam,
	};
	const { data: citationData, isLoading, error: citationsError } = useCitations(brandId, citationFilters);
	const tagsKey = filters.tags.join(",");
	const competitors = citationData?.competitors;
	const flowSource = useMemo(
		() => ({
			brandId,
			filters: { lookback: filters.lookback, tags: tagsKey ? tagsKey.split(",") : undefined, model: modelParam },
			brandDomains: [brand?.website ?? "", ...(brand?.additionalDomains ?? [])].map(extractDomain).filter(Boolean),
			competitorDomains: (competitors ?? []).flatMap((c) => c.domains.map(extractDomain)),
			modelOrder: [...new Set((brand?.trackedTargets ?? []).map((target) => target.model))],
		}),
		[brandId, filters.lookback, tagsKey, modelParam, brand, competitors],
	);

	const infoContent = (
		<>
			<p className="mb-2">
				Citations are the links and sources that AI models include in their responses when answering your prompts. They
				show which websites the AI considers authoritative or relevant to your topics.
			</p>
			<p>
				<strong>Competitor</strong> domains are only those you&apos;ve added to your{" "}
				{brandParams ? (
					<Link to="/app/org/$org/brand/$brand/settings/competitors" params={brandParams} className="underline">
						tracked competitors list
					</Link>
				) : (
					"tracked competitors list"
				)}
				. Other domains appear under their detected category (Google, Social Media, Institutional, or Other).
			</p>
		</>
	);

	const showFullSkeleton = isLoading && !citationData;

	return (
		<PageHeader
			title="Citations"
			subtitle="See which sources LLMs cite when responding to your prompts."
			infoContent={infoContent}
		>
		<FilteredListShell
				filters={filters}
				availableTags={citationData?.availableTags || []}
				trackedTargets={trackedTargets}
				showModelSelector
				filterBarTrailing={
					<ExportDialog
						title="Export Citations"
						description="Download the Citations analytics report as PDF, Excel, or CSV."
						disabled={!citationData || isLoading}
						onExport={async ({ format, includeRawData }) => {
							if (!citationData) return;
							const options = { brandName: brand?.name ?? "Brand", data: citationData, lookback: filters.lookback, model: modelParam, tags: filters.tags, includeRawData };
							if (format === "pdf") exportCitationsPdf(options);
							else if (format === "xlsx") await exportCitationsExcel(options);
							else exportCitationsCsv(options);
						}}
					/>
				}
				isLoading={showFullSkeleton}
				loadingState={
					<Card>
						<CardHeader>
							<Skeleton className="h-6 w-48" />
						</CardHeader>
						<CardContent>
							<div className="space-y-4">
								<Skeleton className="h-4 w-3/4" />
								<Skeleton className="h-4 w-1/2" />
								<Skeleton className="h-4 w-2/3" />
							</div>
						</CardContent>
					</Card>
				}
				isError={Boolean(citationsError) || !citationData}
				errorState={
					<Card>
						<CardContent className="pt-6">
							<div className="text-red-600 text-sm bg-red-50 p-3 rounded-md">
								Failed to load citation data. Please try again.
							</div>
						</CardContent>
					</Card>
				}
				totalCount={citationData?.totalCitations}
				noMatchesTitle="No citations found for the selected filters."
				noMatchesDescription="Try adjusting your filters or time period."
				emptyState={
					<Card>
						<CardContent className="pt-6">
							<div className="text-muted-foreground text-center py-8">
								No citations found. Citations are only available from prompts evaluated with web search enabled.
							</div>
						</CardContent>
					</Card>
				}
			>
				{citationData && (
					<CitationsDisplay
						citationData={citationData}
						brandId={brandId}
						brandName={brand?.name}
						showStats={true}
						maxDomains={10}
						maxUrls={20}
						days={citationData.days}
						listSource={{ brandId, filters: citationFilters }}
						flowSource={flowSource}
						onCompetitorAdded={() => {
							queryClient.invalidateQueries({ queryKey: citationKeys.all });
							queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
							queryClient.invalidateQueries({ queryKey: brandKeys.competitors(brandId) });
							queryClient.invalidateQueries({ queryKey: brandKeys.detail(brandId) });
						}}
					/>
				)}
			</FilteredListShell>
		</PageHeader>
	);
}
