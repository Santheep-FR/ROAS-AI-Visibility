import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Outlet, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { AppShell, PageContent } from "@/components/app-shell";
import { ClientHeader } from "@/components/client-portal/portal-header";
import { ClientSidebar } from "@/components/client-portal/portal-sidebar";
import {
	AccessDenied,
	NoAssignedBrands,
	PortalError,
	PortalSkeleton,
} from "@/components/client-portal/portal-states";
import { type BrandFilterSearch, validateBrandFilterSearch } from "@/hooks/use-list-filters";
import { getAppName } from "@/lib/route-head";
import type { ClientPortalData } from "@/lib/share/types";
import { getClientPortalFn } from "@/server/client-portal";

type PortalSearch = BrandFilterSearch & { brand?: string; limited?: boolean };

const PORTAL_STATUS_KEY = ["client-portal", "status"] as const;
const RECHECK_EVERY_MS = 30_000;

export function validatePortalSearch(search: Record<string, unknown>): PortalSearch {
	return {
		...validateBrandFilterSearch(search),
		brand: typeof search.brand === "string" && search.brand ? search.brand : undefined,
		limited: search.limited === 1 || search.limited === "1" || search.limited === true ? true : undefined,
	};
}

/** A requested brand outside the link's own list falls back to its first one; the server enforces the list regardless. */
function pickBrandId(portal: ClientPortalData, requested: string | undefined): string | null {
	if (portal.status !== "ready") return null;
	return (portal.brands.find((brand) => brand.id === requested) ?? portal.brands[0]).id;
}

export const Route = createFileRoute("/client/_portal")({
	validateSearch: validatePortalSearch,
	beforeLoad: async ({ search }): Promise<{ portal: ClientPortalData; brandId: string | null }> => {
		const portal = await getClientPortalFn();
		return { portal, brandId: pickBrandId(portal, search.brand) };
	},
	head: ({ match }) => ({
		meta: [{ title: getAppName(match) }, { name: "robots", content: "noindex, nofollow" }],
	}),
	pendingComponent: PortalSkeleton,
	errorComponent: PortalErrorScreen,
	component: PortalLayout,
});

function PortalErrorScreen() {
	const router = useRouter();
	return <PortalError onRetry={() => router.invalidate()} />;
}

/**
 * The link is rechecked while the dashboard is open, and again whenever a data
 * request fails, so a link revoked mid-session is replaced by the access screen
 * without waiting for the client to navigate.
 */
function useLinkStatus(initial: ClientPortalData): ClientPortalData {
	const queryClient = useQueryClient();
	const { data, refetch } = useQuery({
		queryKey: PORTAL_STATUS_KEY,
		queryFn: () => getClientPortalFn(),
		initialData: initial,
		staleTime: RECHECK_EVERY_MS / 2,
		refetchInterval: RECHECK_EVERY_MS,
		refetchOnWindowFocus: true,
	});

	// A navigation re-resolves the link; whatever it found is newer than the last poll.
	useEffect(() => {
		queryClient.setQueryData(PORTAL_STATUS_KEY, initial);
	}, [initial, queryClient]);

	useEffect(
		() =>
			queryClient.getQueryCache().subscribe((event) => {
				if (event.type === "updated" && event.action.type === "error" && event.query.queryKey[0] !== "client-portal") {
					void refetch();
				}
			}),
		[queryClient, refetch],
	);

	return initial.status === "ready" ? data : initial;
}

function PortalLayout() {
	const router = useRouter();
	const { portal: initial, brandId } = Route.useRouteContext();
	const { limited } = Route.useSearch();
	const portal = useLinkStatus(initial);

	// The link's brands changed under an open page: resolve the selection again.
	const selectionOutdated =
		portal.status === "ready" && brandId !== null && !portal.brands.some((brand) => brand.id === brandId);
	useEffect(() => {
		if (selectionOutdated) void router.invalidate();
	}, [selectionOutdated, router]);

	if (portal.status === "denied") return <AccessDenied rateLimited={limited === true} />;
	if (portal.status === "no-brands" || !brandId) return <NoAssignedBrands />;
	if (selectionOutdated) return <PortalSkeleton />;

	return (
		<AppShell
			sidebar={<ClientSidebar brandId={brandId} />}
			header={<ClientHeader clientName={portal.clientName} brands={portal.brands} brandId={brandId} />}
		>
			<PageContent>
				<Outlet />
			</PageContent>
		</AppShell>
	);
}
