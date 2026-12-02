import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AuditConfigError } from "@/server/config/env";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { ExecutionAuthorizationError } from "@/server/services/errors";
import { enforceRateLimit } from "@/server/services/rate-limit";
import { resumeDeferredExecution } from "@/server/services/resume-deferred-execution";

declare module "@tanstack/react-router" {
	interface FileRoutesByPath {
		"/api/audits/resume-deferred": {
			id: "/api/audits/resume-deferred";
			path: "/api/audits/resume-deferred";
			fullPath: "/api/audits/resume-deferred";
			preLoaderRoute: typeof import("./resume-deferred").Route;
			parentRoute: typeof import("../../__root").Route;
		};
	}
}

const resumeSchema = z
	.object({
		reference: z.string().min(1).max(200),
		authorizationToken: z.string().min(32).max(200),
	})
	.strict();

export const Route = createFileRoute("/api/audits/resume-deferred")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const body = await parseJsonBody(request, resumeSchema);
					const db = getAuditDb();

					await enforceRateLimit(db, {
						scope: "resume-deferred:ip",
						identifier: sha256Hex(clientIp(request)),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});

					const result = await resumeDeferredExecution(db, body);
					return Response.json(result, { headers: { "Cache-Control": "no-store" } });
				} catch (error) {
					if (error instanceof AuditConfigError) {
						return errorResponse(new ExecutionAuthorizationError("Deferred execution resume is unavailable."));
					}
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
