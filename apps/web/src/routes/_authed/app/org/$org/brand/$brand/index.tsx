import { createFileRoute } from "@tanstack/react-router";
import { OverviewPage } from "@/components/dashboard-pages/overview-page";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/")({
	staticData: { crumb: "Overview" },
	head: pageHead({ description: "How AI answers talk about your brand and your competitors." }),
	component: OverviewPage,
});
