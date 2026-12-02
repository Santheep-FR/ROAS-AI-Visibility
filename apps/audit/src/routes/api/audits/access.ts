import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { redeemAccessToken } from "@/server/services/access";
import { enforceRateLimit } from "@/server/services/rate-limit";

const accessSchema = z.object({ accessToken: z.string().min(20).max(200) }).strict();

export const Route = createFileRoute("/api/audits/access")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const body = await parseJsonBody(request, accessSchema);
					const db = getAuditDb();
					const tokenKey = sha256Hex(body.accessToken);

					await enforceRateLimit(db, {
						scope: "access:ip",
						identifier: sha256Hex(clientIp(request)),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});
					await enforceRateLimit(db, {
						scope: "access:token",
						identifier: tokenKey,
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});

					const detail = await redeemAccessToken(db, body.accessToken);
					return Response.json(detail, { headers: { "Cache-Control": "no-store" } });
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
