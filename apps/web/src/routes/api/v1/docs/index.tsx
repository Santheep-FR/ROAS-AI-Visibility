import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/docs/")({
	beforeLoad: () => {
		throw redirect({ href: "/api/v1/openapi.json" });
	},
	component: () => null,
});
