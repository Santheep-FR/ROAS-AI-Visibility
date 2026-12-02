import type {
	AiCompetitorSuggestion,
	AiPromptSuggestion,
	AuditState,
	BrandDiscovery,
	CompetitorSuggestionInput,
	PromptSuggestionInput,
} from "./audit-types";

export type SubmitAuditResponse = {
	reference: string;
	status: string;
	accessToken: string;
	expiresAt: string;
};

export type CheckoutResponse = {
	url: string;
	checkoutSessionId: string;
};

export type AuditAccessResponse = {
	reference: string;
	status: string;
	createdAt: string;
	brand: {
		brandName: string;
		websiteUrl: string;
		category: string;
		country: string;
		description: string;
		contactEmailMasked: string;
	};
	competitors: { name: string; websiteUrl: string }[];
	prompts: string[];
	platforms: string[];
};

export type EmailDeliveryStatus = "not_queued" | "queued" | "sending" | "sent" | "failed";

export type AuditPaymentVerification = {
	status: string;
	verified: boolean;
	outcome: "paid" | "no_payment_required" | null;
	verifiedAt: string | null;
	failureCode: string | null;
};

export type AuditExecutionDeferral = {
	deferred: boolean;
	reason: string | null;
	deferredAt: string | null;
	resumed: boolean;
	resumedAt: string | null;
};

export const REPORT_ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,200}$/;

export function isValidReportAccessToken(token: string): boolean {
	return REPORT_ACCESS_TOKEN_PATTERN.test(token);
}

export type AuditStatusResponse = {
	reference: string;
	status: string;
	createdAt: string;
	brand: {
		brandName: string;
		websiteUrl: string;
		category: string;
		country: string;
		description: string;
		contactEmailMasked: string;
	};
	competitors: { name: string; websiteUrl: string }[];
	prompts: string[];
	platforms: string[];
	progress: {
		stage: string;
		totalPrompts: number;
		completedPrompts: number;
		failedPrompts: number;
		pendingPrompts: number;
		platformProgressJson: Record<string, unknown>;
		researchProgressJson: Record<string, unknown>;
		budgetJson: Record<string, unknown>;
		coverage: "complete" | "partial" | "incomplete";
		failureReason: string | null;
		lastCheckpointKey: string | null;
		requestAttempts: number;
		startedAt: string | null;
		finishedAt: string | null;
		updatedAt: string;
	} | null;
	job: {
		id: string;
		status: string;
		attemptCount: number;
		maxAttempts: number;
		lastError: string | null;
		startedAt: string | null;
		finishedAt: string | null;
	} | null;
	providers: Record<
		string,
		{ label: string; operational: boolean; executionSource: string; missingCredentials: string[] }
	>;
	report: {
		ready: boolean;
		reasons: string[];
	};
	email: {
		status: EmailDeliveryStatus;
		sentAt: string | null;
	};
	payment: AuditPaymentVerification;
	execution: AuditExecutionDeferral;
};

export class AuditApiError extends Error {
	constructor(
		public readonly code: string,
		message: string,
		public readonly retryAfterSeconds: number | null = null,
	) {
		super(message);
		this.name = "AuditApiError";
	}
}

function readRetryAfter(response: Response): number | null {
	const raw = response.headers.get("Retry-After");
	if (raw === null) return null;
	const seconds = Number(raw.trim());
	return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : null;
}

async function readError(response: Response): Promise<AuditApiError> {
	const retryAfterSeconds = readRetryAfter(response);
	try {
		const body = (await response.json()) as { error?: string; message?: string };
		return new AuditApiError(
			body.error ?? "request_failed",
			body.message ?? "The request could not be completed.",
			retryAfterSeconds,
		);
	} catch {
		return new AuditApiError("request_failed", "The request could not be completed.", retryAfterSeconds);
	}
}

const SAFE_ERROR_MESSAGES: Readonly<Record<string, string>> = Object.freeze({
	request_failed: "The request could not be completed. Please try again.",
	internal_error: "The audit service could not complete this request. Please try again.",
	server_configuration: "The audit service is not configured correctly. Please try again later.",
	database_unavailable: "The audit service is temporarily unavailable. Please try again.",
	rate_limited: "Too many requests. Please try again later.",
	validation_error: "Check your details and try again.",
	duplicate_submission: "An identical audit was already submitted today.",
	idempotency_conflict: "This submission key was already used with different details.",
	idempotency_in_progress: "A submission with this key is still being processed.",
	access_denied: "The audit is unavailable or the access link is invalid.",
	not_found: "The audit was not found.",
	report_not_ready: "The report is not ready to download yet.",
	checkout_unavailable: "This audit is not available for checkout.",
	payment_validation_failed: "The payment details could not be verified. Please try again.",
	payment_provider_error: "The payment provider is temporarily unavailable. Please try again.",
	not_operational: "AI suggestions are unavailable because the service is not configured correctly.",
	authentication: "AI suggestions are unavailable because the provider rejected the configured credentials.",
	invalid_request: "The AI suggestion request could not be completed. Please try again.",
	provider_outage: "The AI provider is temporarily unavailable. Please try again.",
	network: "The AI provider could not be reached. Please try again.",
	timeout: "The AI provider took too long to respond. Please try again.",
	data_validation: "The AI provider returned unusable suggestions. Please try again.",
	cancellation: "The AI suggestion request was cancelled.",
});

export function auditErrorMessage(error: unknown): string {
	if (error instanceof AuditApiError) {
		const fallback = SAFE_ERROR_MESSAGES[error.code] ?? SAFE_ERROR_MESSAGES.request_failed;
		return error.message && error.code in SAFE_ERROR_MESSAGES ? error.message : fallback;
	}

	if (error instanceof Error && error.name === "AbortError") {
		return "The request was cancelled.";
	}

	return "The submission could not be completed. Please try again.";
}

export async function discoverBrand(websiteUrl: string, signal?: AbortSignal): Promise<BrandDiscovery> {
	const response = await fetch("/api/brand-discovery", {
		body: JSON.stringify({ websiteUrl }),
		headers: { "Content-Type": "application/json" },
		method: "POST",
		signal,
	});

	if (!response.ok) throw await readError(response);
	return (await response.json()) as BrandDiscovery;
}

export async function suggestCompetitors(
	input: CompetitorSuggestionInput,
	signal?: AbortSignal,
): Promise<AiCompetitorSuggestion[]> {
	const response = await fetch("/api/competitor-suggestions", {
		body: JSON.stringify(input),
		headers: { "Content-Type": "application/json" },
		method: "POST",
		signal,
	});

	if (!response.ok) throw await readError(response);
	const body = (await response.json()) as { suggestions?: unknown };
	if (!Array.isArray(body.suggestions)) throw new AuditApiError("data_validation", "Invalid suggestions response.");
	return body.suggestions as AiCompetitorSuggestion[];
}

export async function suggestPrompts(
	input: PromptSuggestionInput & { prompts: string[] },
	signal?: AbortSignal,
): Promise<AiPromptSuggestion[]> {
	const response = await fetch("/api/prompt-suggestions", {
		body: JSON.stringify(input),
		headers: { "Content-Type": "application/json" },
		method: "POST",
		signal,
	});

	if (!response.ok) throw await readError(response);
	const body = (await response.json()) as { suggestions?: unknown };
	if (!Array.isArray(body.suggestions)) throw new AuditApiError("data_validation", "Invalid suggestions response.");
	return body.suggestions as AiPromptSuggestion[];
}

export async function submitAudit(
	state: AuditState,
	idempotencyKey: string,
	signal?: AbortSignal,
): Promise<SubmitAuditResponse> {
	const response = await fetch("/api/audits/", {
		body: JSON.stringify({
			idempotencyKey,
			brandDetails: state.brandDetails,
			brandProfile: state.brandProfile,
			discoveryPage: state.discoveryPage,
			competitors: state.competitors.map(({ name, websiteUrl }) => ({ name, websiteUrl })),
			prompts: state.prompts,
		}),
		headers: { "Content-Type": "application/json" },
		method: "POST",
		signal,
	});

	if (!response.ok) throw await readError(response);
	return (await response.json()) as SubmitAuditResponse;
}

export async function createAuditCheckout(accessToken: string, signal?: AbortSignal): Promise<CheckoutResponse> {
	const response = await fetch("/api/audits/checkout", {
		body: JSON.stringify({ accessToken }),
		headers: { "Content-Type": "application/json" },
		method: "POST",
		signal,
	});

	if (!response.ok) throw await readError(response);
	return (await response.json()) as CheckoutResponse;
}

export async function fetchAuditAccess(accessToken: string, signal?: AbortSignal): Promise<AuditAccessResponse> {
	const response = await fetch("/api/audits/access", {
		body: JSON.stringify({ accessToken }),
		headers: { "Content-Type": "application/json" },
		method: "POST",
		signal,
	});

	if (!response.ok) throw await readError(response);
	return (await response.json()) as AuditAccessResponse;
}

export async function fetchAuditStatus(accessToken: string, signal?: AbortSignal): Promise<AuditStatusResponse> {
	const response = await fetch("/api/audits/status", {
		body: JSON.stringify({ accessToken }),
		headers: { "Content-Type": "application/json" },
		method: "POST",
		signal,
	});

	if (!response.ok) throw await readError(response);
	return (await response.json()) as AuditStatusResponse;
}

export type AuditReportPdfResponse = {
	blob: Blob;
	filename: string;
};

export async function fetchAuditReportPdf(accessToken: string, signal?: AbortSignal): Promise<AuditReportPdfResponse> {
	const response = await fetch("/api/audits/report", {
		body: JSON.stringify({ accessToken }),
		headers: { "Content-Type": "application/json" },
		method: "POST",
		signal,
	});

	if (!response.ok) throw await readError(response);
	const disposition = response.headers.get("Content-Disposition") ?? "";
	const match = /filename="([^"]+)"/.exec(disposition);
	const filename = match?.[1] ?? "ai-visibility-analysis.pdf";
	return {
		blob: await response.blob(),
		filename: /^[A-Za-z0-9._-]+$/.test(filename) ? filename : "ai-visibility-analysis.pdf",
	};
}

export function createIdempotencyKey(): string {
	return crypto.randomUUID();
}
