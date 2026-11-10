import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/route-head";
import { CitationsPage } from "@/components/dashboard-pages/citations-page";

export const Route = createFileRoute("/client/_portal/citations")({
	head: pageHead({ title: "Citations" }),
	component: CitationsPage,
});
