import { createFileRoute } from "@tanstack/react-router";
import { ClientsLoadError, ClientsPage, ClientsPageSkeleton } from "@/components/clients/clients-page";
import { pageHead } from "@/lib/route-head";
import { type ClientsPageData, listClientLinksFn } from "@/server/clients";

export const Route = createFileRoute("/_authed/app/org/$org/settings/clients")({
	loader: ({ context }): Promise<ClientsPageData> =>
		listClientLinksFn({ data: { organizationId: context.organization.id } }),
	staticData: { crumb: "Clients" },
	head: pageHead({ description: "Share read-only dashboards with clients through secure links." }),
	pendingComponent: ClientsPageSkeleton,
	errorComponent: ClientsLoadError,
	component: ClientsRoute,
});

function ClientsRoute() {
	return <ClientsPage data={Route.useLoaderData()} />;
}
