import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/route-head";
import { ResponsesPage } from "@/components/dashboard-pages/responses-page";

export const Route = createFileRoute("/client/_portal/responses")({
	head: pageHead({ title: "Responses" }),
	component: ResponsesPage,
});
