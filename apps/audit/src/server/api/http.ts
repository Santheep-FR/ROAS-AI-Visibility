import { z } from "zod";
import "../config/env-file";
import { AuditConfigError } from "../config/env";
import { AUDIT_LIMITS } from "../config/limits";
import { ProviderRequestError } from "../providers/types";
import { AuditDomainError, RateLimitError, ValidationFailedError } from "../services/errors";
import { InvalidAuditUrlError } from "../validation/url";

const STATUS_BY_CODE: Record<string, number> = {
	validation_error: 400,
	duplicate_submission: 409,
	idempotency_conflict: 409,
	idempotency_in_progress: 409,
	invalid_transition: 409,
	budget_exhausted: 409,
	bright_data_disabled: 403,
	reservation_conflict: 409,
	access_denied: 404,
	not_found: 404,
	rate_limited: 429,
	execution_unauthorized: 403,
	job_claim_failed: 409,
	checkpoint_conflict: 409,
	settlement_failed: 409,
	trigger_unknown: 409,
	snapshot_pending: 409,
	report_not_ready: 409,
	invalid_webhook_signature: 400,
	payment_validation_failed: 400,
	payment_conflict: 409,
	checkout_unavailable: 409,
	payment_provider_error: 502,
	not_operational: 503,
	authentication: 502,
	invalid_request: 400,
	provider_outage: 502,
	network: 502,
	timeout: 504,
	data_validation: 502,
	cancellation: 408,
};

const SECRET_ENV_KEYS = [
	"AUDIT_DATABASE_URL",
	"DATABASE_URL",
	"AUDIT_ACCESS_TOKEN_PEPPER",
	"BRIGHTDATA_API_TOKEN",
	"AUDIT_OPENAI_API_KEY",
	"AUDIT_PRODUCT_A_SERVICE_TOKEN",
	"EXTERNAL_AUDIT_SERVICE_TOKENS",
	"AUDIT_EMAIL_API_KEY",
	"AUDIT_DEV_AUTHORIZATION_TOKEN",
	"AUDIT_OPERATOR_AUTHORIZATION_TOKEN",
	"STRIPE_SECRET_KEY",
	"STRIPE_WEBHOOK_SECRET",
] as const;

export type ErrorContext = {
	operation?: string;
};

export function jsonError(status: number, code: string, message: string, headers?: Record<string, string>): Response {
	return Response.json({ error: code, message }, { status, headers });
}

function statusFor(error: { code: string }): number {
	return STATUS_BY_CODE[error.code] ?? 400;
}

function hasStringCode(error: unknown): error is { code: string; message?: string } {
	return typeof error === "object" && error !== null && typeof (error as { code?: unknown }).code === "string";
}

function redactForLog(value: string): string {
	let redacted = value;
	for (const key of SECRET_ENV_KEYS) {
		const secret = process.env[key]?.trim();
		if (secret && secret.length >= 4) redacted = redacted.split(secret).join("[redacted]");
	}
	return redacted.replace(/\b(?:postgres(?:ql)?):\/\/[^\s"'`]+/gi, "[database-url-redacted]");
}

type LogMetadata = {
	code: string;
	className: string;
	configKey?: string;
	databaseCode?: string;
};

function errorMetadata(error: unknown): LogMetadata {
	if (error instanceof AuditConfigError) {
		return { code: error.code, className: error.name, configKey: error.key ?? "unknown" };
	}
	if (error instanceof AuditDomainError || error instanceof ProviderRequestError) {
		return { code: error.code, className: error.name };
	}
	if (error instanceof z.ZodError) {
		return { code: "validation_error", className: "ZodError" };
	}
	if (error instanceof InvalidAuditUrlError) {
		return { code: "validation_error", className: error.name };
	}
	if (hasStringCode(error)) {
		return {
			code: "database_error",
			className: error.constructor?.name ?? "unknown",
			databaseCode: error.code,
		};
	}
	return { code: "internal_error", className: error instanceof Error ? error.name : "unknown error" };
}

function logError(error: unknown, context: ErrorContext): void {
	const metadata = errorMetadata(error);
	const parts = [
		"[audit api] error",
		`operation=${context.operation ?? "unknown"}`,
		`code=${metadata.code}`,
		`class=${metadata.className}`,
	];
	if (metadata.configKey) parts.push(`configKey=${metadata.configKey}`);
	if (metadata.databaseCode) parts.push(`databaseCode=${metadata.databaseCode}`);

	const detail = error instanceof Error ? error.message : hasStringCode(error) ? error.message : String(error);
	if (detail) parts.push(`detail=${redactForLog(detail)}`);
	console.error(parts.join(" "));

	if (process.env.NODE_ENV !== "production" && error instanceof Error && error.stack) {
		console.error(redactForLog(error.stack));
	}
}

export function errorResponse(error: unknown, context: ErrorContext = {}): Response {
	logError(error, context);

	if (error instanceof z.ZodError) {
		const message = error.issues
			.map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
			.join("; ");
		return jsonError(400, "validation_error", message);
	}

	if (error instanceof InvalidAuditUrlError || error instanceof ValidationFailedError) {
		return jsonError(400, "validation_error", error.message);
	}

	if (error instanceof RateLimitError) {
		return jsonError(429, "rate_limited", error.message, { "Retry-After": String(error.retryAfterSeconds) });
	}

	if (error instanceof AuditDomainError || error instanceof ProviderRequestError) {
		return jsonError(statusFor(error), error.code, error.message);
	}

	if (error instanceof AuditConfigError) {
		return jsonError(500, error.code, "The audit service is not configured correctly. Please try again later.");
	}

	if (hasStringCode(error)) {
		return jsonError(500, "database_unavailable", "The audit service is temporarily unavailable. Please try again.");
	}

	return jsonError(500, "internal_error", "The audit service could not complete this request. Please try again.");
}

export async function parseJsonBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
	const declaredLength = Number(request.headers.get("content-length") ?? "0");
	if (declaredLength > AUDIT_LIMITS.maxRequestBytes) {
		throw new ValidationFailedError("Request body is too large.");
	}

	const text = await request.text();
	if (text.length > AUDIT_LIMITS.maxRequestBytes) {
		throw new ValidationFailedError("Request body is too large.");
	}

	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		throw new ValidationFailedError("Request body must be valid JSON.");
	}

	return schema.parse(raw);
}

export async function readRawBody(request: Request): Promise<string> {
	const declaredLength = Number(request.headers.get("content-length") ?? "0");
	if (declaredLength > AUDIT_LIMITS.maxRequestBytes) {
		throw new ValidationFailedError("Request body is too large.");
	}

	const text = await request.text();
	if (text.length > AUDIT_LIMITS.maxRequestBytes) {
		throw new ValidationFailedError("Request body is too large.");
	}
	return text;
}

export function methodNotAllowed(allowed: string[]): Response {
	return jsonError(405, "method_not_allowed", `This endpoint accepts ${allowed.join(", ")}.`, {
		Allow: allowed.join(", "),
	});
}

export function clientIp(request: Request): string {
	const forwarded = request.headers.get("x-forwarded-for");
	if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
	return request.headers.get("x-real-ip")?.trim() || "unknown";
}
