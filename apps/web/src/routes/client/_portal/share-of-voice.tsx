import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/route-head";
import { ShareOfVoicePage } from "@/components/dashboard-pages/share-of-voice-page";

export const Route = createFileRoute("/client/_portal/share-of-voice")({
	head: pageHead({ title: "Share of Voice" }),
	component: ShareOfVoicePage,
});
