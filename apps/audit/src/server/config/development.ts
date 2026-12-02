import { AuditConfigError } from "./env";

export const DEV_EXECUTION_ACTOR = "developer";

export function isExplicitDevelopmentEnvironment(): boolean {
	return process.env.AUDIT_ENV?.trim() === "development" && process.env.NODE_ENV !== "production";
}

export function isDevelopmentExecutionEnabled(): boolean {
	return isExplicitDevelopmentEnvironment() && process.env.AUDIT_DEV_EXECUTION === "1";
}

export function requireDevelopmentAuthorizationToken(): string {
	if (!isDevelopmentExecutionEnabled()) {
		throw new AuditConfigError("Development execution is disabled.", "AUDIT_DEV_EXECUTION");
	}

	const token = process.env.AUDIT_DEV_AUTHORIZATION_TOKEN?.trim() ?? "";
	if (token.length < 32) {
		throw new AuditConfigError(
			"AUDIT_DEV_AUTHORIZATION_TOKEN must contain at least 32 characters.",
			"AUDIT_DEV_AUTHORIZATION_TOKEN",
		);
	}

	return token;
}
