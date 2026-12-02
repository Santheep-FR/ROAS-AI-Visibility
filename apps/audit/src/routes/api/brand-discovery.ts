import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientIp, errorResponse, methodNotAllowed, parseJsonBody } from "@/server/api/http";
import { AUDIT_LIMITS } from "@/server/config/limits";
import { getAuditDb } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto";
import { BrandDiscoveryError, discoverBrandFromWebsite } from "@/server/services/brand-discovery";
import { ValidationFailedError } from "@/server/services/errors";
import { enforceRateLimit } from "@/server/services/rate-limit";

declare module "@tanstack/react-router" {
	interface FileRoutesByPath {
		"/api/brand-discovery": {
			id: "/api/brand-discovery";
			path: "/api/brand-discovery";
			fullPath: "/api/brand-discovery";
			preLoaderRoute: typeof import("./brand-discovery").Route;
			parentRoute: typeof import("../__root").Route;
		};
	}
}

const discoverySchema = z
	.object({
		websiteUrl: z.string().trim().min(1).max(2048),
	})
	.strict();

function unavailableDiscovery(message: string) {
	return Response.json(
		{
			profile: { name: "", category: "", description: "", products: [], services: [] },
			page: null,
			missingFields: ["name", "category", "description"],
			warnings: [message],
		},
		{ headers: { "Cache-Control": "no-store" } },
	);
}

export const Route = createFileRoute("/api/brand-discovery")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					const body = await parseJsonBody(request, discoverySchema);
					const db = getAuditDb();
					await enforceRateLimit(db, {
						scope: "discovery:ip",
						identifier: sha256Hex(clientIp(request)),
						limit: AUDIT_LIMITS.accessRateLimit,
						windowMs: AUDIT_LIMITS.accessRateWindowMs,
					});

					const result = await discoverBrandFromWebsite(body.websiteUrl);
					return Response.json(result, { headers: { "Cache-Control": "no-store" } });
				} catch (error) {
					if (error instanceof ValidationFailedError) return errorResponse(error);
					if (error instanceof BrandDiscoveryError) return unavailableDiscovery(error.message);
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
