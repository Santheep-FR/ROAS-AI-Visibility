import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/route-head";
import { OpportunitiesPage } from "@/components/dashboard-pages/opportunities-page";

export const Route = createFileRoute("/client/_portal/opportunities")({
	head: pageHead({ title: "Opportunities" }),
	component: OpportunitiesPage,
});
