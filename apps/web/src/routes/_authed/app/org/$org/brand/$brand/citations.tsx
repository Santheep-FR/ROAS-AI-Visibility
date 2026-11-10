import { createFileRoute } from "@tanstack/react-router";
import { CitationsPage } from "@/components/dashboard-pages/citations-page";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/citations")({
	staticData: { crumb: "Citations" },
	head: pageHead({ description: "See which sources LLMs cite in responses to your prompts." }),
	component: CitationsPage,
});
