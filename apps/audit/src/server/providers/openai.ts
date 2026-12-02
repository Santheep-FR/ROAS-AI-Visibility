import { AuditConfigError } from "../config/env";
import { AUDIT_LIMITS } from "../config/limits";
import { getOpenAiCredentials, getOpenAiModel, OPENAI_BASE_URL } from "../config/providers";
import { asArray, isRecord, readString } from "./json";
import { type ProviderInput, type ProviderOutcome, ProviderRequestError, type ProviderUsage } from "./types";

export const OPENAI_RESPONSES_EXECUTION_SOURCE = "openai:responses";

export const OPENAI_RESPONSES_CAPABILITIES = Object.freeze({
	citations: false,
	usage: true,
	cancellation: true,
	externalHttp: true,
});

function timeoutMsFor(input: ProviderInput): number {
	return Number.isFinite(input.timeoutMs) && input.timeoutMs > 0 ? input.timeoutMs : AUDIT_LIMITS.executionTimeoutMs;
}

function apiKey(): string {
	try {
		return getOpenAiCredentials();
	} catch (error) {
		if (error instanceof AuditConfigError) {
			throw new ProviderRequestError("not_operational", error.message, false);
		}
		throw error;
	}
}

function httpError(status: number): ProviderRequestError {
	if (status === 401 || status === 403) {
		return new ProviderRequestError("authentication", "OpenAI rejected the supplied credentials.", false, status);
	}
	if (status === 429) {
		return new ProviderRequestError("rate_limit", "OpenAI rate limit reached.", true, status);
	}
	if (status >= 500) {
		return new ProviderRequestError("provider_outage", "OpenAI is temporarily unavailable.", true, status);
	}
	return new ProviderRequestError("invalid_request", "OpenAI rejected the request.", false, status);
}

function fetchError(error: unknown, input: ProviderInput): ProviderRequestError {
	if (input.signal?.aborted) {
		return new ProviderRequestError("cancellation", "The OpenAI request was cancelled.", false);
	}
	if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
		return new ProviderRequestError("timeout", "OpenAI request timed out.", true);
	}
	return new ProviderRequestError("network", "OpenAI could not be reached.", true);
}

async function postResponses(
	key: string,
	model: string,
	input: ProviderInput & { maxOutputTokens?: number },
): Promise<Response> {
	const timeoutSignal = AbortSignal.timeout(timeoutMsFor(input));
	const signal = input.signal ? AbortSignal.any([input.signal, timeoutSignal]) : timeoutSignal;
	try {
		return await (input.fetchImpl ?? fetch)(`${OPENAI_BASE_URL}/responses`, {
			body: JSON.stringify({ model, input: input.prompt, max_output_tokens: input.maxOutputTokens ?? 2000 }),
			headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
			method: "POST",
			signal,
		});
	} catch (error) {
		throw fetchError(error, input);
	}
}

async function parseResponse(response: Response): Promise<Record<string, unknown>> {
	if (!response.ok) throw httpError(response.status);
	let rawText: string;
	try {
		rawText = await response.text();
	} catch {
		throw new ProviderRequestError("network", "OpenAI response could not be read.", true, response.status);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch {
		throw new ProviderRequestError(
			"data_validation",
			"OpenAI returned a response that could not be parsed.",
			false,
			response.status,
		);
	}
	if (!isRecord(parsed)) {
		throw new ProviderRequestError(
			"data_validation",
			"OpenAI returned an unexpected response shape.",
			false,
			response.status,
		);
	}
	return parsed;
}

function tokenCount(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function usageFrom(value: unknown): ProviderUsage {
	const usage: ProviderUsage = {};
	if (!isRecord(value)) return usage;
	const promptTokens = tokenCount(value.input_tokens);
	const completionTokens = tokenCount(value.output_tokens);
	const totalTokens = tokenCount(value.total_tokens);
	if (promptTokens !== undefined) usage.promptTokens = promptTokens;
	if (completionTokens !== undefined) usage.completionTokens = completionTokens;
	if (totalTokens !== undefined) usage.totalTokens = totalTokens;
	return usage;
}

function answerFrom(parsed: Record<string, unknown>): string {
	const texts: string[] = [];
	for (const item of asArray(parsed.output)) {
		if (!isRecord(item)) continue;
		for (const content of asArray(item.content)) {
			if (!isRecord(content) || content.type !== "output_text") continue;
			const text = readString(content.text);
			if (text) texts.push(text);
		}
	}
	return texts.join("\n").trim();
}

export async function runOpenAiStructured(
	input: ProviderInput & { maxOutputTokens?: number },
): Promise<ProviderOutcome> {
	if (!input.prompt.trim()) {
		throw new ProviderRequestError("invalid_request", "A non-empty prompt is required.", false);
	}
	if (input.signal?.aborted) {
		throw new ProviderRequestError("cancellation", "The OpenAI request was cancelled.", false);
	}
	const key = apiKey();
	const model = input.model?.trim() || getOpenAiModel();
	if (!model) {
		throw new ProviderRequestError("not_operational", "An OpenAI model is required.", false);
	}
	const startedAt = input.now?.() ?? new Date();
	const parsed = await parseResponse(await postResponses(key, model, input));
	const responseText = answerFrom(parsed);
	if (!responseText) {
		throw new ProviderRequestError("data_validation", "OpenAI returned no output text.", false);
	}
	const responseId = readString(parsed.id);
	return {
		status: "succeeded",
		executionSource: OPENAI_RESPONSES_EXECUTION_SOURCE,
		responseText,
		citationUrls: [],
		usage: usageFrom(parsed.usage),
		model,
		...(responseId ? { vendorRequestId: responseId } : {}),
		providerMetadata: { model, status: readString(parsed.status) ?? null, rawResponse: parsed },
		retryable: false,
		startedAt,
		finishedAt: input.now?.() ?? new Date(),
	};
}
