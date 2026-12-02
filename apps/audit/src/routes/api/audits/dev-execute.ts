import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AuditConfigError } from "@/server/config/env";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { assertProductAExecutionConfigured } from "@/server/config/product-a";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { startDevelopmentExecution } from "@/server/services/development-execution";
import { ExecutionAuthorizationError } from "@/server/services/errors";
import { enforceRateLimit } from "@/server/services/rate-limit";

declare module "@tanstack/react-router" {
	interface FileRoutesByPath {
		"/api/audits/dev-execute": {
			id: "/api/audits/dev-execute";
			path: "/api/audits/dev-execute";
			fullPath: "/api/audits/dev-execute";
			preLoaderRoute: typeof import("./dev-execute").Route;
			parentRoute: typeof import("../../__root").Route;
		};
	}
}

const devExecuteSchema = z
	.object({
		accessToken: z.string().min(20).max(200),
		authorizationToken: z.string().min(32).max(200),
	})
	.strict();

export const Route = createFileRoute("/api/audits/dev-execute")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const body = await parseJsonBody(request, devExecuteSchema);
					assertProductAExecutionConfigured();
					const db = getAuditDb();

					await enforceRateLimit(db, {
						scope: "dev-execute:ip",
						identifier: sha256Hex(clientIp(request)),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});

					const result = await startDevelopmentExecution(db, {
						accessToken: body.accessToken,
						authorizationToken: body.authorizationToken,
					});
					return Response.json(result, { headers: { "Cache-Control": "no-store" } });
				} catch (error) {
					if (error instanceof AuditConfigError) {
						return errorResponse(new ExecutionAuthorizationError("Development execution is unavailable."));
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
