import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/route-head";
import { OverviewPage } from "@/components/dashboard-pages/overview-page";

export const Route = createFileRoute("/client/_portal/")({
	head: pageHead({ title: "Overview" }),
	component: OverviewPage,
});
