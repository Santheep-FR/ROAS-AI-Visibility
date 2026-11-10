import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/route-head";
import { VisibilityPage } from "@/components/dashboard-pages/visibility-page";

export const Route = createFileRoute("/client/_portal/visibility")({
	head: pageHead({ title: "Visibility" }),
	component: VisibilityPage,
});
