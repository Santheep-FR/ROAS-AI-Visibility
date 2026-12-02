import type { ModelConfig } from "@workspace/config/scrape-targets";
import type { ExternalAuditJobData } from "@workspace/lib/external-audits";
import { describe, expect, it, vi } from "vitest";
import {
	buildResult,
	DEFAULT_EXTERNAL_AUDIT_PROMPT_CONCURRENCY,
	MAX_EXTERNAL_AUDIT_PROMPT_CONCURRENCY,
	type RunAllPromptsDependencies,
	resolveExternalAuditPromptConcurrency,
	resolveExternalAuditRunsPerPrompt,
	runAllPrompts,
} from "./external-audit";
import type { ExternalAuditRunStore, StoredExternalAuditRun } from "./external-audit-runs";

const configs = [{ provider: "stub", model: "chatgpt", version: null, webSearch: false }] as unknown as ModelConfig[];
const threePlatformConfigs = [
	{ provider: "brightdata", model: "chatgpt", version: null, webSearch: true },
	{ provider: "stub", model: "gemini", version: null, webSearch: false },
	{ provider: "stub", model: "google-ai-mode", version: null, webSearch: false },
] as unknown as ModelConfig[];

const jobData: ExternalAuditJobData = {
	reference: "audit-1",
	idempotencyKey: "payment-1",
	configHash: "hash-1",
	paymentEventRef: "evt_1",
	customerEmail: "customer@example.com",
	brandName: "Northwind",
	brandWebsite: "https://northwind.example",
	targetCountry: "US",
	competitors: [],
	prompts: ["which tool is best?"],
	platforms: ["chatgpt"],
	runsPerPrompt: 2,
};

const singleRunJobData: ExternalAuditJobData = { ...jobData, runsPerPrompt: 1 };

type Deferred<T> = {
	promise: Promise<T>;
	resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

function promptResult(prompt: string, runsPerPrompt = 1) {
	return {
		runs: Array.from({ length: runsPerPrompt }, (_, index) => ({
			provider: "stub",
			model: "chatgpt",
			version: "v1",
			webSearchEnabled: false,
			rawOutput: { answer: `${prompt} ${index + 1}` },
			webQueries: [],
			textContent: `${prompt} answer ${index + 1}`,
			citations: [],
			brandMentioned: true,
			competitorsMentioned: [],
		})),
	};
}

function trackedRunPrompt(handler: (prompt: string) => Promise<unknown> | unknown) {
	const starts: string[] = [];
	let inFlight = 0;
	let maxInFlight = 0;
	const runPromptFn = vi.fn(async (prompt: string) => {
		starts.push(prompt);
		inFlight += 1;
		maxInFlight = Math.max(maxInFlight, inFlight);
		try {
			return await handler(prompt);
		} finally {
			inFlight -= 1;
		}
	});

	return {
		runPromptFn: runPromptFn as never,
		starts,
		get maxInFlight() {
			return maxInFlight;
		},
	};
}

function dependencies(
	runPromptFn: RunAllPromptsDependencies["runPromptFn"],
	overrides: Partial<RunAllPromptsDependencies> = {},
): RunAllPromptsDependencies {
	return {
		runPromptFn: runPromptFn as never,
		setProgress: vi.fn(async () => undefined),
		recordUsage: vi.fn(async () => undefined) as never,
		promptConcurrency: DEFAULT_EXTERNAL_AUDIT_PROMPT_CONCURRENCY,
		env: {} as NodeJS.ProcessEnv,
		...overrides,
	};
}

async function waitFor(predicate: () => boolean): Promise<void> {
	for (let attempt = 0; attempt < 100; attempt++) {
		if (predicate()) return;
		await Promise.resolve();
	}
	throw new Error("condition was not met");
}

describe("external audit runs-per-prompt", () => {
	it("validates the explicit contract value without falling back to a default", () => {
		expect(resolveExternalAuditRunsPerPrompt({ runsPerPrompt: 1 })).toBe(1);
		expect(resolveExternalAuditRunsPerPrompt({ runsPerPrompt: 7 })).toBe(7);
		expect(() => resolveExternalAuditRunsPerPrompt({ runsPerPrompt: undefined as never })).toThrow();
		expect(() => resolveExternalAuditRunsPerPrompt({ runsPerPrompt: 0 })).toThrow();
		expect(() => resolveExternalAuditRunsPerPrompt({ runsPerPrompt: 11 })).toThrow();
	});

	it("executes exactly the requested number of runs", async () => {
		const runPromptFn = vi.fn(
			async (
				prompt: string,
				_brand: string,
				_aliases: string[],
				_website: string,
				_competitors: unknown,
				_configs: unknown,
				_context: unknown,
				_country: string | undefined,
				runsPerPrompt?: number,
			) => ({
				promptValue: prompt,
				runs: Array.from({ length: runsPerPrompt ?? 0 }, (_, index) => ({
					provider: "stub",
					model: "chatgpt",
					version: "v1",
					webSearchEnabled: false,
					rawOutput: { answer: `answer ${index + 1}` },
					webQueries: [],
					textContent: `Northwind answer ${index + 1}`,
					citations: [],
					brandMentioned: true,
					competitorsMentioned: [],
				})),
			}),
		);

		const outcome = await runAllPrompts(
			jobData,
			configs,
			[],
			jobData.prompts,
			{} as never,
			() => undefined,
			dependencies(runPromptFn),
		);
		const result = buildResult(jobData, configs, jobData.prompts, outcome);

		expect(runPromptFn).toHaveBeenCalledOnce();
		expect(runPromptFn.mock.calls[0]?.at(-2)).toBe(2);
		expect(runPromptFn.mock.calls[0]?.at(-1)).toEqual({ settleFailures: true, recoverOnTimeout: true });
		expect(outcome.runs).toHaveLength(2);
		expect(result).toMatchObject({ runsPerPrompt: 2, expectedRuns: 2, successfulRuns: 2, failedRuns: 0 });
	});

	it("represents each failed run when a prompt fails", async () => {
		const runPromptFn = vi.fn(async () => {
			throw new Error("provider unavailable");
		});
		const data = { ...jobData, prompts: ["first", "second"], runsPerPrompt: 3 };

		const outcome = await runAllPrompts(
			data,
			configs,
			[],
			data.prompts,
			{} as never,
			() => undefined,
			dependencies(runPromptFn),
		);
		const result = buildResult(data, configs, data.prompts, outcome);

		expect(outcome.failedRuns).toHaveLength(6);
		expect(outcome.failedRuns.map((run) => run.runNumber)).toEqual([1, 2, 3, 1, 2, 3]);
		expect(result).toMatchObject({ expectedRuns: 6, successfulRuns: 0, failedRuns: 6, coverage: "incomplete" });
	});
});

describe("external audit prompt concurrency configuration", () => {
	it("defaults to two prompts per audit", () => {
		expect(DEFAULT_EXTERNAL_AUDIT_PROMPT_CONCURRENCY).toBe(2);
		expect(resolveExternalAuditPromptConcurrency({})).toBe(2);
		expect(resolveExternalAuditPromptConcurrency({ EXTERNAL_AUDIT_PROMPT_CONCURRENCY: "" })).toBe(2);
	});

	it("accepts values within the safe bound", () => {
		expect(resolveExternalAuditPromptConcurrency({ EXTERNAL_AUDIT_PROMPT_CONCURRENCY: "1" })).toBe(1);
		expect(resolveExternalAuditPromptConcurrency({ EXTERNAL_AUDIT_PROMPT_CONCURRENCY: "3" })).toBe(3);
		expect(
			resolveExternalAuditPromptConcurrency({
				EXTERNAL_AUDIT_PROMPT_CONCURRENCY: String(MAX_EXTERNAL_AUDIT_PROMPT_CONCURRENCY),
			}),
		).toBe(MAX_EXTERNAL_AUDIT_PROMPT_CONCURRENCY);
	});

	it("rejects invalid configuration values", () => {
		for (const value of ["0", "-1", "1.5", "two", "6", "99999999999999999999"]) {
			expect(() => resolveExternalAuditPromptConcurrency({ EXTERNAL_AUDIT_PROMPT_CONCURRENCY: value })).toThrow(
				"EXTERNAL_AUDIT_PROMPT_CONCURRENCY",
			);
		}
	});
});

describe("bounded external audit prompt execution", () => {
	it("executes one prompt with one in-flight call", async () => {
		const prompts = ["only"];
		const tracker = trackedRunPrompt(async (prompt) => promptResult(prompt));

		const outcome = await runAllPrompts(
			singleRunJobData,
			configs,
			[],
			prompts,
			{} as never,
			() => undefined,
			dependencies(tracker.runPromptFn),
		);

		expect(tracker.starts).toEqual(prompts);
		expect(tracker.maxInFlight).toBe(1);
		expect(outcome.runs.map((run) => run.prompt)).toEqual(prompts);
	});

	it("executes two prompts concurrently", async () => {
		const prompts = ["first", "second"];
		const tracker = trackedRunPrompt(async (prompt) => promptResult(prompt));

		const outcome = await runAllPrompts(
			singleRunJobData,
			configs,
			[],
			prompts,
			{} as never,
			() => undefined,
			dependencies(tracker.runPromptFn),
		);

		expect(tracker.starts).toEqual(prompts);
		expect(tracker.maxInFlight).toBe(2);
		expect(outcome.runs.map((run) => run.prompt)).toEqual(prompts);
	});

	it("runs five prompts in bounded groups of two", async () => {
		const prompts = ["p1", "p2", "p3", "p4", "p5"];
		const gates = new Map(prompts.map((prompt) => [prompt, deferred<void>()]));
		const tracker = trackedRunPrompt(async (prompt) => {
			await gates.get(prompt)?.promise;
			return promptResult(prompt);
		});

		const pending = runAllPrompts(
			singleRunJobData,
			configs,
			[],
			prompts,
			{} as never,
			() => undefined,
			dependencies(tracker.runPromptFn, { promptConcurrency: 2 }),
		);

		await waitFor(() => tracker.starts.length === 2);
		expect(tracker.starts).toEqual(["p1", "p2"]);
		expect(tracker.maxInFlight).toBe(2);

		gates.get("p1")?.resolve();
		await waitFor(() => tracker.starts.length === 3);
		expect(tracker.starts).toEqual(["p1", "p2", "p3"]);
		expect(tracker.maxInFlight).toBe(2);

		gates.get("p2")?.resolve();
		await waitFor(() => tracker.starts.length === 4);
		gates.get("p3")?.resolve();
		await waitFor(() => tracker.starts.length === 5);
		for (const gate of gates.values()) gate.resolve();

		const outcome = await pending;
		expect(tracker.starts).toEqual(prompts);
		expect(tracker.maxInFlight).toBe(2);
		expect(outcome.runs.map((run) => run.prompt)).toEqual(prompts);
	});

	it("supports more prompts than the configured limit", async () => {
		const prompts = Array.from({ length: 10 }, (_, index) => `p${index + 1}`);
		const tracker = trackedRunPrompt(async (prompt) => promptResult(prompt));

		const outcome = await runAllPrompts(
			singleRunJobData,
			configs,
			[],
			prompts,
			{} as never,
			() => undefined,
			dependencies(tracker.runPromptFn, {
				promptConcurrency: undefined,
				env: { EXTERNAL_AUDIT_PROMPT_CONCURRENCY: "3" },
			}),
		);

		expect(tracker.starts).toEqual(prompts);
		expect(tracker.maxInFlight).toBe(3);
		expect(outcome.runs.map((run) => run.prompt)).toEqual(prompts);
	});

	it("keeps successful results when one prompt fails", async () => {
		const prompts = ["good", "bad", "also good"];
		const recordUsage = vi.fn(
			async (
				_data: ExternalAuditJobData,
				_config: ModelConfig,
				_eventType: "external_audit_run" | "external_audit_run_failed",
			) => undefined,
		);
		const tracker = trackedRunPrompt(async (prompt) => {
			if (prompt === "bad") throw new Error("provider unavailable");
			return promptResult(prompt);
		});

		const outcome = await runAllPrompts(
			singleRunJobData,
			configs,
			[],
			prompts,
			{} as never,
			() => undefined,
			dependencies(tracker.runPromptFn, {
				promptConcurrency: 2,
				recordUsage: recordUsage as never,
			}),
		);
		const result = buildResult(singleRunJobData, configs, prompts, outcome);

		expect(tracker.starts).toEqual(prompts);
		expect(outcome.runs.map((run) => run.prompt)).toEqual(["good", "also good"]);
		expect(outcome.failedPromptTexts).toEqual(["bad"]);
		expect(outcome.failedRuns).toMatchObject([{ prompt: "bad", error: "provider unavailable", runNumber: 1 }]);
		expect(result).toMatchObject({ expectedRuns: 3, successfulRuns: 2, failedRuns: 1, failedPrompts: 1 });
		expect(recordUsage).toHaveBeenCalledTimes(3);
	});

	it("keeps the two successful platforms when one Bright Data operation is blocked", async () => {
		const data = {
			...singleRunJobData,
			platforms: ["chatgpt", "gemini", "google-ai-mode"],
		};
		const recordUsage = vi.fn(
			async (
				_data: ExternalAuditJobData,
				_config: ModelConfig,
				_eventType: "external_audit_run" | "external_audit_run_failed",
			) => undefined,
		);
		const prompt = "which tool is best?";
		const runPromptFn = vi.fn(
			async (
				promptValue: string,
				_brand: string,
				_aliases: string[],
				_website: string,
				_competitors: unknown,
				platformConfigs: ModelConfig[],
			) => ({
				promptValue,
				runs: platformConfigs
					.filter((config) => config.model !== "chatgpt")
					.map((config) => ({
						provider: config.provider,
						model: config.model,
						version: "v1",
						webSearchEnabled: config.webSearch,
						rawOutput: { answer: `${promptValue} answer` },
						webQueries: [],
						textContent: `${promptValue} answer`,
						citations: [],
						brandMentioned: true,
						competitorsMentioned: [],
					})),
				failedRuns: [
					{
						prompt: promptValue,
						platformId: "chatgpt",
						provider: "brightdata",
						model: "chatgpt",
						runNumber: 1,
						error: "Inline login prompt truncated response — blocked",
					},
				],
			}),
		);

		const outcome = await runAllPrompts(
			data,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, { recordUsage: recordUsage as never }),
		);
		const result = buildResult(data, threePlatformConfigs, [prompt], outcome);

		expect(outcome.runs.map((run) => run.platformId)).toEqual(["gemini", "google-ai-mode"]);
		expect(outcome.failedRuns).toMatchObject([
			{ platformId: "chatgpt", error: "Inline login prompt truncated response — blocked" },
		]);
		expect(result).toMatchObject({
			expectedRuns: 3,
			successfulRuns: 2,
			failedRuns: 1,
			failedPrompts: 1,
			failedPromptTexts: [prompt],
			coverage: "partial",
		});
		expect(recordUsage).toHaveBeenCalledTimes(3);
		expect(recordUsage.mock.calls.filter((call) => call[2] === "external_audit_run_failed")).toHaveLength(1);
	});

	it("marks every operation failed when all platforms are blocked", async () => {
		const data = {
			...singleRunJobData,
			platforms: ["chatgpt", "gemini", "google-ai-mode"],
		};
		const prompt = "which tool is best?";
		const runPromptFn = vi.fn(async (promptValue: string) => ({
			promptValue,
			runs: [],
			failedRuns: threePlatformConfigs.map((config) => ({
				prompt: promptValue,
				platformId: config.model,
				provider: config.provider,
				model: config.model,
				runNumber: 1,
				error: "provider blocked the request",
			})),
		}));

		const outcome = await runAllPrompts(
			data,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never),
		);
		const result = buildResult(data, threePlatformConfigs, [prompt], outcome);

		expect(outcome.runs).toEqual([]);
		expect(outcome.failedRuns.map((run) => run.platformId)).toEqual(["chatgpt", "gemini", "google-ai-mode"]);
		expect(result).toMatchObject({
			expectedRuns: 3,
			successfulRuns: 0,
			failedRuns: 3,
			failedPrompts: 1,
			coverage: "incomplete",
		});
	});

	it("keeps successful results when multiple prompts fail", async () => {
		const prompts = ["fail1", "good", "fail2"];
		const recordUsage = vi.fn(
			async (
				_data: ExternalAuditJobData,
				_config: ModelConfig,
				_eventType: "external_audit_run" | "external_audit_run_failed",
			) => undefined,
		);
		const tracker = trackedRunPrompt(async (prompt) => {
			if (prompt.startsWith("fail")) throw new Error(`${prompt} unavailable`);
			return promptResult(prompt);
		});

		const outcome = await runAllPrompts(
			singleRunJobData,
			configs,
			[],
			prompts,
			{} as never,
			() => undefined,
			dependencies(tracker.runPromptFn, {
				promptConcurrency: 2,
				recordUsage: recordUsage as never,
			}),
		);
		const result = buildResult(singleRunJobData, configs, prompts, outcome);

		expect(outcome.runs.map((run) => run.prompt)).toEqual(["good"]);
		expect(outcome.failedPromptTexts).toEqual(["fail1", "fail2"]);
		expect(outcome.failedRuns.map((run) => run.prompt)).toEqual(["fail1", "fail2"]);
		expect(result).toMatchObject({
			expectedRuns: 3,
			successfulRuns: 1,
			failedRuns: 2,
			failedPrompts: 2,
			coverage: "partial",
		});
		expect(recordUsage).toHaveBeenCalledTimes(3);
	});

	it("handles unexpected exceptions without losing other prompt results", async () => {
		const prompts = ["bad", "good"];
		const log = vi.fn();
		const tracker = trackedRunPrompt((prompt) => {
			if (prompt === "bad") throw "unexpected failure";
			return promptResult(prompt);
		});

		const outcome = await runAllPrompts(
			singleRunJobData,
			configs,
			[],
			prompts,
			{} as never,
			log,
			dependencies(tracker.runPromptFn),
		);

		expect(outcome.runs.map((run) => run.prompt)).toEqual(["good"]);
		expect(outcome.failedRuns).toMatchObject([{ prompt: "bad", error: "Unknown error" }]);
		expect(outcome.failedPromptTexts).toEqual(["bad"]);
		expect(log).toHaveBeenCalledWith("Prompt failed: Unknown error");
	});

	it("reports a progress update per prompt and final coverage", async () => {
		const prompts = ["first", "second"];
		const gates = new Map(prompts.map((prompt) => [prompt, deferred<void>()]));
		const setProgress = vi.fn(async (_reference: string, _progress: number) => undefined);
		const tracker = trackedRunPrompt(async (prompt) => {
			await gates.get(prompt)?.promise;
			return promptResult(prompt);
		});

		const pending = runAllPrompts(
			singleRunJobData,
			configs,
			[],
			prompts,
			{} as never,
			() => undefined,
			dependencies(tracker.runPromptFn, { promptConcurrency: 2, setProgress }),
		);

		await waitFor(() => tracker.starts.length === 2);
		gates.get("second")?.resolve();
		await waitFor(() => setProgress.mock.calls.some((call) => call[1] === 50));
		gates.get("first")?.resolve();

		const outcome = await pending;
		const result = buildResult(singleRunJobData, configs, prompts, outcome);

		expect(setProgress.mock.calls.map((call) => call[1])).toEqual([50, 90]);
		expect(result).toMatchObject({
			expectedRuns: 2,
			successfulRuns: 2,
			failedRuns: 0,
			failedPrompts: 0,
			coverage: "complete",
		});
	});

	it("records usage once per successful run", async () => {
		const prompts = ["a", "b", "c"];
		const recordUsage = vi.fn(
			async (
				_data: ExternalAuditJobData,
				_config: ModelConfig,
				_eventType: "external_audit_run" | "external_audit_run_failed",
			) => undefined,
		);
		const tracker = trackedRunPrompt(async (prompt) => promptResult(prompt));

		await runAllPrompts(
			{ ...jobData, runsPerPrompt: 1 },
			configs,
			[],
			prompts,
			{} as never,
			() => undefined,
			dependencies(tracker.runPromptFn, { promptConcurrency: 2, recordUsage: recordUsage as never }),
		);

		expect(recordUsage).toHaveBeenCalledTimes(3);
		expect(recordUsage.mock.calls.every((call) => call[2] === "external_audit_run")).toBe(true);
		expect(tracker.starts).toEqual(prompts);
	});
});

function runFor(prompt: string, model: string) {
	return {
		provider: "stub",
		model,
		version: "v1",
		webSearchEnabled: false,
		rawOutput: { answer: `${prompt} ${model}` },
		webQueries: [],
		textContent: `${prompt} ${model}`,
		citations: [],
		brandMentioned: true,
		competitorsMentioned: [],
	};
}

const threePlatformJobData: ExternalAuditJobData = {
	...singleRunJobData,
	platforms: ["chatgpt", "gemini", "google-ai-mode"],
};

function storedRun(
	prompt: string,
	platformId: string,
	status: "succeeded" | "failed",
	init: { attempts?: number; error?: string | null; failureKind?: StoredExternalAuditRun["failureKind"] } = {},
): StoredExternalAuditRun {
	return {
		prompt,
		platformId,
		runNumber: 1,
		attempts: init.attempts ?? 1,
		status,
		run: status === "succeeded" ? (runFor(prompt, platformId) as never) : null,
		error: init.error ?? null,
		failureKind: init.failureKind ?? null,
	};
}

function memoryStore(initial: StoredExternalAuditRun[] = []) {
	const key = (record: { prompt: string; platformId: string; runNumber: number }) =>
		`${record.prompt}\u0000${record.platformId}\u0000${record.runNumber}`;
	const rows = new Map(initial.map((record) => [key(record), record]));
	const saves: StoredExternalAuditRun[] = [];

	return {
		saves,
		rows,
		store: {
			async load() {
				return [...rows.values()];
			},
			async save(_reference: string, record: StoredExternalAuditRun) {
				saves.push(record);
				rows.set(key(record), record);
			},
		} satisfies ExternalAuditRunStore,
	};
}

function multiPlatformRunPrompt(handler: (prompt: string, scrapeConfigs: ModelConfig[]) => Promise<unknown> | unknown) {
	const runPromptFn = vi.fn(
		async (
			promptValue: string,
			_brand: string,
			_aliases: string[],
			_website: string,
			_competitors: unknown,
			scrapeConfigs: unknown,
			_context: unknown,
			_country: string | undefined,
			_runsPerPrompt?: number,
		) => handler(promptValue, scrapeConfigs as ModelConfig[]),
	);
	return runPromptFn;
}

function callsConfigs(fn: ReturnType<typeof multiPlatformRunPrompt>, index: number): string[] {
	return (fn.mock.calls[index][5] as ModelConfig[]).map((config) => config.model);
}

describe("external audit result recovery", () => {
	it("repairs only the failed platform and keeps the paid successes", async () => {
		const prompt = "which tool is best?";
		const memory = memoryStore();
		const recordUsage = vi.fn(
			async (
				_data: ExternalAuditJobData,
				_config: ModelConfig,
				_eventType: "external_audit_run" | "external_audit_run_failed",
			) => undefined,
		);
		const sleep = vi.fn(async () => undefined);
		const runPromptFn = multiPlatformRunPrompt((promptValue, scrapeConfigs) => {
			if (runPromptFn.mock.calls.length === 1) {
				return {
					promptValue,
					runs: scrapeConfigs
						.filter((config) => config.model !== "gemini")
						.map((config) => runFor(promptValue, config.model)),
					failedRuns: [
						{
							prompt: promptValue,
							platformId: "gemini",
							provider: "stub",
							model: "gemini",
							runNumber: 1,
							error: "BrightData snapshot sd_gemini timed out",
						},
					],
				};
			}
			return { promptValue, runs: scrapeConfigs.map((config) => runFor(promptValue, config.model)) };
		});

		const outcome = await runAllPrompts(
			threePlatformJobData,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, {
				store: memory.store,
				sleep,
				recordUsage: recordUsage as never,
			}),
		);

		expect(runPromptFn).toHaveBeenCalledTimes(2);
		expect(callsConfigs(runPromptFn, 1)).toEqual(["gemini"]);
		expect(runPromptFn.mock.calls[1][8]).toBe(1);
		expect(sleep).toHaveBeenCalledTimes(1);
		expect(outcome.failedRuns).toEqual([]);
		expect(outcome.runs.map((run) => run.platformId).sort()).toEqual(["chatgpt", "gemini", "google-ai-mode"]);
		expect(buildResult(threePlatformJobData, threePlatformConfigs, [prompt], outcome).coverage).toBe("complete");

		const gemini = memory.saves.filter((record) => record.platformId === "gemini");
		expect(gemini.map((record) => [record.status, record.attempts])).toEqual([
			["failed", 1],
			["succeeded", 2],
		]);
		expect(recordUsage.mock.calls.filter((call) => call[2] === "external_audit_run_failed")).toHaveLength(1);
		expect(recordUsage.mock.calls.filter((call) => call[2] === "external_audit_run")).toHaveLength(3);
	});

	it("resumes a restarted audit from the responses it already paid for", async () => {
		const prompt = "which tool is best?";
		const memory = memoryStore([
			storedRun(prompt, "chatgpt", "succeeded"),
			storedRun(prompt, "google-ai-mode", "succeeded"),
		]);
		const runPromptFn = multiPlatformRunPrompt((promptValue, scrapeConfigs) => ({
			promptValue,
			runs: scrapeConfigs.map((config) => runFor(promptValue, config.model)),
		}));

		const outcome = await runAllPrompts(
			threePlatformJobData,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, { store: memory.store }),
		);

		expect(runPromptFn).toHaveBeenCalledTimes(1);
		expect(callsConfigs(runPromptFn, 0)).toEqual(["gemini"]);
		expect(outcome.failedRuns).toEqual([]);
		expect(outcome.runs).toHaveLength(3);
		expect(memory.saves).toHaveLength(1);
	});

	it("does not submit anything again once every response is stored", async () => {
		const prompt = "which tool is best?";
		const memory = memoryStore([
			storedRun(prompt, "chatgpt", "succeeded"),
			storedRun(prompt, "gemini", "succeeded"),
			storedRun(prompt, "google-ai-mode", "succeeded"),
		]);
		const runPromptFn = multiPlatformRunPrompt((promptValue, scrapeConfigs) => ({
			promptValue,
			runs: scrapeConfigs.map((config) => runFor(promptValue, config.model)),
		}));

		const outcome = await runAllPrompts(
			threePlatformJobData,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, { store: memory.store }),
		);

		expect(runPromptFn).not.toHaveBeenCalled();
		expect(memory.saves).toEqual([]);
		expect(outcome.runs).toHaveLength(3);
		expect(buildResult(threePlatformJobData, threePlatformConfigs, [prompt], outcome).coverage).toBe("complete");
	});

	it("repays an audit with a previously failed response at most once, then leaves it settled", async () => {
		const prompt = "which tool is best?";
		const memory = memoryStore([
			storedRun(prompt, "chatgpt", "succeeded"),
			storedRun(prompt, "google-ai-mode", "succeeded"),
			storedRun(prompt, "gemini", "failed", { attempts: 2, error: "BrightData snapshot sd_1 timed out" }),
		]);
		const runPromptFn = multiPlatformRunPrompt((promptValue, scrapeConfigs) => ({
			promptValue,
			runs: scrapeConfigs.map((config) => runFor(promptValue, config.model)),
		}));

		const outcome = await runAllPrompts(
			threePlatformJobData,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, { store: memory.store }),
		);

		expect(runPromptFn).not.toHaveBeenCalled();
		expect(outcome.failedRuns.map((run) => run.platformId)).toEqual(["gemini"]);
		expect(buildResult(threePlatformJobData, threePlatformConfigs, [prompt], outcome).coverage).toBe("partial");
	});

	it("does not pay to repeat a permanent provider failure", async () => {
		const prompt = "which tool is best?";
		const memory = memoryStore();
		const sleep = vi.fn(async () => undefined);
		const runPromptFn = multiPlatformRunPrompt((promptValue, scrapeConfigs) => ({
			promptValue,
			runs: scrapeConfigs
				.filter((config) => config.model !== "gemini")
				.map((config) => runFor(promptValue, config.model)),
			failedRuns: [
				{
					prompt: promptValue,
					platformId: "gemini",
					provider: "stub",
					model: "gemini",
					runNumber: 1,
					error: "Account suspended for this workspace",
				},
			],
		}));

		const outcome = await runAllPrompts(
			threePlatformJobData,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, { store: memory.store, sleep }),
		);

		expect(runPromptFn).toHaveBeenCalledTimes(1);
		expect(sleep).not.toHaveBeenCalled();
		expect(outcome.failedRuns.map((run) => run.error)).toEqual(["Account suspended for this workspace"]);
		expect(memory.saves.map((record) => record.failureKind)).toContain("permanent");
	});

	it("waits for Retry-After without exceeding the repair cap", async () => {
		const prompt = "which tool is best?";
		const memory = memoryStore();
		const sleep = vi.fn(async () => undefined);
		const runPromptFn = multiPlatformRunPrompt((promptValue, scrapeConfigs) => {
			if (runPromptFn.mock.calls.length === 1) {
				return {
					promptValue,
					runs: scrapeConfigs
						.filter((config) => config.model !== "gemini")
						.map((config) => runFor(promptValue, config.model)),
					failedRuns: [
						{
							prompt: promptValue,
							platformId: "gemini",
							provider: "stub",
							model: "gemini",
							runNumber: 1,
							error: "BrightData trigger failed (429): too many running jobs (retry-after: 900)",
						},
					],
				};
			}
			return { promptValue, runs: scrapeConfigs.map((config) => runFor(promptValue, config.model)) };
		});

		const outcome = await runAllPrompts(
			threePlatformJobData,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, { store: memory.store, sleep }),
		);

		expect(sleep).toHaveBeenCalledWith(900_000);
		expect(outcome.failedRuns).toEqual([]);
	});

	it("skips repair when Retry-After exceeds the remaining audit budget", async () => {
		const prompt = "which tool is best?";
		const memory = memoryStore();
		const sleep = vi.fn(async () => undefined);
		const runPromptFn = multiPlatformRunPrompt((promptValue, scrapeConfigs) => {
			if (runPromptFn.mock.calls.length === 1) {
				return {
					promptValue,
					runs: scrapeConfigs.filter((config) => config.model !== "gemini").map((config) => runFor(promptValue, config.model)),
					failedRuns: [
						{
							prompt: promptValue,
							platformId: "gemini",
							provider: "stub",
							model: "gemini",
							runNumber: 1,
							error: "BrightData trigger failed (429): too many running jobs (retry-after: 900)",
						},
					],
				};
			}
			return { promptValue, runs: scrapeConfigs.map((config) => runFor(promptValue, config.model)) };
		});

		const outcome = await runAllPrompts(
			threePlatformJobData,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, {
				store: memory.store,
				sleep,
				auditDeadlineMs: 1, // deadline already passed
			}),
		);

		expect(runPromptFn).toHaveBeenCalledTimes(1);
		expect(sleep).not.toHaveBeenCalled();
		expect(outcome.failedRuns.map((run) => run.platformId)).toEqual(["gemini"]);
	});
	it("still runs the audit when stored responses cannot be read or written", async () => {
		const prompt = "which tool is best?";
		const failingStore: ExternalAuditRunStore = {
			async load() {
				throw new Error('relation "external_audit_runs" does not exist');
			},
			async save() {
				throw new Error('relation "external_audit_runs" does not exist');
			},
		};
		const runPromptFn = multiPlatformRunPrompt((promptValue, scrapeConfigs) => ({
			promptValue,
			runs: scrapeConfigs.map((config) => runFor(promptValue, config.model)),
		}));

		const outcome = await runAllPrompts(
			threePlatformJobData,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, { store: failingStore }),
		);

		expect(runPromptFn).toHaveBeenCalledTimes(1);
		expect(callsConfigs(runPromptFn, 0)).toEqual(["chatgpt", "gemini", "google-ai-mode"]);
		expect(buildResult(threePlatformJobData, threePlatformConfigs, [prompt], outcome).coverage).toBe("complete");
	});

	it("skips repair when Retry-After exceeds the remaining audit budget", async () => {
		const prompt = "which tool is best?";
		const memory = memoryStore();
		const sleep = vi.fn(async () => undefined);
		const runPromptFn = multiPlatformRunPrompt((promptValue, scrapeConfigs) => {
			if (runPromptFn.mock.calls.length === 1) {
				return {
					promptValue,
					runs: scrapeConfigs.filter((config) => config.model !== "gemini").map((config) => runFor(promptValue, config.model)),
					failedRuns: [
						{
							prompt: promptValue,
							platformId: "gemini",
							provider: "stub",
							model: "gemini",
							runNumber: 1,
							error: "BrightData trigger failed (429): too many running jobs (retry-after: 900)",
						},
					],
				};
			}
			return { promptValue, runs: scrapeConfigs.map((config) => runFor(promptValue, config.model)) };
		});

		const outcome = await runAllPrompts(
			threePlatformJobData,
			threePlatformConfigs,
			[],
			[prompt],
			{} as never,
			() => undefined,
			dependencies(runPromptFn as never, {
				store: memory.store,
				sleep,
				auditDeadlineMs: 1,
			}),
		);

		expect(runPromptFn).toHaveBeenCalledTimes(1);
		expect(sleep).not.toHaveBeenCalled();
		expect(outcome.failedRuns.map((run) => run.platformId)).toEqual(["gemini"]);
	});
});
