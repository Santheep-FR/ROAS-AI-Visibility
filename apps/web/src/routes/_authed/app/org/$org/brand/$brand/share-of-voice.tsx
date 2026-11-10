import { createFileRoute } from "@tanstack/react-router";
import { ShareOfVoicePage } from "@/components/dashboard-pages/share-of-voice-page";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/share-of-voice")({
	staticData: { crumb: "Share of Voice" },
	head: pageHead({ description: "See how often AI engines mention you versus your competitors." }),
	component: ShareOfVoicePage,
});
