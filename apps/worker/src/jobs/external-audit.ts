import { type ModelConfig, parseScrapeTargets } from "@workspace/config/scrape-targets";
import { db } from "@workspace/lib/db/db";
import { externalAudits, usageEvents } from "@workspace/lib/db/schema";
import {
	type ExternalAuditFailedRun,
	type ExternalAuditJobData,
	type ExternalAuditResult,
	type ExternalAuditRun,
	externalAuditResultSchema,
} from "@workspace/lib/external-audits";
import { cleanOnboardingUrl } from "@workspace/lib/onboarding";
import { estimateRunCostUsd } from "@workspace/lib/usage";
import { eq } from "drizzle-orm";
import type { Job } from "pg-boss";
import { mentionAnalyzer } from "../mention-judge/analyze";
import { type CompetitorResult, type ReportJobContext, type ReportJobData, runPrompt } from "../report-worker";
import {
	databaseExternalAuditRunStore,
	type ExternalAuditRunStore,
	failureKindFor,
	isRetryableFailure,
	repairDelayMs,
	type StoredExternalAuditRun,
} from "./external-audit-runs";

const MAX_EXTERNAL_RUNS_PER_PROMPT = 10;
export const DEFAULT_EXTERNAL_AUDIT_PROMPT_CONCURRENCY = 2;
export const MAX_EXTERNAL_AUDIT_PROMPT_CONCURRENCY = 5;

type RunOutcome = {
	runs: ExternalAuditRun[];
	failedRuns: ExternalAuditFailedRun[];
	failedPromptTexts: string[];
};

export function resolveExternalAuditRunsPerPrompt(data: Pick<ExternalAuditJobData, "runsPerPrompt">): number {
	const value = data.runsPerPrompt;
	if (!Number.isInteger(value) || value < 1 || value > MAX_EXTERNAL_RUNS_PER_PROMPT) {
		throw new Error(`Invalid runsPerPrompt for external audit: ${String(value)}`);
	}
	return value;
}

function assertPromptConcurrency(value: number, name: string): number {
	if (!Number.isInteger(value) || value < 1 || value > MAX_EXTERNAL_AUDIT_PROMPT_CONCURRENCY) {
		throw new Error(`${name} must be a whole number from 1 to ${MAX_EXTERNAL_AUDIT_PROMPT_CONCURRENCY}`);
	}
	return value;
}

export function resolveExternalAuditPromptConcurrency(env: NodeJS.ProcessEnv = process.env): number {
	const raw = env.EXTERNAL_AUDIT_PROMPT_CONCURRENCY?.trim();
	if (!raw) return DEFAULT_EXTERNAL_AUDIT_PROMPT_CONCURRENCY;
	if (!/^[1-9]\d*$/.test(raw)) {
		throw new Error(
			`EXTERNAL_AUDIT_PROMPT_CONCURRENCY must be a whole number from 1 to ${MAX_EXTERNAL_AUDIT_PROMPT_CONCURRENCY}`,
		);
	}
	return assertPromptConcurrency(Number(raw), "EXTERNAL_AUDIT_PROMPT_CONCURRENCY");
}

type RunPromptFn = typeof runPrompt;
export type RunAllPromptsDependencies = {
	runPromptFn?: RunPromptFn;
	setProgress?: (reference: string, progress: number) => Promise<void>;
	recordUsage?: typeof recordUsage;
	promptConcurrency?: number;
	env?: NodeJS.ProcessEnv;
	/** When present, settled responses are reused and each result is saved as it lands. */
	store?: ExternalAuditRunStore;
	/** Epoch ms after which no new work or repair is started. Defaults to 40 minutes. */
	auditDeadlineMs?: number;
	sleep?: (ms: number) => Promise<void>;
};

function competitorDomain(websiteUrl: string): string {
	const cleaned = cleanOnboardingUrl(websiteUrl) || websiteUrl;
	try {
		const url = new URL(cleaned.includes("://") ? cleaned : `https://${cleaned}`);
		return url.hostname.replace(/^www\./, "");
	} catch {
		return cleaned;
	}
}

async function setProgress(reference: string, progress: number): Promise<void> {
	await db
		.update(externalAudits)
		.set({ progress: Math.round(progress), updatedAt: new Date() })
		.where(eq(externalAudits.externalRef, reference));
}

async function recordUsage(
	data: ExternalAuditJobData,
	config: ModelConfig,
	eventType: "external_audit_run" | "external_audit_run_failed",
): Promise<void> {
	try {
		const cost = estimateRunCostUsd(config.provider, config.webSearch);
		await db.insert(usageEvents).values({
			organizationId: "external-audit",
			brandId: data.reference,
			promptId: null,
			eventType,
			provider: config.provider,
			model: config.model,
			webSearchEnabled: config.webSearch,
			units: 1,
			estimatedCostUsd: cost === null ? null : cost.toFixed(6),
		});
	} catch (error) {
		console.error("Failed to record external audit usage event:", error);
	}
}

type PromptExecutionOutcome = {
	runs: ExternalAuditRun[];
	failedRuns: ExternalAuditFailedRun[];
	failed: boolean;
};

type PromptExecutionDependencies = {
	invokeRunPrompt: RunPromptFn;
	recordRunUsage: NonNullable<RunAllPromptsDependencies["recordUsage"]>;
};

function failedPromptOutcome(
	configs: ModelConfig[],
	prompt: string,
	runsPerPrompt: number,
	message: string,
	runs: ExternalAuditRun[] = [],
): PromptExecutionOutcome {
	const failedRuns = configs.flatMap((config) =>
		Array.from({ length: runsPerPrompt }, (_, index) => ({
			prompt,
			platformId: config.model,
			provider: config.provider,
			model: config.model,
			runNumber: index + 1,
			error: message,
		})),
	);
	return { runs, failedRuns, failed: true };
}

async function reportPromptFailure(
	data: ExternalAuditJobData,
	configs: ModelConfig[],
	prompt: string,
	runsPerPrompt: number,
	message: string,
	log: (message: string) => void,
	recordRunUsage: NonNullable<RunAllPromptsDependencies["recordUsage"]>,
	runs: ExternalAuditRun[] = [],
): Promise<PromptExecutionOutcome> {
	log(`Prompt failed: ${message}`);
	for (const config of configs) {
		for (let runNumber = 1; runNumber <= runsPerPrompt; runNumber += 1) {
			await recordRunUsage(data, config, "external_audit_run_failed");
		}
	}
	return failedPromptOutcome(configs, prompt, runsPerPrompt, message, runs);
}

async function executePrompt(
	data: ExternalAuditJobData,
	configs: ModelConfig[],
	competitors: CompetitorResult[],
	prompt: string,
	runsPerPrompt: number,
	context: ReportJobContext,
	log: (message: string) => void,
	{ invokeRunPrompt, recordRunUsage }: PromptExecutionDependencies,
): Promise<PromptExecutionOutcome> {
	const runs: ExternalAuditRun[] = [];
	const failedRuns: ExternalAuditFailedRun[] = [];
	try {
		const result = await invokeRunPrompt(
			prompt,
			data.brandName,
			[],
			data.brandWebsite,
			competitors,
			configs,
			context,
			data.targetCountry,
			runsPerPrompt,
			// A snapshot that became ready as polling expired is read rather than
			// triggering the same prompt again; only external audits pay per run.
			{ settleFailures: true, recoverOnTimeout: true },
		);
		for (const run of result.runs) {
			runs.push({
				prompt,
				platformId: run.model,
				provider: run.provider,
				model: run.model,
				version: run.version,
				webSearchEnabled: run.webSearchEnabled,
				status: "succeeded",
				textContent: run.textContent,
				rawOutput: run.rawOutput,
				webQueries: run.webQueries,
				brandMentioned: run.brandMentioned,
				competitorsMentioned: run.competitorsMentioned,
				brandSentiment: run.brandSentiment,
				competitorSentiments: run.competitorSentiments,
				citations: run.citations.map((citation) => ({
					url: citation.url,
					title: citation.title,
					domain: citation.domain,
					citationIndex: citation.citationIndex,
				})),
			});
			await recordRunUsage(
				data,
				{
					provider: run.provider,
					model: run.model,
					version: run.version,
					webSearch: run.webSearchEnabled,
				},
				"external_audit_run",
			);
		}
		for (const failure of result.failedRuns ?? []) {
			failedRuns.push({
				prompt,
				platformId: failure.platformId,
				provider: failure.provider,
				model: failure.model,
				runNumber: failure.runNumber,
				error: failure.error,
			});
			const config =
				configs.find((candidate) => candidate.model === failure.model && candidate.provider === failure.provider) ??
				configs.find((candidate) => candidate.model === failure.platformId);
			if (config) await recordRunUsage(data, config, "external_audit_run_failed");
		}
		return { runs, failedRuns, failed: failedRuns.length > 0 };
	} catch (error) {
		const message = error instanceof Error ? error.message : "Unknown error";
		return reportPromptFailure(data, configs, prompt, runsPerPrompt, message, log, recordRunUsage, runs);
	}
}

type RunIdentity = { prompt: string; platformId: string; runNumber: number };

function identityKey(identity: RunIdentity): string {
	return `${identity.prompt}\u0000${identity.platformId}\u0000${identity.runNumber}`;
}

function expectedIdentities(prompt: string, configs: ModelConfig[], runsPerPrompt: number): RunIdentity[] {
	return configs.flatMap((config) =>
		Array.from({ length: runsPerPrompt }, (_, index) => ({
			prompt,
			platformId: config.model,
			runNumber: index + 1,
		})),
	);
}

function successfulRecord(
	prompt: string,
	platformId: string,
	runNumber: number,
	run: ExternalAuditRun,
	attempts = 1,
): StoredExternalAuditRun {
	return { prompt, platformId, runNumber, attempts, status: "succeeded", run, error: null, failureKind: null };
}

function failedRecord(
	prompt: string,
	platformId: string,
	runNumber: number,
	error: string,
	attempts = 1,
): StoredExternalAuditRun {
	return {
		prompt,
		platformId,
		runNumber,
		attempts,
		status: "failed",
		run: null,
		error,
		failureKind: failureKindFor(error),
	};
}

async function persistRecord(
	store: ExternalAuditRunStore,
	reference: string,
	record: StoredExternalAuditRun,
): Promise<StoredExternalAuditRun> {
	try {
		await store.save(reference, record);
	} catch (error) {
		// The response is already in memory for this attempt; a failed write only
		// costs a repeat after a restart, so it must not fail the whole audit.
		console.error(
			`Failed to persist external audit run for ${reference} (${record.platformId} #${record.runNumber}):`,
			error,
		);
	}
	return record;
}

function storedPromptOutcome(
	prompt: string,
	configs: ModelConfig[],
	runsPerPrompt: number,
	records: Map<string, StoredExternalAuditRun>,
): PromptExecutionOutcome {
	const runs: ExternalAuditRun[] = [];
	const failedRuns: ExternalAuditFailedRun[] = [];

	for (const config of configs) {
		for (let runNumber = 1; runNumber <= runsPerPrompt; runNumber += 1) {
			const record = records.get(identityKey({ prompt, platformId: config.model, runNumber }));
			if (record?.status === "succeeded" && record.run) {
				runs.push(record.run);
				continue;
			}
			failedRuns.push({
				prompt,
				platformId: config.model,
				provider: config.provider,
				model: config.model,
				runNumber,
				error: record?.error ?? "Run was not recorded",
			});
		}
	}

	return { runs, failedRuns, failed: failedRuns.length > 0 };
}

async function persistRecords(
	store: ExternalAuditRunStore,
	reference: string,
	toSave: StoredExternalAuditRun[],
	records: Map<string, StoredExternalAuditRun>,
): Promise<void> {
	const saved = await Promise.all(toSave.map((record) => persistRecord(store, reference, record)));
	for (const record of saved) records.set(identityKey(record), record);
}

/**
 * A prompt's outcome only names failures by run number, so failures claim their
 * own number and successful runs fill the rest in the order the provider
 * returned them. Without this the stored row for a retried prompt would be
 * keyed to the wrong run.
 */
function assignedRecords(
	prompt: string,
	configs: ModelConfig[],
	runsPerPrompt: number,
	outcome: PromptExecutionOutcome,
): StoredExternalAuditRun[] {
	const assigned: StoredExternalAuditRun[] = [];

	for (const config of configs) {
		const failures = new Map(
			outcome.failedRuns
				.filter((failure) => (failure.platformId ?? failure.model) === config.model)
				.map((failure) => [failure.runNumber ?? 1, failure]),
		);
		const successes = outcome.runs.filter((run) => run.platformId === config.model);
		let nextSuccess = 0;

		for (let runNumber = 1; runNumber <= runsPerPrompt; runNumber += 1) {
			const failure = failures.get(runNumber);
			if (failure) {
				assigned.push(failedRecord(prompt, config.model, runNumber, failure.error ?? "Unknown error"));
				continue;
			}
			const run = successes[nextSuccess];
			if (!run) continue;
			nextSuccess += 1;
			assigned.push(successfulRecord(prompt, config.model, runNumber, run));
		}
	}

	return assigned;
}

/**
 * Executes only the identities this audit has not settled yet, then repairs this
 * prompt's retryable failures once. Repairs start as soon as the prompt settles
 * instead of waiting for unrelated prompts, so one slow platform does not delay
 * recovery for the rest of the audit.
 */
async function executeStoredPrompt(
	data: ExternalAuditJobData,
	configs: ModelConfig[],
	competitors: CompetitorResult[],
	prompt: string,
	runsPerPrompt: number,
	context: ReportJobContext,
	log: (message: string) => void,
	promptDependencies: PromptExecutionDependencies,
	store: ExternalAuditRunStore,
	records: Map<string, StoredExternalAuditRun>,
	sleep: (ms: number) => Promise<void>,
	deadline: number,
): Promise<PromptExecutionOutcome> {
	const configsByModel = new Map(configs.map((config) => [config.model, config]));
	const expected = expectedIdentities(prompt, configs, runsPerPrompt);
	const missing = expected.filter((identity) => !records.has(identityKey(identity)));

	if (missing.length === expected.length) {
		const outcome = await executePrompt(
			data,
			configs,
			competitors,
			prompt,
			runsPerPrompt,
			context,
			log,
			promptDependencies,
		);
		await persistRecords(store, data.reference, assignedRecords(prompt, configs, runsPerPrompt, outcome), records);
	} else if (missing.length > 0) {
		const neededByConfig = new Map<ModelConfig, RunIdentity[]>();
		for (const identity of missing) {
			const config = configsByModel.get(identity.platformId);
			if (!config) continue;
			neededByConfig.set(config, [...(neededByConfig.get(config) ?? []), identity]);
		}

		await Promise.all(
			[...neededByConfig].map(async ([config, identities]) => {
				if (identities.length === runsPerPrompt) {
					const outcome = await executePrompt(
						data,
						[config],
						competitors,
						prompt,
						runsPerPrompt,
						context,
						log,
						promptDependencies,
					);
					await persistRecords(
						store,
						data.reference,
						assignedRecords(prompt, [config], runsPerPrompt, outcome),
						records,
					);
					return;
				}

				await Promise.all(
					identities.map(async (identity) => {
						const outcome = await executePrompt(
							data,
							[config],
							competitors,
							prompt,
							1,
							context,
							log,
							promptDependencies,
						);
						const record = outcome.runs[0]
							? successfulRecord(prompt, config.model, identity.runNumber, outcome.runs[0])
							: failedRecord(prompt, config.model, identity.runNumber, outcome.failedRuns[0]?.error ?? "Unknown error");
						await persistRecords(store, data.reference, [record], records);
					}),
				);
			}),
		);
	}

	const repairable = [...records.values()].filter(
		(record) =>
			record.prompt === prompt &&
			record.status === "failed" &&
			isRetryableFailure(record.failureKind ?? failureKindFor(record.error), record.attempts),
	);

	if (repairable.length > 0) {
		log(`Repairing ${repairable.length} failed run(s) for prompt: "${prompt}"`);
	}

	await Promise.all(
		repairable.map(async (record) => {
			const config = configsByModel.get(record.platformId);
			if (!config) return;
			const kind = record.failureKind ?? failureKindFor(record.error);
			const delay = repairDelayMs(kind, record.error, record.attempts);
			if (delay === null) return; // permanent — preserve failure reason

			const remaining = deadline - Date.now();
			if (delay > remaining) return; // Retry-After exceeds budget — skip repair

			await sleep(delay);

			const outcome = await executePrompt(data, [config], competitors, prompt, 1, context, log, promptDependencies);
			const attempts = record.attempts + 1;
			const next = outcome.runs[0]
				? successfulRecord(prompt, config.model, record.runNumber, outcome.runs[0], attempts)
				: failedRecord(
						prompt,
						config.model,
						record.runNumber,
						outcome.failedRuns[0]?.error ?? "Unknown error",
						attempts,
					);
			await persistRecords(store, data.reference, [next], records);
		}),
	);

	return storedPromptOutcome(prompt, configs, runsPerPrompt, records);
}

function storedRecordsFor(
	loaded: StoredExternalAuditRun[],
	prompts: string[],
	configs: ModelConfig[],
	runsPerPrompt: number,
): Map<string, StoredExternalAuditRun> {
	const expected = new Set(
		prompts.flatMap((prompt) =>
			expectedIdentities(prompt, configs, runsPerPrompt).map((identity) => identityKey(identity)),
		),
	);
	const records = new Map<string, StoredExternalAuditRun>();
	for (const record of loaded) {
		const key = identityKey(record);
		if (expected.has(key)) records.set(key, record);
	}
	return records;
}

function createProgressReporter(
	reference: string,
	total: number,
	updateProgress: (reference: string, progress: number) => Promise<void>,
) {
	let tail: Promise<void> = Promise.resolve();
	return {
		report(completed: number): Promise<void> {
			const progress = 10 + (completed / total) * 80;
			const update = tail.then(() => updateProgress(reference, progress));
			tail = update.catch((error) => {
				console.error(`Failed to update external audit progress for ${reference}:`, error);
			});
			return tail;
		},
		settle(): Promise<void> {
			return tail;
		},
	};
}

async function loadStoredRecords(
	store: ExternalAuditRunStore | undefined,
	reference: string,
	prompts: string[],
	configs: ModelConfig[],
	runsPerPrompt: number,
): Promise<Map<string, StoredExternalAuditRun>> {
	const records = new Map<string, StoredExternalAuditRun>();
	if (!store) return records;
	try {
		for (const [key, record] of storedRecordsFor(await store.load(reference), prompts, configs, runsPerPrompt)) {
			records.set(key, record);
		}
	} catch (error) {
		// Running without resume is better than failing an audit because the
		// lookup did: every save is best-effort for the same reason.
		console.error(`Failed to load stored responses for external audit ${reference}:`, error);
	}
	return records;
}

async function executePromptSafely(
	data: ExternalAuditJobData,
	configs: ModelConfig[],
	competitors: CompetitorResult[],
	prompt: string,
	runsPerPrompt: number,
	context: ReportJobContext,
	log: (message: string) => void,
	promptDependencies: PromptExecutionDependencies,
	store: ExternalAuditRunStore | undefined,
	records: Map<string, StoredExternalAuditRun>,
	sleep: (ms: number) => Promise<void>,
	auditDeadline: number,
): Promise<PromptExecutionOutcome> {
	try {
		if (store) {
			return await executeStoredPrompt(
				data,
				configs,
				competitors,
				prompt,
				runsPerPrompt,
				context,
				log,
				promptDependencies,
				store,
				records,
				sleep,
				auditDeadline,
			);
		}
		return await executePrompt(data, configs, competitors, prompt, runsPerPrompt, context, log, promptDependencies);
	} catch (error) {
		console.error(`Failed to execute external audit prompt ${data.reference}:`, error);
		return failedPromptOutcome(configs, prompt, runsPerPrompt, "Unknown error");
	}
}

export async function runAllPrompts(
	data: ExternalAuditJobData,
	configs: ModelConfig[],
	competitors: CompetitorResult[],
	prompts: string[],
	context: ReportJobContext,
	log: (message: string) => void,
	dependencies: RunAllPromptsDependencies = {},
): Promise<RunOutcome> {
	const runs: ExternalAuditRun[] = [];
	const failedRuns: ExternalAuditFailedRun[] = [];
	const failedPromptTexts: string[] = [];
	const runsPerPrompt = resolveExternalAuditRunsPerPrompt(data);
	const concurrency = assertPromptConcurrency(
		dependencies.promptConcurrency ?? resolveExternalAuditPromptConcurrency(dependencies.env),
		"promptConcurrency",
	);
	const promptDependencies: PromptExecutionDependencies = {
		invokeRunPrompt: dependencies.runPromptFn ?? runPrompt,
		recordRunUsage: dependencies.recordUsage ?? recordUsage,
	};
	const updateProgress = dependencies.setProgress ?? setProgress;
	const store = dependencies.store;
	const sleep = dependencies.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	const auditDeadline = Date.now() + (dependencies.auditDeadlineMs ?? 40 * 60 * 1000);
	const records = await loadStoredRecords(store, data.reference, prompts, configs, runsPerPrompt);
	const outcomes = new Array<PromptExecutionOutcome | undefined>(prompts.length);
	const progressReporter = createProgressReporter(data.reference, prompts.length, updateProgress);
	let nextIndex = 0;
	let completed = 0;

	const workers = Array.from({ length: Math.min(concurrency, prompts.length) }, async () => {
		for (;;) {
			const index = nextIndex++;
			if (index >= prompts.length) return;
			const prompt = prompts[index];
			const outcome =
				Date.now() >= auditDeadline
					? failedPromptOutcome(configs, prompt, runsPerPrompt, "Audit deadline exceeded")
					: await executePromptSafely(
							data,
							configs,
							competitors,
							prompt,
							runsPerPrompt,
							context,
							log,
							promptDependencies,
							store,
							records,
							sleep,
							auditDeadline,
						);
			outcomes[index] = outcome;
			completed += 1;
			await progressReporter.report(completed);
		}
	});

	await Promise.all(workers);
	await progressReporter.settle();
	for (const [index, outcome] of outcomes.entries()) {
		if (!outcome) continue;
		runs.push(...outcome.runs);
		failedRuns.push(...outcome.failedRuns);
		if (outcome.failed) failedPromptTexts.push(prompts[index]);
	}

	return { runs, failedRuns, failedPromptTexts };
}

export function buildResult(
	data: ExternalAuditJobData,
	configs: ModelConfig[],
	prompts: string[],
	outcome: RunOutcome,
): ExternalAuditResult {
	return {
		schemaVersion: 1,
		reference: data.reference,
		brandName: data.brandName,
		brandWebsite: data.brandWebsite,
		targetCountry: data.targetCountry,
		competitors: data.competitors,
		prompts,
		platforms: [...new Set(configs.map((config) => config.model))],
		runsPerPrompt: resolveExternalAuditRunsPerPrompt(data),
		expectedRuns: prompts.length * configs.length * resolveExternalAuditRunsPerPrompt(data),
		successfulRuns: outcome.runs.length,
		failedRuns: outcome.failedRuns.length,
		failedPrompts: outcome.failedPromptTexts.length,
		failedPromptTexts: outcome.failedPromptTexts,
		failedRunDetails: outcome.failedRuns,
		coverage: outcome.failedRuns.length === 0 ? "complete" : outcome.runs.length === 0 ? "incomplete" : "partial",
		runs: outcome.runs,
		generatedAt: new Date().toISOString(),
	};
}

async function processOne(job: Job<ExternalAuditJobData>): Promise<void> {
	const data = job.data;
	const log = (message: string) => console.log(`[External audit ${data.reference}] ${message}`);
	resolveExternalAuditRunsPerPrompt(data);
	const context = {
		data: {
			reportId: data.reference,
			brandName: data.brandName,
			brandWebsite: data.brandWebsite,
		} satisfies ReportJobData,
		log,
		updateProgress: (progress: number) => setProgress(data.reference, progress),
	};

	log(`Processing external audit for ${data.brandName}`);
	mentionAnalyzer();
	await db
		.update(externalAudits)
		.set({ status: "processing", progress: 5, errorMessage: null, updatedAt: new Date() })
		.where(eq(externalAudits.externalRef, data.reference));

	const configured = parseScrapeTargets(process.env.SCRAPE_TARGETS ?? "");
	const requestedPlatforms = data.platforms?.map((platform) => platform.trim()).filter(Boolean) ?? [];
	const configs = requestedPlatforms.length
		? configured.filter((config) => requestedPlatforms.includes(config.model))
		: configured;
	if (configs.length === 0) throw new Error("SCRAPE_TARGETS has no configured targets for this external audit");
	const missingPlatforms = requestedPlatforms.filter(
		(platform) => !configs.some((config) => config.model === platform),
	);
	if (missingPlatforms.length > 0) {
		throw new Error(`SCRAPE_TARGETS is missing requested platforms: ${missingPlatforms.join(", ")}`);
	}

	const competitors: CompetitorResult[] = data.competitors.map((competitor) => ({
		name: competitor.name,
		domain: competitorDomain(competitor.websiteUrl),
	}));
	const prompts = data.prompts.map((prompt) => prompt.trim().toLowerCase()).filter(Boolean);
	if (prompts.length === 0) throw new Error("No prompts were supplied for the external audit");

	const outcome = await runAllPrompts(data, configs, competitors, prompts, context, log, {
		store: databaseExternalAuditRunStore,
	});
	if (outcome.runs.length === 0 && outcome.failedRuns.length === 0) {
		throw new Error("Every external audit prompt failed");
	}

	const result = externalAuditResultSchema.parse(buildResult(data, configs, prompts, outcome));
	await db
		.update(externalAudits)
		.set({
			status: "completed",
			progress: 100,
			resultJson: result,
			completedAt: new Date(),
			updatedAt: new Date(),
		})
		.where(eq(externalAudits.externalRef, data.reference));
	log(`Completed external audit with ${outcome.runs.length} successful runs`);
}

export async function externalAuditJob(jobs: Job<ExternalAuditJobData>[]): Promise<void> {
	for (const job of jobs) {
		try {
			await processOne(job);
		} catch (error) {
			const message = error instanceof Error ? error.message : "Unknown error";
			console.error(`[External audit ${job.data.reference}] Failed: ${message}`);
			await db
				.update(externalAudits)
				.set({ status: "failed", errorMessage: message, updatedAt: new Date() })
				.where(eq(externalAudits.externalRef, job.data.reference));
		}
	}
}
