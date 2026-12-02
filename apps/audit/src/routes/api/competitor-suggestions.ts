import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { suggestCompetitors } from "@/server/services/ai-suggestions";
import { enforceRateLimit } from "@/server/services/rate-limit";

declare module "@tanstack/react-router" {
	interface FileRoutesByPath {
		"/api/competitor-suggestions": {
			id: "/api/competitor-suggestions";
			path: "/api/competitor-suggestions";
			fullPath: "/api/competitor-suggestions";
			preLoaderRoute: typeof import("./competitor-suggestions").Route;
			parentRoute: typeof import("../__root").Route;
		};
	}
}

const brandProfileSchema = z
	.object({
		name: z.string().trim().max(120),
		category: z.string().trim().max(120),
		description: z.string().trim().max(2_000),
		products: z.array(z.string().trim().max(120)).max(20),
		services: z.array(z.string().trim().max(120)).max(20),
	})
	.strict();

const suggestionSchema = z
	.object({
		brandDetails: z
			.object({
				websiteUrl: z.string().trim().min(1).max(2048),
				country: z.string().trim().max(120),
			})
			.strict(),
		brandProfile: brandProfileSchema.nullable(),
	})
	.strict();

export const Route = createFileRoute("/api/competitor-suggestions")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const body = await parseJsonBody(request, suggestionSchema);
					const db = getAuditDb();
					await enforceRateLimit(db, {
						scope: "ai-suggestion:ip",
						identifier: sha256Hex(clientIp(request)),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});

					const suggestions = await suggestCompetitors(body);
					return Response.json({ suggestions }, { headers: { "Cache-Control": "no-store" } });
				} catch (error) {
					return errorResponse(error, { operation: "competitor-suggestions" });
				}
			},
			GET: () => methodNotAllowed(["POST"]),
			PUT: () => methodNotAllowed(["POST"]),
			PATCH: () => methodNotAllowed(["POST"]),
			DELETE: () => methodNotAllowed(["POST"]),
		},
	},
});
