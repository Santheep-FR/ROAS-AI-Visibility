import { createFileRoute } from "@tanstack/react-router";
import { SentimentPage } from "@/components/dashboard-pages/sentiment-page";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/sentiment")({
	staticData: { crumb: "Sentiment" },
	head: pageHead({ description: "See how AI answers describe your brand when they mention it." }),
	component: SentimentPage,
});
