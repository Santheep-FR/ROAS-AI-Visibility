import { createFileRoute } from "@tanstack/react-router";
import { externalAuditStartResponseSchema } from "@workspace/lib/external-audits";
import { withApiHandlerMeta, withMethodGuard } from "@/lib/api/handler";
import { ExternalAuditAuthError, requireExternalAuditServiceToken } from "@/lib/auth/external-audit-auth";
import {
	createExternalAudit,
	ExternalAuditRequestError,
	externalAuditBody,
	loadExternalAuditUsage,
	normalizeExternalAuditCountry,
	projectExternalAudit,
} from "@/server/external-audits-core";

const endpointMeta = { kind: "endpoint", scopes: [], adminOnly: false } as const;

function errorResponse(error: unknown): Response {
	const status =
		error instanceof ExternalAuditAuthError ? 401 : error instanceof ExternalAuditRequestError ? error.status : 500;
	const code =
		error instanceof ExternalAuditAuthError
			? error.code
			: error instanceof ExternalAuditRequestError
				? error.code
				: "internal_error";
	const message = error instanceof Error && status < 500 ? error.message : "External audit request failed";
	return Response.json({ error: message, code }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/v1/external-audits/")({
	server: {
		handlers: withMethodGuard({
			POST: withApiHandlerMeta(async ({ request }: { request: Request }) => {
				try {
					requireExternalAuditServiceToken(request);
					const parsed = externalAuditBody.safeParse(await request.json());
					if (!parsed.success) {
						return Response.json(
							{ error: "Invalid external audit request", code: "invalid_request", details: parsed.error.flatten() },
							{ status: 400, headers: { "Cache-Control": "no-store" } },
						);
					}
					const targetCountry = normalizeExternalAuditCountry(parsed.data.targetCountry);
					if (!targetCountry) {
						return Response.json(
							{ error: "targetCountry must be a supported country name or ISO alpha-2 code", code: "invalid_request" },
							{ status: 400, headers: { "Cache-Control": "no-store" } },
						);
					}
					const { audit, created } = await createExternalAudit({ ...parsed.data, targetCountry });
					const usage = await loadExternalAuditUsage(audit.externalRef);
					const response = externalAuditStartResponseSchema.parse({
						...projectExternalAudit(audit, usage),
						created,
					});
					return Response.json(response, {
						status: created ? 201 : 200,
						headers: { "Cache-Control": "no-store" },
					});
				} catch (error) {
					return errorResponse(error);
				}
			}, endpointMeta),
		}),
	},
});
