import { createFileRoute } from "@tanstack/react-router";
import { OurPagesPage } from "@/components/dashboard-pages/our-pages-page";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/our-pages")({
	staticData: { crumb: "Our Pages" },
	head: pageHead({
		description: "Analyze your website pages cited by AI models and identify content coverage gaps.",
	}),
	component: OurPagesPage,
});
