import { AuditConfigError } from "./env";

export type ProductAApiConfig = {
	baseUrl: string;
	serviceToken: string;
	requestTimeoutMs: number;
	pollIntervalMs: number;
	pollTimeoutMs: number;
};

function positiveInt(value: string | undefined, fallback: number, key: string): number {
	const trimmed = value?.trim();
	if (!trimmed) return fallback;
	const parsed = Number(trimmed);
	if (!Number.isSafeInteger(parsed) || parsed <= 0) {
		throw new AuditConfigError(`${key} must be a positive integer.`, key);
	}
	return parsed;
}

export function getProductAApiConfig(env: NodeJS.ProcessEnv = process.env): ProductAApiConfig {
	const rawUrl = env.AUDIT_PRODUCT_A_API_URL?.trim();
	if (!rawUrl) {
		throw new AuditConfigError(
			"AUDIT_PRODUCT_A_API_URL is required so Product B can delegate paid audits to Product A.",
			"AUDIT_PRODUCT_A_API_URL",
		);
	}
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		throw new AuditConfigError("AUDIT_PRODUCT_A_API_URL is not a valid URL.", "AUDIT_PRODUCT_A_API_URL");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new AuditConfigError("AUDIT_PRODUCT_A_API_URL must use http or https.", "AUDIT_PRODUCT_A_API_URL");
	}
	if (parsed.username || parsed.password) {
		throw new AuditConfigError("AUDIT_PRODUCT_A_API_URL must not contain credentials.", "AUDIT_PRODUCT_A_API_URL");
	}

	const serviceToken = env.AUDIT_PRODUCT_A_SERVICE_TOKEN?.trim();
	if (!serviceToken) {
		throw new AuditConfigError(
			"AUDIT_PRODUCT_A_SERVICE_TOKEN is required for Product B to call Product A.",
			"AUDIT_PRODUCT_A_SERVICE_TOKEN",
		);
	}

	return {
		baseUrl: rawUrl.replace(/\/+$/, ""),
		serviceToken,
		requestTimeoutMs: positiveInt(env.AUDIT_PRODUCT_A_REQUEST_TIMEOUT_MS, 20_000, "AUDIT_PRODUCT_A_REQUEST_TIMEOUT_MS"),
		pollIntervalMs: positiveInt(env.AUDIT_PRODUCT_A_POLL_INTERVAL_MS, 5_000, "AUDIT_PRODUCT_A_POLL_INTERVAL_MS"),
		pollTimeoutMs: positiveInt(env.AUDIT_PRODUCT_A_POLL_TIMEOUT_MS, 2_700_000, "AUDIT_PRODUCT_A_POLL_TIMEOUT_MS"),
	};
}

export function assertProductAExecutionConfigured(env: NodeJS.ProcessEnv = process.env): void {
	getProductAApiConfig(env);
}
