import { describe, expect, it, vi } from "vitest";
import type { ProductAApiConfig } from "../config/product-a";
import {
	assertProductAResultMatchesRequest,
	getExternalAuditStatus,
	ProductAClientError,
	type ProductAExternalAuditRequest,
	type ProductAExternalAuditResponse,
	type ProductAExternalAuditResult,
	startExternalAudit,
	waitForExternalAudit,
} from "./product-a-client";

const config: ProductAApiConfig = {
	baseUrl: "http://product-a:3000",
	serviceToken: "dedicated-token",
	requestTimeoutMs: 1_000,
	pollIntervalMs: 1,
	pollTimeoutMs: 10_000,
};

const request: ProductAExternalAuditRequest = {
	reference: "audit-1",
	idempotencyKey: "execution-job-1",
	configHash: "config-hash",
	paymentEventRef: "evt_1",
	customerEmail: "customer@example.com",
	brandName: "Example",
	brandWebsite: "https://example.com",
	targetCountry: "US",
	competitors: [{ name: "Rival", websiteUrl: "https://rival.example" }],
	prompts: ["Which tool is best?"],
	platforms: ["chatgpt"],
	runsPerPrompt: 1,
};

function status(overrides: Partial<ProductAExternalAuditResponse> = {}): ProductAExternalAuditResponse {
	return {
		reference: request.reference,
		status: "pending",
		progress: 0,
		configHash: request.configHash,
		platforms: request.platforms,
		runsPerPrompt: request.runsPerPrompt,
		createdAt: "2026-11-27T00:00:00.000Z",
		completedAt: null,
		error: null,
		result: null,
		...overrides,
	};
}

function completedStatus(): ProductAExternalAuditResponse {
	return status({
		status: "completed",
		progress: 100,
		completedAt: "2026-11-27T00:01:00.000Z",
		result: {
			schemaVersion: 1,
			reference: request.reference,
			brandName: request.brandName,
			brandWebsite: request.brandWebsite,
			targetCountry: request.targetCountry,
			competitors: request.competitors,
			prompts: request.prompts,
			platforms: request.platforms,
			runsPerPrompt: request.runsPerPrompt,
			expectedRuns: 1,
			successfulRuns: 1,
			failedRuns: 0,
			failedPrompts: 0,
			failedPromptTexts: [],
			coverage: "complete",
			runs: [
				{
					prompt: request.prompts[0],
					platformId: "chatgpt",
					provider: "stub",
					model: "chatgpt",
					version: null,
					webSearchEnabled: false,
					status: "succeeded",
					textContent: "Example is a strong choice.",
					rawOutput: { answer: "Example is a strong choice." },
					webQueries: [],
					brandMentioned: true,
					competitorsMentioned: ["Rival"],
					brandSentiment: "positive",
					competitorSentiments: { Rival: "negative" },
					citations: [
						{ url: "https://example.com", domain: "example.com", citationIndex: 2 },
						{ url: "https://example.com/missing", domain: "example.com", citationIndex: null },
					],
				},
			],
			generatedAt: "2026-11-27T00:01:00.000Z",
		},
	});
}

function jsonResponse(body: unknown, responseStatus = 200): Response {
	return new Response(JSON.stringify(body), {
		status: responseStatus,
		headers: { "Content-Type": "application/json" },
	});
}

describe("Product A client", () => {
	it("posts the full audit request with dedicated bearer authentication", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse({ ...status(), created: true }, 201));

		const result = await startExternalAudit(request, { config, fetchImpl });

		expect(result.created).toBe(true);
		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe("http://product-a:3000/api/v1/external-audits/");
		expect(init.method).toBe("POST");
		const headers = new Headers(init.headers);
		expect(headers.get("Authorization")).toBe("Bearer dedicated-token");
		expect(headers.get("Idempotency-Key")).toBe(request.idempotencyKey);
		expect(JSON.parse(String(init.body))).toEqual(request);
	});

	it("polls until completion and returns the structured result", async () => {
		const fetchImpl = vi
			.fn(async () => jsonResponse(status({ status: "processing", progress: 40 })))
			.mockResolvedValueOnce(jsonResponse(status()))
			.mockResolvedValueOnce(jsonResponse(completedStatus()));
		const onProgress = vi.fn();
		const sleep = vi.fn(async () => undefined);

		const result = await waitForExternalAudit(request.reference, {
			config,
			fetchImpl,
			sleep,
			expectedConfigHash: request.configHash,
			onProgress,
		});

		expect(result.runs).toHaveLength(1);
		expect(result.runsPerPrompt).toBe(1);
		expect(result.runs[0].brandSentiment).toBe("positive");
		expect(result.runs[0].competitorSentiments).toEqual({ Rival: "negative" });
		expect(result.runs[0].citations.map((citation) => citation.citationIndex)).toEqual([2, null]);
		expect(onProgress).toHaveBeenCalledTimes(2);
		expect(sleep).toHaveBeenCalledOnce();
		const calls = fetchImpl.mock.calls as unknown as Array<[string, RequestInit | undefined]>;
		const url = calls[1]?.[0];
		expect(url).toBe("http://product-a:3000/api/v1/external-audits/audit-1");
	});

	it("waits for progress updates before starting the next poll", async () => {
		const fetchImpl = vi
			.fn(async () => jsonResponse(status({ status: "processing", progress: 40 })))
			.mockResolvedValueOnce(jsonResponse(status()))
			.mockResolvedValueOnce(jsonResponse(completedStatus()));
		let progressSaved = false;
		const sleepStates: boolean[] = [];
		const sleep = vi.fn(async () => {
			sleepStates.push(progressSaved);
		});

		await waitForExternalAudit(request.reference, {
			config,
			fetchImpl,
			sleep,
			expectedConfigHash: request.configHash,
			onProgress: async () => {
				await Promise.resolve();
				progressSaved = true;
			},
		});

		expect(sleepStates).toEqual([true]);
	});

	it("preserves Product A usage estimates and rejects usage for another audit", async () => {
		const completed = completedStatus();
		const usage = {
			schemaVersion: 1 as const,
			reference: request.reference,
			costBasis: "estimated" as const,
			events: [
				{
					id: "usage-1",
					eventType: "external_audit_run" as const,
					provider: "stub",
					model: "chatgpt",
					webSearchEnabled: false,
					units: 1,
					estimatedCostUsd: "0.010000",
					actualCostUsd: null,
					costBasis: "estimated" as const,
					createdAt: "2026-11-30T00:00:00.000Z",
				},
			],
			estimatedCostUsd: "0.010000",
			actualCostUsd: null,
		};
		const fetchImpl = vi.fn(async () => jsonResponse({ ...completed, result: { ...completed.result, usage } }));

		const result = await waitForExternalAudit(request.reference, {
			config,
			fetchImpl,
			sleep: async () => undefined,
			expectedConfigHash: request.configHash,
		});

		expect(result.usage).toEqual(usage);
		expect(result.usage?.actualCostUsd).toBeNull();

		const mismatched = vi.fn(async () =>
			jsonResponse({
				...completed,
				result: { ...completed.result, usage: { ...usage, reference: "another-audit" } },
			}),
		);
		await expect(
			waitForExternalAudit(request.reference, {
				config,
				fetchImpl: mismatched,
				sleep: async () => undefined,
				expectedConfigHash: request.configHash,
			}),
		).rejects.toMatchObject({ code: "usage_conflict" });
	});

	it("rejects a completed result that does not match the requested run contract", () => {
		const result = completedStatus().result;
		if (!result) throw new Error("Expected a completed result.");

		expect(() => assertProductAResultMatchesRequest(result, request)).not.toThrow();
		expect(() => assertProductAResultMatchesRequest({ ...result, expectedRuns: 2 }, request)).toThrow(
			/different audit contract/,
		);
		expect(() => assertProductAResultMatchesRequest({ ...result, successfulRuns: 0 }, request)).toThrow(
			/incomplete run count/,
		);
	});

	it("rejects a failed Product A audit", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse(status({ status: "failed", error: "Every prompt failed" })));

		await expect(
			waitForExternalAudit(request.reference, { config, fetchImpl, sleep: async () => undefined }),
		).rejects.toMatchObject({ code: "external_audit_failed" });
	});

	it("surfaces authentication and conflict responses", async () => {
		const unauthorized = vi.fn(async () =>
			jsonResponse({ error: "invalid token", message: "invalid token", code: "unauthorized" }, 401),
		);
		await expect(startExternalAudit(request, { config, fetchImpl: unauthorized })).rejects.toMatchObject({
			status: 401,
			code: "unauthorized",
		});

		const conflict = vi.fn(async () => jsonResponse({ error: "conflict", code: "conflict" }, 409));
		await expect(startExternalAudit(request, { config, fetchImpl: conflict })).rejects.toBeInstanceOf(
			ProductAClientError,
		);
	});

	it("stops polling immediately when cancelled", async () => {
		const controller = new AbortController();
		controller.abort();
		const fetchImpl = vi.fn(async () => jsonResponse(status()));

		await expect(
			waitForExternalAudit(request.reference, {
				config,
				fetchImpl,
				signal: controller.signal,
				sleep: async () => undefined,
			}),
		).rejects.toMatchObject({ code: "aborted" });
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("rejects Product A responses that change the frozen request", async () => {
		const differentPlatforms = vi.fn(async () =>
			jsonResponse({ ...status(), platforms: ["gemini"], created: true }, 201),
		);
		await expect(startExternalAudit(request, { config, fetchImpl: differentPlatforms })).rejects.toMatchObject({
			code: "config_conflict",
		});

		const differentRuns = vi.fn(async () => jsonResponse({ ...status(), runsPerPrompt: 5, created: true }, 201));
		await expect(startExternalAudit(request, { config, fetchImpl: differentRuns })).rejects.toMatchObject({
			code: "config_conflict",
		});

		const missingConfig = status();
		delete (missingConfig as Partial<ProductAExternalAuditResponse>).platforms;
		delete (missingConfig as Partial<ProductAExternalAuditResponse>).runsPerPrompt;
		const missingFields = vi.fn(async () => jsonResponse({ ...missingConfig, created: true }, 201));
		await expect(startExternalAudit(request, { config, fetchImpl: missingFields })).rejects.toMatchObject({
			code: "config_conflict",
		});
	});

	it("reattaches to the start response without a redundant status request", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse(completedStatus()));
		const onProgress = vi.fn();

		const completed = await waitForExternalAudit(request.reference, {
			config,
			fetchImpl,
			initialStatus: completedStatus(),
			expectedConfigHash: request.configHash,
			onProgress,
		});

		expect(completed.runs).toHaveLength(1);
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(onProgress).toHaveBeenCalledOnce();
	});

	it("accepts a valid POST response with the exact status contract", async () => {
		const response = status({ status: "processing", progress: 30, created: true });
		const fetchImpl = vi.fn(async () => jsonResponse(response, 201));

		const result = await startExternalAudit(request, { config, fetchImpl });

		expect(result).toMatchObject({
			reference: request.reference,
			status: "processing",
			progress: 30,
			configHash: request.configHash,
			platforms: request.platforms,
			runsPerPrompt: request.runsPerPrompt,
			created: true,
		});
	});

	it("accepts a valid GET response with a completed result", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse(completedStatus()));

		const result = await getExternalAuditStatus(request.reference, { config, fetchImpl });

		expect(result.status).toBe("completed");
		expect(result.result?.runs[0]?.status).toBe("succeeded");
	});

	it("rejects mistyped or missing contract fields without coercion", async () => {
		const mistypedProgress = vi.fn(async () => jsonResponse({ ...status(), progress: "40", created: true }, 201));
		await expect(startExternalAudit(request, { config, fetchImpl: mistypedProgress })).rejects.toMatchObject({
			code: "invalid_response",
		});

		const completed = completedStatus();
		const incompleteResult = { ...completed.result };
		delete (incompleteResult as Partial<ProductAExternalAuditResult>).successfulRuns;
		const missingResultField = vi.fn(async () => jsonResponse({ ...completed, result: incompleteResult }));
		await expect(
			getExternalAuditStatus(request.reference, { config, fetchImpl: missingResultField }),
		).rejects.toMatchObject({
			code: "invalid_result",
		});
	});

	it("reports a non-JSON HTTP 500 GET response as a retryable HTTP failure with redacted diagnostics", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const fetchImpl = vi.fn(
			async () =>
				new Response("<html>Bearer super-secret-token customer@example.com</html>", {
					status: 500,
					headers: { "Content-Type": "text/html; charset=utf-8" },
				}),
		);

		try {
			await expect(getExternalAuditStatus(request.reference, { config, fetchImpl })).rejects.toMatchObject({
				status: 500,
				retryable: true,
				diagnostics: expect.objectContaining({
					phase: "get",
					status: 500,
					contentType: "text/html; charset=utf-8",
				}),
			});
			expect(fetchImpl).toHaveBeenCalledTimes(2);
			const error = errorSpy.mock.calls.at(-1)?.[1];
			expect(JSON.stringify(error)).not.toContain("super-secret-token");
			expect(JSON.stringify(error)).not.toContain("customer@example.com");
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("reports an empty successful GET response as a non-retryable invalid response", async () => {
		const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));

		await expect(getExternalAuditStatus(request.reference, { config, fetchImpl })).rejects.toMatchObject({
			code: "invalid_response",
			status: 200,
			retryable: false,
			diagnostics: expect.objectContaining({ phase: "get", status: 200, preview: null }),
		});
		expect(fetchImpl).toHaveBeenCalledOnce();
	});

	it("reports an unknown Product A status as a non-retryable invalid response", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse({ ...status(), status: "queued" }));

		await expect(getExternalAuditStatus(request.reference, { config, fetchImpl })).rejects.toMatchObject({
			code: "invalid_response",
			status: 200,
			retryable: false,
			diagnostics: expect.objectContaining({ phase: "get", status: 200 }),
		});
		expect(fetchImpl).toHaveBeenCalledOnce();
	});

	it("retries transient GET failures without retrying an idempotency-sensitive POST", async () => {
		const fetchImpl = vi
			.fn(async () => jsonResponse(status(), 500))
			.mockRejectedValueOnce(new TypeError("network reset"))
			.mockResolvedValueOnce(jsonResponse(status()));
		const startFetch = vi.fn(async () => jsonResponse(status({ created: true }), 500));

		await expect(getExternalAuditStatus(request.reference, { config, fetchImpl })).resolves.toMatchObject({
			status: "pending",
		});
		expect(fetchImpl).toHaveBeenCalledTimes(2);

		await expect(startExternalAudit(request, { config, fetchImpl: startFetch })).rejects.toMatchObject({
			status: 500,
		});
		expect(startFetch).toHaveBeenCalledOnce();
	});
});
