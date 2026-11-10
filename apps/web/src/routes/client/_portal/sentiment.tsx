import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/route-head";
import { SentimentPage } from "@/components/dashboard-pages/sentiment-page";

export const Route = createFileRoute("/client/_portal/sentiment")({
	head: pageHead({ title: "Sentiment" }),
	component: SentimentPage,
});
