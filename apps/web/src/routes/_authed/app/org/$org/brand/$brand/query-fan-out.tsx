import { createFileRoute } from "@tanstack/react-router";
import { FANOUT_TABS, type FanoutTab, QueryFanoutPage } from "@/components/dashboard-pages/query-fan-out-page";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/query-fan-out")({
	staticData: { crumb: "Query Fan-Out" },
	validateSearch: (search: Record<string, unknown>): { tab?: FanoutTab } => ({
		tab: FANOUT_TABS.includes(search.tab as FanoutTab) ? (search.tab as FanoutTab) : undefined,
	}),
	head: pageHead({
		description: "See the web searches AI engines run when answering your prompts, and how they rewrite your wording.",
	}),
	component: QueryFanoutPage,
});
