import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { getAuditStatus } from "@/server/services/audit-status";
import { enforceRateLimit } from "@/server/services/rate-limit";

declare module "@tanstack/react-router" {
	interface FileRoutesByPath {
		"/api/audits/status": {
			id: "/api/audits/status";
			path: "/api/audits/status";
			fullPath: "/api/audits/status";
			preLoaderRoute: typeof import("./status").Route;
			parentRoute: typeof import("../../__root").Route;
		};
	}
}

const statusSchema = z.object({ accessToken: z.string().min(20).max(200) }).strict();

export const Route = createFileRoute("/api/audits/status")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const body = await parseJsonBody(request, statusSchema);
					const db = getAuditDb();

					await enforceRateLimit(db, {
						scope: "status:ip",
						identifier: sha256Hex(clientIp(request)),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});
					await enforceRateLimit(db, {
						scope: "status:token",
						identifier: sha256Hex(body.accessToken),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});

					const status = await getAuditStatus(db, body.accessToken);
					return Response.json(status, { headers: { "Cache-Control": "no-store" } });
				} catch (error) {
					return errorResponse(error);
				}
			},
			GET: () => methodNotAllowed(["POST"]),
			PUT: () => methodNotAllowed(["POST"]),
			PATCH: () => methodNotAllowed(["POST"]),
			DELETE: () => methodNotAllowed(["POST"]),
		},
	},
});
