import {
	externalAuditErrorSchema,
	externalAuditResponseSchema,
	externalAuditResultSchema,
} from "@workspace/audit-contract/external-audits";
import { z } from "zod";
import { getProductAApiConfig, type ProductAApiConfig } from "../config/product-a";

export type ProductAExternalAuditCompetitor = {
	name: string;
	websiteUrl: string;
};

export type ProductAExternalAuditRequest = {
	reference: string;
	idempotencyKey: string;
	configHash: string;
	paymentEventRef: string;
	customerEmail: string;
	brandName: string;
	brandWebsite: string;
	targetCountry: string;
	competitors: ProductAExternalAuditCompetitor[];
	prompts: string[];
	platforms: string[];
	runsPerPrompt: number;
};

export type ProductAExternalAuditSentiment = "positive" | "negative" | "unknown";

export type ProductAExternalAuditFailedRun = {
	prompt: string;
	platformId: string;
	provider?: string;
	model?: string;
	runNumber?: number;
	error?: string;
};

export type ProductAExternalAuditCitation = {
	url: string;
	title?: string;
	domain: string;
	citationIndex: number | null;
};

export type ProductAExternalAuditRun = {
	prompt: string;
	platformId: string;
	provider: string;
	model: string;
	version: string | null;
	webSearchEnabled: boolean;
	status: "succeeded" | "failed";
	textContent: string;
	rawOutput: unknown;
	webQueries: string[];
	brandMentioned: boolean;
	competitorsMentioned: string[];
	brandSentiment?: ProductAExternalAuditSentiment | null;
	competitorSentiments?: Record<string, ProductAExternalAuditSentiment>;
	citations: ProductAExternalAuditCitation[];
};

export type ProductAExternalAuditUsageEvent = {
	id: string;
	eventType: "external_audit_run" | "external_audit_run_failed";
	provider: string | null;
	model: string | null;
	webSearchEnabled: boolean;
	units: number;
	estimatedCostUsd: string | null;
	actualCostUsd: string | null;
	costBasis: "estimated" | "actual";
	createdAt: string;
};

export type ProductAExternalAuditUsageSummary = {
	schemaVersion: 1;
	reference: string;
	costBasis: "estimated" | "actual";
	events: ProductAExternalAuditUsageEvent[];
	estimatedCostUsd: string;
	actualCostUsd: string | null;
};

export type ProductAExternalAuditResult = {
	schemaVersion: 1;
	reference: string;
	brandName: string;
	brandWebsite: string;
	targetCountry: string;
	competitors: ProductAExternalAuditCompetitor[];
	prompts: string[];
	platforms: string[];
	runsPerPrompt: number;
	expectedRuns: number;
	successfulRuns: number;
	failedRuns: number;
	failedPrompts: number;
	failedPromptTexts?: string[];
	failedRunDetails?: ProductAExternalAuditFailedRun[];
	coverage: "complete" | "partial" | "incomplete";
	runs: ProductAExternalAuditRun[];
	usage?: ProductAExternalAuditUsageSummary;
	generatedAt: string;
};

export type ProductAExternalAuditStatus = "pending" | "processing" | "completed" | "failed";

export type ProductAExternalAuditResponse = {
	reference: string;
	status: ProductAExternalAuditStatus;
	progress: number;
	configHash: string;
	platforms: string[];
	runsPerPrompt: number;
	createdAt: string;
	completedAt: string | null;
	error: string | null;
	result: ProductAExternalAuditResult | null;
	created?: boolean;
};

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

export type ProductARequestPhase = "post" | "get";

export type ProductAResponseDiagnostics = {
	phase: ProductARequestPhase;
	status: number | null;
	contentType: string | null;
	preview: string | null;
};

export type ProductAClientDependencies = {
	config?: ProductAApiConfig;
	fetchImpl?: FetchImpl;
	signal?: AbortSignal;
	sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
	now?: () => number;
};

export class ProductAClientError extends Error {
	readonly code: string;
	readonly status: number | null;
	readonly retryable: boolean;
	readonly diagnostics?: ProductAResponseDiagnostics;

	constructor(
		message: string,
		code: string,
		status: number | null = null,
		retryable = false,
		diagnostics?: ProductAResponseDiagnostics,
	) {
		super(message);
		this.name = "ProductAClientError";
		this.code = code;
		this.status = status;
		this.retryable = retryable;
		this.diagnostics = diagnostics;
	}
}

export function productAClientErrorReason(error: ProductAClientError): string {
	const diagnostics = error.diagnostics;
	if (!diagnostics) return error.code;
	return `${error.code} (${diagnostics.phase.toUpperCase()} ${diagnostics.status ?? "network"})`;
}

const TRANSIENT_ATTEMPTS = 2;
const RETRY_DELAY_MS = 250;
const PREVIEW_LENGTH = 160;
const statusEnvelopeSchema = externalAuditResponseSchema.extend({ result: z.unknown().nullable() }).strict();

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function redactPreview(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const flattened = trimmed.replace(/\s+/gu, " ").slice(0, PREVIEW_LENGTH);
	const redacted = flattened
		.replace(/Bearer\s+[^\s"'`]+/giu, "Bearer [Redacted]")
		.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gu, "[Token]")
		.replace(
			/\b(authorization|service[_-]?token|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|credential)s?\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;}]+)/giu,
			"$1[Redacted]",
		)
		.replace(/\b(customerEmail|email)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;}]+)/giu, "$1[Redacted]")
		.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^/\s"']+:[^@\s"']+@[^\s"']+/giu, "[URL]")
		.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, "[Email]");
	return `${redacted}${trimmed.length > PREVIEW_LENGTH ? "…" : ""}`;
}

function responseDiagnostics(
	phase: ProductARequestPhase,
	response: Response,
	raw: string,
): ProductAResponseDiagnostics {
	return {
		phase,
		status: response.status,
		contentType: response.headers.get("content-type"),
		preview: redactPreview(raw),
	};
}

function parseJsonBody(raw: string, diagnostics: ProductAResponseDiagnostics): unknown {
	if (!raw.trim()) {
		throw new ProductAClientError(
			"Product A returned an empty response.",
			"invalid_response",
			diagnostics.status,
			false,
			{
				...diagnostics,
				preview: null,
			},
		);
	}
	try {
		return JSON.parse(raw) as unknown;
	} catch {
		throw new ProductAClientError(
			"Product A returned invalid JSON.",
			"invalid_response",
			diagnostics.status,
			false,
			diagnostics,
		);
	}
}

function tryParseJson(raw: string): unknown {
	try {
		return raw.trim() ? (JSON.parse(raw) as unknown) : null;
	} catch {
		return null;
	}
}

function parseResult(value: unknown, diagnostics?: ProductAResponseDiagnostics): ProductAExternalAuditResult | null {
	if (value === null || value === undefined) return null;
	const parsed = externalAuditResultSchema.safeParse(value);
	if (!parsed.success) {
		throw new ProductAClientError(
			"Product A returned an invalid result.",
			"invalid_result",
			diagnostics?.status ?? null,
			false,
			diagnostics,
		);
	}
	return parsed.data as ProductAExternalAuditResult;
}

function parseStatus(value: unknown, diagnostics?: ProductAResponseDiagnostics): ProductAExternalAuditResponse {
	if (isRecord(value) && (value.platforms === undefined || value.runsPerPrompt === undefined)) {
		throw new ProductAClientError(
			"Product A returned an incomplete status.",
			"config_conflict",
			diagnostics?.status ?? null,
			false,
			diagnostics,
		);
	}
	const parsed = statusEnvelopeSchema.safeParse(value);
	if (!parsed.success) {
		throw new ProductAClientError(
			"Product A returned an invalid response.",
			"invalid_response",
			diagnostics?.status ?? null,
			false,
			diagnostics,
		);
	}
	return {
		...(parsed.data as Omit<ProductAExternalAuditResponse, "result">),
		result: parseResult(parsed.data.result, diagnostics),
	};
}

async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) return;
	await new Promise<void>((resolve) => {
		let onAbort: () => void;
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function requestHeaders(config: ProductAApiConfig, provided?: HeadersInit): Headers {
	const headers = new Headers(provided);
	headers.set("Authorization", `Bearer ${config.serviceToken}`);
	headers.set("Content-Type", "application/json");
	headers.set("Accept", "application/json");
	return headers;
}

function responseError(response: Response, raw: string, diagnostics: ProductAResponseDiagnostics): ProductAClientError {
	const parsed = externalAuditErrorSchema.safeParse(tryParseJson(raw));
	const code = parsed.success ? parsed.data.code : "request_failed";
	const message = parsed.success ? parsed.data.error : `Product A returned ${response.status}`;
	return new ProductAClientError(
		message,
		code,
		response.status,
		response.status >= 500 || response.status === 429,
		diagnostics,
	);
}

function requestError(
	error: unknown,
	phase: ProductARequestPhase,
	externalSignal: AbortSignal | undefined,
	controllerSignal: AbortSignal,
): ProductAClientError {
	if (error instanceof ProductAClientError) return error;
	const diagnostics: ProductAResponseDiagnostics = {
		phase,
		status: null,
		contentType: null,
		preview: null,
	};
	if (externalSignal?.aborted) {
		return new ProductAClientError("The Product A request was aborted.", "aborted", null, false, diagnostics);
	}
	if (controllerSignal.aborted || (error instanceof Error && error.name === "AbortError")) {
		return new ProductAClientError("The Product A request timed out.", "timeout", null, true, diagnostics);
	}
	if (error instanceof SyntaxError) {
		return new ProductAClientError("Product A returned invalid JSON.", "invalid_response", null, false, diagnostics);
	}
	return new ProductAClientError("Product A request failed.", "request_failed", null, true, diagnostics);
}

function logProductAError(error: ProductAClientError): void {
	const diagnostics = error.diagnostics;
	console.error(`[product-a-client] ${diagnostics?.phase ?? "unknown"} request failed: ${error.code}`, {
		status: diagnostics?.status ?? error.status,
		contentType: diagnostics?.contentType ?? null,
		preview: diagnostics?.preview ?? null,
	});
}

type RequestJsonResult = { body: unknown; diagnostics: ProductAResponseDiagnostics };

async function requestJson(
	url: string,
	init: RequestInit,
	config: ProductAApiConfig,
	dependencies: ProductAClientDependencies,
	phase: ProductARequestPhase,
): Promise<RequestJsonResult> {
	const fetchImpl = dependencies.fetchImpl ?? fetch;
	const sleep = dependencies.sleep ?? defaultSleep;
	const externalSignal = dependencies.signal;

	for (let attempt = 1; attempt <= TRANSIENT_ATTEMPTS; attempt += 1) {
		const controller = new AbortController();
		const onAbort = () => controller.abort();
		const timeout = setTimeout(onAbort, config.requestTimeoutMs);
		if (externalSignal?.aborted) controller.abort();
		else externalSignal?.addEventListener("abort", onAbort, { once: true });

		try {
			const response = await fetchImpl(url, {
				...init,
				signal: controller.signal,
				headers: requestHeaders(config, init.headers),
			});
			const raw = await response.text();
			const diagnostics = responseDiagnostics(phase, response, raw);
			if (!response.ok) throw responseError(response, raw, diagnostics);
			return { body: parseJsonBody(raw, diagnostics), diagnostics };
		} catch (error) {
			const clientError = requestError(error, phase, externalSignal, controller.signal);
			if (phase === "get" && clientError.retryable && attempt < TRANSIENT_ATTEMPTS) {
				await sleep(RETRY_DELAY_MS, externalSignal);
				continue;
			}
			logProductAError(clientError);
			throw clientError;
		} finally {
			clearTimeout(timeout);
			externalSignal?.removeEventListener("abort", onAbort);
		}
	}

	throw new Error("Unreachable Product A request state.");
}

export function assertProductAUsageMatchesRequest(
	usage: ProductAExternalAuditUsageSummary | undefined,
	reference: string,
): void {
	if (usage && usage.reference !== reference) {
		throw new ProductAClientError("Product A returned usage for a different audit.", "usage_conflict");
	}
}

export function assertProductAResultMatchesRequest(
	result: ProductAExternalAuditResult,
	input: Pick<ProductAExternalAuditRequest, "prompts" | "platforms" | "runsPerPrompt">,
): void {
	const expectedRuns = input.prompts.length * input.platforms.length * input.runsPerPrompt;
	if (
		result.prompts.length !== input.prompts.length ||
		result.platforms.length !== input.platforms.length ||
		result.runsPerPrompt !== input.runsPerPrompt ||
		result.expectedRuns !== expectedRuns
	) {
		throw new ProductAClientError("Product A returned a different audit contract.", "result_contract_mismatch");
	}
	if (result.successfulRuns + result.failedRuns !== result.expectedRuns) {
		throw new ProductAClientError("Product A returned an incomplete run count.", "result_contract_mismatch");
	}
	if ((result.failedPromptTexts ?? []).length !== result.failedPrompts) {
		throw new ProductAClientError("Product A returned inconsistent failed prompts.", "result_contract_mismatch");
	}
	if (result.failedRuns > 0 && (result.failedRunDetails ?? []).length !== result.failedRuns) {
		throw new ProductAClientError("Product A returned incomplete failed run details.", "result_contract_mismatch");
	}
}

export function assertProductAStatusMatchesRequest(
	status: ProductAExternalAuditResponse,
	input: ProductAExternalAuditRequest,
): void {
	if (JSON.stringify(status.platforms) !== JSON.stringify(input.platforms)) {
		throw new ProductAClientError("Product A returned different platforms.", "config_conflict");
	}
	if (status.runsPerPrompt !== input.runsPerPrompt) {
		throw new ProductAClientError("Product A returned a different runs-per-prompt value.", "config_conflict");
	}
	assertProductAUsageMatchesRequest(status.result?.usage, input.reference);
}

export async function startExternalAudit(
	input: ProductAExternalAuditRequest,
	dependencies: ProductAClientDependencies = {},
): Promise<ProductAExternalAuditResponse> {
	const config = dependencies.config ?? getProductAApiConfig();
	const { body, diagnostics } = await requestJson(
		`${config.baseUrl}/api/v1/external-audits/`,
		{
			method: "POST",
			headers: { "Idempotency-Key": input.idempotencyKey },
			body: JSON.stringify(input),
		},
		config,
		dependencies,
		"post",
	);
	const status = parseStatus(body, diagnostics);
	if (status.reference !== input.reference) {
		throw new ProductAClientError("Product A returned a different audit reference.", "reference_mismatch");
	}
	if (status.configHash !== input.configHash) {
		throw new ProductAClientError("Product A returned a different configuration hash.", "config_conflict");
	}
	assertProductAStatusMatchesRequest(status, input);
	return status;
}

export async function getExternalAuditStatus(
	reference: string,
	dependencies: ProductAClientDependencies = {},
): Promise<ProductAExternalAuditResponse> {
	const config = dependencies.config ?? getProductAApiConfig();
	const { body, diagnostics } = await requestJson(
		`${config.baseUrl}/api/v1/external-audits/${encodeURIComponent(reference)}`,
		{ method: "GET" },
		config,
		dependencies,
		"get",
	);
	return parseStatus(body, diagnostics);
}

export type WaitForExternalAuditOptions = ProductAClientDependencies & {
	expectedConfigHash?: string;
	initialStatus?: ProductAExternalAuditResponse;
	onProgress?: (status: ProductAExternalAuditResponse) => void | Promise<void>;
};

function assertPollNotAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) {
		throw new ProductAClientError("The Product A audit was aborted.", "aborted");
	}
}

function assertExpectedConfigHash(status: ProductAExternalAuditResponse, expectedHash?: string): void {
	if (expectedHash && status.configHash !== expectedHash) {
		throw new ProductAClientError("Product A returned a different configuration hash.", "config_conflict");
	}
}

function resultFromStatus(
	status: ProductAExternalAuditResponse,
	reference: string,
): ProductAExternalAuditResult | null {
	if (status.status === "failed") {
		throw new ProductAClientError(
			status.error || "Product A reported an external audit failure.",
			"external_audit_failed",
		);
	}
	if (status.status !== "completed") return null;
	if (!status.result || status.result.reference !== reference) {
		throw new ProductAClientError("Product A completed without a matching result.", "invalid_result");
	}
	assertProductAUsageMatchesRequest(status.result.usage, reference);
	return status.result;
}

function assertPollNotTimedOut(currentTime: number, startedAt: number, timeoutMs: number): void {
	if (currentTime - startedAt >= timeoutMs) {
		throw new ProductAClientError("Timed out waiting for Product A to complete the audit.", "poll_timeout", null, true);
	}
}

export async function waitForExternalAudit(
	reference: string,
	options: WaitForExternalAuditOptions = {},
): Promise<ProductAExternalAuditResult> {
	const config = options.config ?? getProductAApiConfig();
	const sleep = options.sleep ?? defaultSleep;
	const now = options.now ?? Date.now;
	const startedAt = now();

	let initialStatus = options.initialStatus;
	for (;;) {
		assertPollNotAborted(options.signal);
		const status = initialStatus ?? (await getExternalAuditStatus(reference, { ...options, config }));
		initialStatus = undefined;
		assertExpectedConfigHash(status, options.expectedConfigHash);
		await options.onProgress?.(status);

		const result = resultFromStatus(status, reference);
		if (result) return result;
		assertPollNotTimedOut(now(), startedAt, config.pollTimeoutMs);
		await sleep(config.pollIntervalMs, options.signal);
	}
}
