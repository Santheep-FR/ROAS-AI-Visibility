import { createFileRoute, notFound } from "@tanstack/react-router";

export const Route = createFileRoute("/_authed/app/org/$org/settings/skill")({
	staticData: { crumb: "Skill" },
	beforeLoad: () => {
		throw notFound();
	},
	component: () => null,
});
