import { createFileRoute } from "@tanstack/react-router";
import { externalAuditStatusSchema } from "@workspace/lib/external-audits";
import { withApiHandlerMeta, withMethodGuard } from "@/lib/api/handler";
import { ExternalAuditAuthError, requireExternalAuditServiceToken } from "@/lib/auth/external-audit-auth";
import { findExternalAudit, loadExternalAuditUsage, projectExternalAudit } from "@/server/external-audits-core";

const endpointMeta = { kind: "endpoint", scopes: [], adminOnly: false } as const;

function errorResponse(error: unknown): Response {
	const status = error instanceof ExternalAuditAuthError ? 401 : 500;
	const code = error instanceof ExternalAuditAuthError ? error.code : "internal_error";
	const message = error instanceof Error && status < 500 ? error.message : "External audit lookup failed";
	return Response.json({ error: message, code }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/v1/external-audits/$reference")({
	server: {
		handlers: withMethodGuard({
			GET: withApiHandlerMeta(async ({ params, request }: { params: { reference: string }; request: Request }) => {
				try {
					requireExternalAuditServiceToken(request);
					if (!params.reference) {
						return Response.json(
							{ error: "Audit reference is required", code: "invalid_request" },
							{ status: 400, headers: { "Cache-Control": "no-store" } },
						);
					}
					const audit = await findExternalAudit(params.reference);
					if (!audit) {
						return Response.json(
							{ error: "External audit not found", code: "not_found" },
							{ status: 404, headers: { "Cache-Control": "no-store" } },
						);
					}
					const usage = await loadExternalAuditUsage(audit.externalRef);
					const response = externalAuditStatusSchema.parse(projectExternalAudit(audit, usage));
					return Response.json(response, {
						headers: { "Cache-Control": "no-store" },
					});
				} catch (error) {
					return errorResponse(error);
				}
			}, endpointMeta),
		}),
	},
});
