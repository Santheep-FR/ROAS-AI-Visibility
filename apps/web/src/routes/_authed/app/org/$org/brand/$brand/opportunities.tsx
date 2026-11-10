import { createFileRoute } from "@tanstack/react-router";
import { OpportunitiesPage } from "@/components/dashboard-pages/opportunities-page";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/opportunities")({
	staticData: { crumb: "Opportunities" },
	head: pageHead({ description: "AI-generated opportunities to earn more AI citations." }),
	component: OpportunitiesPage,
});
