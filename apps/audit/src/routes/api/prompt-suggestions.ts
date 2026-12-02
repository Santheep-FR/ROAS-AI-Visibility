import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { suggestPrompts } from "@/server/services/ai-suggestions";
import { enforceRateLimit } from "@/server/services/rate-limit";

declare module "@tanstack/react-router" {
	interface FileRoutesByPath {
		"/api/prompt-suggestions": {
			id: "/api/prompt-suggestions";
			path: "/api/prompt-suggestions";
			fullPath: "/api/prompt-suggestions";
			preLoaderRoute: typeof import("./prompt-suggestions").Route;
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
		competitors: z
			.array(
				z
					.object({
						name: z.string().trim().max(120),
						websiteUrl: z.string().trim().max(2048),
					})
					.strict(),
			)
			.max(AUDIT_LIMITS.maxCompetitors),
		prompts: z.array(z.string().trim().max(320)).max(AUDIT_LIMITS.maxPrompts),
	})
	.strict();

export const Route = createFileRoute("/api/prompt-suggestions")({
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

					const suggestions = await suggestPrompts(body, body.prompts);
					return Response.json({ suggestions }, { headers: { "Cache-Control": "no-store" } });
				} catch (error) {
					return errorResponse(error, { operation: "prompt-suggestions" });
				}
			},
			GET: () => methodNotAllowed(["POST"]),
			PUT: () => methodNotAllowed(["POST"]),
			PATCH: () => methodNotAllowed(["POST"]),
			DELETE: () => methodNotAllowed(["POST"]),
		},
	},
});
