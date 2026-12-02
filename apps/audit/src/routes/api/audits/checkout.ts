import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { createAuditCheckout } from "@/server/services/checkout";
import { enforceRateLimit } from "@/server/services/rate-limit";

declare module "@tanstack/react-router" {
	interface FileRoutesByPath {
		"/api/audits/checkout": {
			id: "/api/audits/checkout";
			path: "/api/audits/checkout";
			fullPath: "/api/audits/checkout";
			preLoaderRoute: typeof import("./checkout").Route;
			parentRoute: typeof import("../../__root").Route;
		};
	}
}

const checkoutSchema = z.object({ accessToken: z.string().min(20).max(200) }).strict();

export const Route = createFileRoute("/api/audits/checkout")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const body = await parseJsonBody(request, checkoutSchema);
					const db = getAuditDb();

					await enforceRateLimit(db, {
						scope: "checkout:ip",
						identifier: sha256Hex(clientIp(request)),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});
					await enforceRateLimit(db, {
						scope: "checkout:token",
						identifier: sha256Hex(body.accessToken),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});

					const checkout = await createAuditCheckout(db, { accessToken: body.accessToken });
					return Response.json(
						{ url: checkout.url, checkoutSessionId: checkout.checkoutSessionId },
						{ headers: { "Cache-Control": "no-store" } },
					);
				} catch (error) {
					return errorResponse(error, { operation: "audit-checkout" });
				}
			},
			GET: () => methodNotAllowed(["POST"]),
			PUT: () => methodNotAllowed(["POST"]),
			PATCH: () => methodNotAllowed(["POST"]),
			DELETE: () => methodNotAllowed(["POST"]),
		},
	},
});
