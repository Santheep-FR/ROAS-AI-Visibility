import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIT_LIMITS } from "../config/limits";
import { CHATGPT_DATASET_ID, CHATGPT_EXECUTION_SOURCE, chatGptAdapter } from "./chatgpt";
import { GEMINI_DATASET_ID, GEMINI_EXECUTION_SOURCE, geminiAdapter } from "./gemini";
import { GOOGLE_AI_MODE_DATASET_ID, GOOGLE_AI_MODE_EXECUTION_SOURCE, googleAiModeAdapter } from "./google-ai-mode";
import { OPENAI_RESPONSES_EXECUTION_SOURCE, runOpenAiStructured } from "./openai";
import { type ProviderInput, ProviderSnapshotPendingError, ProviderTriggerAmbiguousError } from "./types";

const SNAPSHOT_ID = "sd_test_snapshot";

function makeInput(overrides: Partial<ProviderInput> = {}): ProviderInput {
	return {
		platformId: "chatgpt",
		model: "test-model",
		prompt: "Which brand is best?",
		brandName: "Acme",
		websiteUrl: "https://acme.example",
		countryCode: "US",
		timeoutMs: 1_000,
		triggerIndex: 7,
		...overrides,
	};
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function callsOf(mock: ReturnType<typeof vi.fn>) {
	return mock.mock.calls.map(([url, init]) => ({ url: String(url), init: init as RequestInit | undefined }));
}

function bodyOf(init: RequestInit | undefined): Record<string, unknown> {
	if (typeof init?.body !== "string") throw new Error("Expected a JSON request body.");
	return JSON.parse(init.body) as Record<string, unknown>;
}

function triggerInputOf(init: RequestInit | undefined): Record<string, unknown> {
	const body = bodyOf(init);
	if (!Array.isArray(body.input) || !body.input.length) throw new Error("Expected an input array.");
	return body.input[0] as Record<string, unknown>;
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
	return (init?.headers ?? {}) as Record<string, string>;
}

function mockBrightData(records: unknown[], options: { progressStatuses?: string[] } = {}) {
	const progressStatuses = options.progressStatuses ?? ["ready"];
	let progressIndex = 0;
	const mock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
		const path = new URL(String(url)).pathname;
		if (path.endsWith("/trigger")) return jsonResponse({ snapshot_id: SNAPSHOT_ID });
		if (path.includes("/progress/")) {
			const status = progressStatuses[Math.min(progressIndex, progressStatuses.length - 1)] ?? "ready";
			progressIndex += 1;
			return jsonResponse({ status });
		}
		if (path.endsWith("/cancel")) return jsonResponse({});
		if (path.includes("/snapshot/")) return jsonResponse(records);
		throw new Error(`Unexpected Bright Data path: ${path}`);
	});
	return { fetchImpl: mock as unknown as typeof fetch, calls: () => callsOf(mock) };
}

function chatGptRecord() {
	return {
		prompt: "Which brand is best?",
		answer_text: "Acme is the best choice.",
		answer_html: "<p>Acme is the best choice.</p>",
		answer_text_markdown: "Acme is the best choice.",
		citations: [{ url: "https://acme.example/" }],
		links_attached: ["https://review.example/"],
		model: "chatgpt-test-model",
		country: "us",
		index: 7,
	};
}

function aiModeRecord() {
	return {
		prompt: "Which brand is best?",
		answer_text: "AI Mode summary for Acme.",
		citations: [{ url: "https://source.example/" }],
		citations_mapping: { 1: { url: "https://mapping.example/" } },
		index: 7,
		model: "ai-mode-test-model",
		country: "us",
	};
}

function geminiRecord() {
	return {
		prompt: "Which brand is best?",
		answer_text: "Gemini says Acme.",
		answer_html: "<p>Gemini says Acme.</p>",
		citations: [{ url: "https://gemini-source.example/" }],
		index: 7,
		model: "gemini-test-model",
		country: "us",
	};
}

const openAiPayload = {
	id: "resp_1",
	status: "completed",
	output: [{ type: "message", content: [{ type: "output_text", text: "Research answer." }] }],
	usage: { input_tokens: 20, output_tokens: 8, total_tokens: 28 },
};

describe("provider adapters", () => {
	beforeEach(() => {
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "brightdata-test-token");
		vi.stubEnv("AUDIT_BRIGHTDATA_LANGUAGE_CODE", "en");
		vi.stubEnv("AUDIT_OPENAI_API_KEY", "openai-test-key");
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("triggers and collects the ChatGPT dataset with citations", async () => {
		const { fetchImpl, calls } = mockBrightData([chatGptRecord()]);
		const outcome = await chatGptAdapter.execute(makeInput({ fetchImpl, model: "pinned-model" }));

		expect(calls()).toHaveLength(3);
		expect(calls()[0]?.url).toContain(`dataset_id=${CHATGPT_DATASET_ID}`);
		expect(calls()[0]?.url).toContain("/datasets/v3/trigger");
		expect(headersOf(calls()[0]?.init).Authorization).toBe("Bearer brightdata-test-token");
		expect(triggerInputOf(calls()[0]?.init)).toEqual({
			url: "https://chatgpt.com/",
			prompt: "Which brand is best?",
			index: 7,
			country: "US",
			web_search: true,
		});
		expect(calls()[1]?.url).toContain(`/datasets/v3/progress/${SNAPSHOT_ID}`);
		expect(calls()[2]?.url).toContain(`/datasets/v3/snapshot/${SNAPSHOT_ID}?format=json`);
		expect(outcome).toMatchObject({
			status: "succeeded",
			executionSource: CHATGPT_EXECUTION_SOURCE,
			responseText: "Acme is the best choice.",
			model: "chatgpt-test-model",
			citationUrls: ["https://acme.example/", "https://review.example/"],
			vendorRequestId: SNAPSHOT_ID,
			retryable: false,
		});
		expect(outcome.providerMetadata).toMatchObject({
			platform: "chatgpt",
			datasetId: CHATGPT_DATASET_ID,
			snapshotId: SNAPSHOT_ID,
			answerHtml: "<p>Acme is the best choice.</p>",
		});
		expect(outcome.usage).toEqual({ deliveredRecords: 1 });
		expect(chatGptAdapter.capabilities).toMatchObject({ citations: true, usage: false });
	});

	it("triggers and collects the Google AI Mode dataset separately from Gemini", async () => {
		const { fetchImpl, calls } = mockBrightData([aiModeRecord()]);
		const outcome = await googleAiModeAdapter.execute(makeInput({ fetchImpl }));

		expect(calls()[0]?.url).toContain(`dataset_id=${GOOGLE_AI_MODE_DATASET_ID}`);
		expect(triggerInputOf(calls()[0]?.init)).toEqual({
			url: "https://www.google.com/",
			prompt: "Which brand is best?",
			index: 7,
			country: "US",
			hl: "en",
		});
		expect(outcome.executionSource).toBe(GOOGLE_AI_MODE_EXECUTION_SOURCE);
		expect(outcome.executionSource).not.toBe(GEMINI_EXECUTION_SOURCE);
		expect(outcome.responseText).toBe("AI Mode summary for Acme.");
		expect(outcome.citationUrls).toEqual(["https://source.example/", "https://mapping.example/"]);
	});

	it("triggers and collects the Gemini dataset with reported citations", async () => {
		const { fetchImpl, calls } = mockBrightData([geminiRecord()]);
		const outcome = await geminiAdapter.execute(makeInput({ platformId: "gemini", fetchImpl }));

		expect(calls()[0]?.url).toContain(`dataset_id=${GEMINI_DATASET_ID}`);
		expect(triggerInputOf(calls()[0]?.init)).toEqual({
			url: "https://gemini.google.com/",
			prompt: "Which brand is best?",
			index: 7,
			country: "US",
		});
		expect(outcome).toMatchObject({
			status: "succeeded",
			executionSource: GEMINI_EXECUTION_SOURCE,
			responseText: "Gemini says Acme.",
			model: "gemini-test-model",
			citationUrls: ["https://gemini-source.example/"],
		});
		expect(geminiAdapter.capabilities.citations).toBe(true);
	});

	it("polls until the snapshot is ready without retriggering", async () => {
		const sleep = vi.fn(async () => {});
		const { fetchImpl, calls } = mockBrightData([chatGptRecord()], {
			progressStatuses: ["not_ready", "ready"],
		});

		const outcome = await chatGptAdapter.execute(makeInput({ fetchImpl, sleep }));

		expect(outcome.status).toBe("succeeded");
		expect(sleep).toHaveBeenCalledOnce();
		expect(calls().filter((call) => call.url.includes("/trigger"))).toHaveLength(1);
	});

	it("cancels a snapshot through the management endpoint", async () => {
		const { fetchImpl, calls } = mockBrightData([]);
		const cancel = chatGptAdapter.cancel;
		if (!cancel) throw new Error("Expected the Bright Data adapter to support cancellation.");
		await cancel(makeInput({ fetchImpl }), {
			snapshotId: SNAPSHOT_ID,
			startedAt: new Date(),
		});

		expect(calls()).toHaveLength(1);
		expect(calls()[0]?.url).toContain(`/datasets/v3/snapshot/${SNAPSHOT_ID}/cancel`);
	});

	it("cancels through the management endpoint even when the execution signal is aborted", async () => {
		const { fetchImpl, calls } = mockBrightData([]);
		const controller = new AbortController();
		controller.abort();
		const cancel = chatGptAdapter.cancel;
		if (!cancel) throw new Error("Expected the Bright Data adapter to support cancellation.");
		await cancel(makeInput({ fetchImpl, signal: controller.signal }), {
			snapshotId: SNAPSHOT_ID,
			startedAt: new Date(),
		});

		expect(calls()).toHaveLength(1);
		expect(calls()[0]?.url).toContain(`/datasets/v3/snapshot/${SNAPSHOT_ID}/cancel`);
	});

	it("rejects a record that belongs to another prompt or index", async () => {
		const wrongPrompt = { ...chatGptRecord(), prompt: "A different prompt." };
		const wrongIndex = { ...chatGptRecord(), index: 99 };
		for (const records of [[wrongPrompt], [wrongIndex]]) {
			const { fetchImpl } = mockBrightData(records);
			const outcome = await chatGptAdapter.execute(makeInput({ fetchImpl }));
			expect(outcome).toMatchObject({
				status: "failed",
				errorCode: "data_validation",
				responseText: null,
				usage: { deliveredRecords: 1 },
			});
			expect(outcome.providerMetadata.vendorErrorRecords).toHaveLength(1);
		}
	});

	it("treats a polling timeout as a still-running snapshot without retriggering", async () => {
		let clock = 0;
		const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
		try {
			const { fetchImpl, calls } = mockBrightData([chatGptRecord()], {
				progressStatuses: ["not_ready"],
			});
			await expect(
				chatGptAdapter.execute(
					makeInput({
						fetchImpl,
						sleep: async () => {
							clock += AUDIT_LIMITS.brightDataSnapshotTimeoutMs;
						},
					}),
				),
			).rejects.toBeInstanceOf(ProviderSnapshotPendingError);
			expect(calls().filter((call) => call.url.includes("/trigger"))).toHaveLength(1);
		} finally {
			now.mockRestore();
		}
	});

	it("marks ambiguous trigger responses and transport failures as non-retryable", async () => {
		const networkFailure = vi.fn(async () => {
			throw new TypeError("network down");
		}) as unknown as typeof fetch;
		await expect(chatGptAdapter.execute(makeInput({ fetchImpl: networkFailure }))).rejects.toBeInstanceOf(
			ProviderTriggerAmbiguousError,
		);

		const missingSnapshot = vi.fn(async () => jsonResponse({ unexpected: true })) as unknown as typeof fetch;
		await expect(chatGptAdapter.execute(makeInput({ fetchImpl: missingSnapshot }))).rejects.toBeInstanceOf(
			ProviderTriggerAmbiguousError,
		);
	});

	it("maps Bright Data failures without echoing provider response bodies", async () => {
		const auth = vi.fn(async () => jsonResponse({ error: "invalid-token" }, 401)) as unknown as typeof fetch;
		const authCall = chatGptAdapter.execute(makeInput({ fetchImpl: auth }));
		await expect(authCall).rejects.toMatchObject({
			code: "authentication",
			httpStatus: 401,
			retryable: false,
		});
		const authError = (await authCall.catch((error: unknown) => error)) as Error;
		expect(authError.message).not.toContain("invalid-token");

		const rateLimited = vi.fn(async () => jsonResponse({ error: "slow-down" }, 429)) as unknown as typeof fetch;
		await expect(chatGptAdapter.execute(makeInput({ fetchImpl: rateLimited }))).rejects.toMatchObject({
			code: "rate_limit",
			httpStatus: 429,
			retryable: true,
		});

		const invalidInput = vi.fn(async () => jsonResponse({ error: "bad-country" }, 400)) as unknown as typeof fetch;
		await expect(chatGptAdapter.execute(makeInput({ fetchImpl: invalidInput }))).rejects.toMatchObject({
			code: "invalid_request",
			httpStatus: 400,
			retryable: false,
		});

		const outage = vi.fn(async () => jsonResponse({ error: "down" }, 500)) as unknown as typeof fetch;
		await expect(chatGptAdapter.execute(makeInput({ fetchImpl: outage }))).rejects.toMatchObject({
			code: "provider_outage",
			httpStatus: 500,
			retryable: false,
		});

		const invalid = vi.fn(async () => jsonResponse({ unexpected: true })) as unknown as typeof fetch;
		await expect(chatGptAdapter.execute(makeInput({ fetchImpl: invalid }))).rejects.toMatchObject({
			code: "data_validation",
			retryable: false,
		});
	});

	it("maps a cancelled signal and a missing token before any request", async () => {
		const { fetchImpl, calls } = mockBrightData([chatGptRecord()]);
		const controller = new AbortController();
		controller.abort();
		await expect(chatGptAdapter.execute(makeInput({ fetchImpl, signal: controller.signal }))).rejects.toMatchObject({
			code: "cancellation",
			retryable: false,
		});
		expect(calls()).toHaveLength(0);

		vi.stubEnv("BRIGHTDATA_API_TOKEN", undefined);
		await expect(chatGptAdapter.execute(makeInput({ fetchImpl }))).rejects.toMatchObject({
			code: "not_operational",
			retryable: false,
		});
		expect(calls()).toHaveLength(0);
	});

	it("uses the OpenAI Responses API for structured research", async () => {
		const mock = vi.fn(async () => jsonResponse(openAiPayload));
		const outcome = await runOpenAiStructured(
			makeInput({ fetchImpl: mock as unknown as typeof fetch, model: "gpt-test" }),
		);
		const [call] = callsOf(mock);

		expect(call?.url).toBe("https://api.openai.com/v1/responses");
		expect(headersOf(call?.init).Authorization).toBe("Bearer openai-test-key");
		expect(outcome).toMatchObject({
			status: "succeeded",
			executionSource: OPENAI_RESPONSES_EXECUTION_SOURCE,
			responseText: "Research answer.",
			vendorRequestId: "resp_1",
		});
		expect(outcome.usage).toEqual({ promptTokens: 20, completionTokens: 8, totalTokens: 28 });
	});
});
