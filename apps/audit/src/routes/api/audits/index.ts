import { createFileRoute } from "@tanstack/react-router";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { enforceRateLimit } from "@/server/services/rate-limit";
import { submitAudit } from "@/server/services/submission";
import { normalizeContactEmail, submissionSchema } from "@/server/validation/submission";

export const Route = createFileRoute("/api/audits/")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const body = await parseJsonBody(request, submissionSchema);
					const db = getAuditDb();

					await enforceRateLimit(db, {
						scope: "submission:ip",
						identifier: sha256Hex(clientIp(request)),
						limit: AUDIT_LIMITS.submissionRateLimit,
						windowMs: AUDIT_LIMITS.submissionRateWindowMs,
					});
					await enforceRateLimit(db, {
						scope: "submission:email",
						identifier: sha256Hex(normalizeContactEmail(body.brandDetails.contactEmail)),
						limit: AUDIT_LIMITS.submissionRateLimit,
						windowMs: AUDIT_LIMITS.submissionRateWindowMs,
					});

					const result = await submitAudit(db, body);
					return Response.json(result, { status: 201 });
				} catch (error) {
					return errorResponse(error, { operation: "audit_submission" });
				}
			},
			GET: () => methodNotAllowed(["POST"]),
			PUT: () => methodNotAllowed(["POST"]),
			PATCH: () => methodNotAllowed(["POST"]),
			DELETE: () => methodNotAllowed(["POST"]),
		},
	},
});
