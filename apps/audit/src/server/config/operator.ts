import { AuditConfigError } from "./env";

export function requireOperatorAuthorizationToken(): string {
	const token = process.env.AUDIT_OPERATOR_AUTHORIZATION_TOKEN?.trim() ?? "";
	if (token.length < 32) {
		throw new AuditConfigError(
			"AUDIT_OPERATOR_AUTHORIZATION_TOKEN must contain at least 32 characters.",
			"AUDIT_OPERATOR_AUTHORIZATION_TOKEN",
		);
	}
	return token;
}
