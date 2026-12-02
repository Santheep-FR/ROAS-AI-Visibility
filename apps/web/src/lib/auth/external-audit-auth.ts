import { timingSafeStringEqual } from "./policies";

export class ExternalAuditAuthError extends Error {
	readonly status = 401;
	readonly code = "unauthorized";

	constructor() {
		super("Invalid external audit service token");
		this.name = "ExternalAuditAuthError";
	}
}

export function requireExternalAuditServiceToken(request: Request): void {
	const header = request.headers.get("authorization");
	if (!header?.startsWith("Bearer ")) throw new ExternalAuditAuthError();

	const token = header.slice(7).trim();
	const configured = (process.env.EXTERNAL_AUDIT_SERVICE_TOKENS ?? "")
		.split(",")
		.map((value) => value.trim())
		.filter((value) => value.length > 0);

	if (configured.length === 0 || !configured.some((candidate) => timingSafeStringEqual(candidate, token))) {
		throw new ExternalAuditAuthError();
	}
}
