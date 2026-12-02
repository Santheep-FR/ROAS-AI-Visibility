import { createFileRoute } from "@tanstack/react-router";
import { sql } from "drizzle-orm";
import { getAuditDb } from "@/server/db/client";

declare module "@tanstack/react-router" {
	interface FileRoutesByPath {
		"/api/health/": {
			id: "/api/health/";
			path: "/api/health/";
			fullPath: "/api/health/";
			preLoaderRoute: typeof import("./index").Route;
			parentRoute: typeof import("../../__root").Route;
		};
	}
}

export const Route = createFileRoute("/api/health/")({
	server: {
		handlers: {
			GET: async () => {
				try {
					await getAuditDb().execute(sql`select 1`);
					return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
				} catch {
					return Response.json({ status: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
				}
			},
		},
	},
});
