import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/route-head";
import { QueryFanoutPage } from "@/components/dashboard-pages/query-fan-out-page";

export const Route = createFileRoute("/client/_portal/query-fan-out")({
	head: pageHead({ title: "Query Fan-Out" }),
	component: QueryFanoutPage,
});
