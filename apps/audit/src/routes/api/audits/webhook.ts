import { createFileRoute } from "@tanstack/react-router";
import { errorResponse, methodNotAllowed, readRawBody } from "@/server/api/http";
import { getAuditDb } from "@/server/db/client";
import { processStripeWebhook } from "@/server/services/payment-webhook";

declare module "@tanstack/react-router" {
	interface FileRoutesByPath {
		"/api/audits/webhook": {
			id: "/api/audits/webhook";
			path: "/api/audits/webhook";
			fullPath: "/api/audits/webhook";
			preLoaderRoute: typeof import("./webhook").Route;
			parentRoute: typeof import("../../__root").Route;
		};
	}
}

export const Route = createFileRoute("/api/audits/webhook")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const rawBody = await readRawBody(request);
					const result = await processStripeWebhook(getAuditDb(), {
						rawBody,
						signature: request.headers.get("stripe-signature") ?? "",
					});
					return Response.json(result, { headers: { "Cache-Control": "no-store" } });
				} catch (error) {
					return errorResponse(error, { operation: "stripe-webhook" });
				}
			},
			GET: () => methodNotAllowed(["POST"]),
			PUT: () => methodNotAllowed(["POST"]),
			PATCH: () => methodNotAllowed(["POST"]),
			DELETE: () => methodNotAllowed(["POST"]),
		},
	},
});
