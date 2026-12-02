import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { generateAuthorizedReport, reportResponse } from "@/server/reports/report-service";
import { enforceRateLimit } from "@/server/services/rate-limit";

const reportSchema = z.object({ accessToken: z.string().min(20).max(200) }).strict();

export const Route = createFileRoute("/api/audits/report")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const body = await parseJsonBody(request, reportSchema);
					const db = getAuditDb();
					const tokenKey = sha256Hex(body.accessToken);

					await enforceRateLimit(db, {
						scope: "report:ip",
						identifier: sha256Hex(clientIp(request)),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});
					await enforceRateLimit(db, {
						scope: "report:token",
						identifier: tokenKey,
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});

					const report = await generateAuthorizedReport(db, body.accessToken);
					return reportResponse(report);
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
