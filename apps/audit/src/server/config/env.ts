export class AuditConfigError extends Error {
	readonly code = "server_configuration";

	constructor(
		message: string,
		readonly key?: string,
	) {
		super(message);
		this.name = "AuditConfigError";
	}
}

export function requireAuditDatabaseUrl(): string {
	const url = process.env.AUDIT_DATABASE_URL?.trim();

	if (!url) {
		throw new AuditConfigError(
			"AUDIT_DATABASE_URL is required. Product B uses a dedicated database connection and never falls back to DATABASE_URL.",
			"AUDIT_DATABASE_URL",
		);
	}

	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new AuditConfigError("AUDIT_DATABASE_URL is not a valid URL.", "AUDIT_DATABASE_URL");
	}

	if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
		throw new AuditConfigError(
			"AUDIT_DATABASE_URL must use the postgres or postgresql protocol.",
			"AUDIT_DATABASE_URL",
		);
	}

	return url;
}

export function getAccessTokenPepper(): string {
	return process.env.AUDIT_ACCESS_TOKEN_PEPPER?.trim() ?? "";
}

export function requireAuditAppBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
	const value = env.AUDIT_APP_BASE_URL?.trim();
	if (!value) {
		throw new AuditConfigError("AUDIT_APP_BASE_URL is required.", "AUDIT_APP_BASE_URL");
	}

	let parsed: URL;
	try {
		parsed = new URL(value);
	} catch {
		throw new AuditConfigError("AUDIT_APP_BASE_URL must be a valid URL.", "AUDIT_APP_BASE_URL");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new AuditConfigError("AUDIT_APP_BASE_URL must use http or https.", "AUDIT_APP_BASE_URL");
	}
	return parsed.origin;
}
