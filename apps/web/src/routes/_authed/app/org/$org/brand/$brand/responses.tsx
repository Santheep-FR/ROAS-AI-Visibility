import { createFileRoute } from "@tanstack/react-router";
import { type ResponsesSearch, ResponsesPage } from "@/components/dashboard-pages/responses-page";
import { validateSentimentSearch } from "@/hooks/use-sentiment-search";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/responses")({
	staticData: { crumb: "Responses" },
	// Comma-joined IDs, like `tags`, so a filtered view stays linkable.
	validateSearch: (search: Record<string, unknown>): ResponsesSearch => ({
		prompts: typeof search.prompts === "string" && search.prompts ? search.prompts : undefined,
		...validateSentimentSearch(search),
	}),
	head: pageHead({ description: "Read and search every AI answer to your prompts." }),
	component: ResponsesPage,
});
