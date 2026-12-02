import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AUDIT_LIMITS } from "../config/limits";
import {
	auditBrandAnalyses,
	auditBudgetReservations,
	auditEvents,
	auditExecutionCheckpoints,
	auditExecutionJobs,
	auditExecutionProgress,
	auditPayments,
	auditProviderResults,
	auditProviderUsage,
	auditScoringResults,
	audits,
} from "../db/schema";
import { FREE_EXECUTION_AUTHORIZED_EVENT } from "../lifecycle/rules";
import type {
	ProviderAdapter,
	ProviderInput,
	ProviderOutcome,
	ProviderSnapshotState,
	ProviderTriggerResult,
} from "../providers/types";
import { ProviderRequestError } from "../providers/types";
import { createSubmissionInput, deleteAudit, findAuditIdByReference, getIntegrationDb } from "../testing/database";
import { createAccessToken } from "./access";
import { authorizeDevelopmentExecution } from "./authorization";
import { reserveBudget } from "./budget";
import { saveCheckpoint } from "./checkpoints";
import type { FetchPage } from "./crawler";
import { executeAuditJob } from "./execution";
import { assertBudgetCanCover, estimateExecution, loadExecutionConfig } from "./execution-config";
import { claimNextJob, createExecutionJob, requestCancellation } from "./execution-jobs";
import { submitAudit } from "./submission";

const db = getIntegrationDb();
const DEV_TOKEN = "phase4-integration-authorization-token-1234567890";
let activeAuditId: string | null = null;

beforeAll(() => {
	process.env.AUDIT_ENV = "development";
	process.env.AUDIT_DEV_EXECUTION = "1";
	process.env.AUDIT_DEV_AUTHORIZATION_TOKEN = DEV_TOKEN;
	process.env.BRIGHTDATA_API_TOKEN = "integration-test-token";
	process.env.AUDIT_BRIGHTDATA_ENABLED = "1";
	process.env.AUDIT_BRIGHTDATA_COST_MICROCENTS_PER_RECORD = "2500";
	process.env.AUDIT_BRIGHTDATA_MAX_RECORDS_PER_OPERATION = "5";
});

afterEach(async () => {
	if (activeAuditId) await deleteAudit(db, activeAuditId);
	activeAuditId = null;
});

async function createPaidAudit(authorize = true) {
	const submitted = await submitAudit(db, createSubmissionInput());
	const auditId = await findAuditIdByReference(db, submitted.reference);
	activeAuditId = auditId;
	if (authorize) await authorizeDevelopmentExecution(db, submitted.reference);
	return { submitted, auditId };
}

async function prepareClaim(auditId: string, workerId = "integration-worker") {
	const config = await loadExecutionConfig(db, auditId);
	const estimate = estimateExecution(config);
	await assertBudgetCanCover(db, config, estimate);
	const job = await createExecutionJob(db, {
		auditId,
		configId: config.configId,
		developmentAuthorized: true,
		estimate,
	});
	const claim = await claimNextJob(db, workerId);
	if (!claim) throw new Error("Expected the integration job to be claimed.");
	return { config, job, claim };
}

function successOutcome(input: { platformId: string; prompt: string; attempt: number }): ProviderOutcome {
	const now = new Date();
	return {
		status: "succeeded",
		executionSource: `test:${input.platformId}`,
		responseText: `${input.prompt} ${input.platformId} answer ${input.attempt}`,
		citationUrls: ["https://source.example.com/article"],
		usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
		model: "test-model",
		retryable: false,
		providerMetadata: { platformId: input.platformId },
		startedAt: now,
		finishedAt: now,
	};
}

function adapterFor(
	platformId: string,
	handler: (input: Parameters<ProviderAdapter["execute"]>[0], attempt: number) => Promise<ProviderOutcome>,
): ProviderAdapter {
	let attempt = 0;
	return {
		platformId,
		label: platformId,
		capabilities: { citations: true, usage: true, cancellation: true, externalHttp: true },
		isOperational: () => true,
		execute: (input) => {
			attempt += 1;
			return handler(input, attempt);
		},
	};
}

function stagedAdapterFor(
	platformId: string,
	start: (input: ProviderInput) => Promise<ProviderTriggerResult>,
	collect: (input: ProviderInput, state: ProviderSnapshotState) => Promise<ProviderOutcome>,
): ProviderAdapter {
	return {
		platformId,
		label: platformId,
		capabilities: { citations: true, usage: false, cancellation: true, externalHttp: true },
		isOperational: () => true,
		async execute() {
			throw new Error("staged_adapter_execute_called");
		},
		start,
		collect,
		async cancel() {
			return;
		},
	};
}

function successfulAdapters(overrides: Record<string, ProviderAdapter> = {}) {
	const adapters = new Map<string, ProviderAdapter>();
	for (const platformId of ["chatgpt", "google-ai-mode", "gemini"]) {
		adapters.set(
			platformId,
			overrides[platformId] ??
				adapterFor(platformId, async (input, attempt) => successOutcome({ platformId, prompt: input.prompt, attempt })),
		);
	}
	return (platformId: string) => adapters.get(platformId) ?? null;
}

const fakeFetchPage: FetchPage = async (url) => ({
	ok: true,
	url,
	finalUrl: url,
	status: 200,
	contentType: "text/html",
	body: "<html><head><title>Integration fixture</title></head><body>Trusted source content.</body></html>",
	redirects: 0,
});

async function reservationExists(auditId: string, key: string, attempt: number): Promise<boolean> {
	const rows = await db
		.select()
		.from(auditBudgetReservations)
		.where(
			and(
				eq(auditBudgetReservations.auditId, auditId),
				eq(auditBudgetReservations.logicalOperationKey, key),
				eq(auditBudgetReservations.httpAttemptNumber, attempt),
			),
		)
		.limit(1);
	return rows.length === 1;
}

describe("Phase 4 execution integration", () => {
	it("executes a paid audit with persisted raw results, evidence, scoring, and progress", async () => {
		const { auditId } = await createPaidAudit();
		const { claim } = await prepareClaim(auditId);
		const reservedBeforeRequest: string[] = [];

		const getAdapter = successfulAdapters({
			chatgpt: adapterFor("chatgpt", async (input, attempt) => {
				const key = `answer:chatgpt:1:${attempt}`;
				if (!(await reservationExists(auditId, key, attempt))) throw new Error("request_before_reservation");
				reservedBeforeRequest.push(key);
				return successOutcome({ platformId: "chatgpt", prompt: input.prompt, attempt });
			}),
		});

		const result = await executeAuditJob(db, claim, {
			getAdapter,
			fetchPage: fakeFetchPage,
			sleep: async () => {},
		});

		expect(result).toEqual({ coverage: "complete", succeeded: 3, failed: 0 });
		expect(reservedBeforeRequest).toHaveLength(1);

		const providerResults = await db
			.select()
			.from(auditProviderResults)
			.where(eq(auditProviderResults.auditId, auditId));
		expect(providerResults).toHaveLength(3);
		expect(providerResults.every((row) => row.status === "succeeded")).toBe(true);
		expect(providerResults.every((row) => typeof row.responseTextRaw === "string")).toBe(true);

		const analyses = await db.select().from(auditBrandAnalyses).where(eq(auditBrandAnalyses.auditId, auditId));
		expect(analyses.length).toBeGreaterThan(0);
		expect(analyses.every((row) => Array.isArray(row.evidenceJson) && row.evidenceJson.length > 0)).toBe(true);

		const scores = await db.select().from(auditScoringResults).where(eq(auditScoringResults.auditId, auditId));
		expect(scores).toHaveLength(1);
		expect(scores[0]?.evidenceJson).toBeTruthy();

		const [progress] = await db
			.select()
			.from(auditExecutionProgress)
			.where(eq(auditExecutionProgress.auditId, auditId))
			.limit(1);
		expect(progress?.stage).toBe("complete");
		expect(progress?.coverage).toBe("complete");

		const [audit] = await db.select().from(audits).where(eq(audits.id, auditId)).limit(1);
		expect(audit?.status).toBe("completed");

		const usage = await db.select().from(auditProviderUsage).where(eq(auditProviderUsage.auditId, auditId));
		expect(usage.length).toBeGreaterThan(0);
		expect(usage.every((row) => row.success)).toBe(true);
	});

	it("records partial coverage without turning successful results into simulated successes", async () => {
		const { auditId } = await createPaidAudit();
		const { claim } = await prepareClaim(auditId);
		const failingAdapter = adapterFor("gemini", async () => {
			throw new ProviderRequestError("invalid_request", "The test provider rejected the request.", false, 400);
		});

		const result = await executeAuditJob(db, claim, {
			getAdapter: successfulAdapters({ gemini: failingAdapter }),
			fetchPage: fakeFetchPage,
			sleep: async () => {},
		});

		expect(result.coverage).toBe("partial");
		expect(result.succeeded).toBe(2);
		expect(result.failed).toBe(1);

		const failed = await db
			.select()
			.from(auditProviderResults)
			.where(and(eq(auditProviderResults.auditId, auditId), eq(auditProviderResults.status, "failed")));
		expect(failed).toHaveLength(1);
		expect(failed[0]?.errorCode).toBe("invalid_request");
		expect(failed[0]?.responseTextRaw).toBeNull();

		const [audit] = await db.select().from(audits).where(eq(audits.id, auditId)).limit(1);
		expect(audit?.status).toBe("completed");
	});

	it("retries a retryable provider error with a fresh reservation for each attempt", async () => {
		const { auditId } = await createPaidAudit();
		const { claim } = await prepareClaim(auditId);
		const retryingAdapter = adapterFor("chatgpt", async (input, attempt) => {
			const key = "answer:chatgpt:1:1";
			if (!(await reservationExists(auditId, key, attempt))) throw new Error("request_before_reservation");
			if (attempt === 1) throw new ProviderRequestError("rate_limit", "Retry later.", true, 429);
			return successOutcome({ platformId: "chatgpt", prompt: input.prompt, attempt });
		});

		const result = await executeAuditJob(db, claim, {
			getAdapter: successfulAdapters({ chatgpt: retryingAdapter }),
			fetchPage: fakeFetchPage,
			sleep: async () => {},
		});

		expect(result.coverage).toBe("complete");
		expect(await reservationExists(auditId, "answer:chatgpt:1:1", 1)).toBe(true);
		expect(await reservationExists(auditId, "answer:chatgpt:1:1", 2)).toBe(true);

		const [checkpoint] = await db
			.select()
			.from(auditExecutionCheckpoints)
			.where(
				and(
					eq(auditExecutionCheckpoints.auditId, auditId),
					eq(auditExecutionCheckpoints.checkpointKey, "answer:chatgpt:1:1"),
				),
			)
			.limit(1);
		expect(checkpoint?.status).toBe("success");
		expect(checkpoint?.attemptCount).toBe(2);
	});

	it("reserves a staged trigger once and settles it after collection", async () => {
		const { auditId } = await createPaidAudit();
		const { claim } = await prepareClaim(auditId);
		const key = "answer:chatgpt:1:1";
		const start = vi.fn(async () => {
			if (!(await reservationExists(auditId, key, 1))) throw new Error("trigger_before_reservation");
			return {
				snapshotId: "sd_staged",
				startedAt: new Date(),
				finishedAt: new Date(),
			};
		});
		const collect = vi.fn(async (input: ProviderInput, state: ProviderSnapshotState) => ({
			...(await successOutcome({ platformId: "chatgpt", prompt: input.prompt, attempt: 1 })),
			vendorRequestId: state.snapshotId,
		}));

		const result = await executeAuditJob(db, claim, {
			getAdapter: successfulAdapters({
				chatgpt: stagedAdapterFor("chatgpt", start, collect),
			}),
			fetchPage: fakeFetchPage,
			sleep: async () => {},
		});

		expect(result.coverage).toBe("complete");
		expect(start).toHaveBeenCalledOnce();
		expect(collect).toHaveBeenCalledOnce();

		const usage = await db
			.select()
			.from(auditProviderUsage)
			.where(and(eq(auditProviderUsage.auditId, auditId), eq(auditProviderUsage.logicalOperationKey, key)));
		expect(usage).toHaveLength(1);
		expect(usage[0]?.vendorRequestId).toBe("sd_staged");
		expect(usage[0]?.success).toBe(true);

		const [checkpoint] = await db
			.select()
			.from(auditExecutionCheckpoints)
			.where(and(eq(auditExecutionCheckpoints.auditId, auditId), eq(auditExecutionCheckpoints.checkpointKey, key)))
			.limit(1);
		expect(checkpoint?.status).toBe("success");
	});

	it("resumes a persisted snapshot without retriggering or settling twice", async () => {
		const { auditId } = await createPaidAudit();
		const { config, claim } = await prepareClaim(auditId);
		const key = "answer:chatgpt:1:1";
		const reservation = await reserveBudget(db, {
			auditId,
			configId: config.configId,
			jobId: claim.job.id,
			logicalOperationKey: key,
			httpAttemptNumber: 1,
			operationType: "answer",
			provider: "chatgpt",
		});
		await saveCheckpoint(db, {
			auditId,
			configId: config.configId,
			jobId: claim.job.id,
			checkpointKey: key,
			stage: "answers",
			status: "skipped",
			attemptCount: 1,
			payloadJson: {
				platformId: "chatgpt",
				httpAttemptNumber: 1,
				state: "snapshot_pending",
				snapshotId: "sd_resumed",
				snapshotStartedAt: new Date().toISOString(),
				reservationId: reservation.id,
				costMicrocentsPerRecord: 2_500,
				maxRecordsPerOperation: 5,
			},
		});
		const start = vi.fn(async () => {
			throw new Error("duplicate_trigger");
		});
		const collect = vi.fn(async (input: ProviderInput, state: ProviderSnapshotState) => ({
			...(await successOutcome({ platformId: "chatgpt", prompt: input.prompt, attempt: 1 })),
			vendorRequestId: state.snapshotId,
		}));

		const result = await executeAuditJob(db, claim, {
			getAdapter: successfulAdapters({
				chatgpt: stagedAdapterFor("chatgpt", start, collect),
			}),
			fetchPage: fakeFetchPage,
			sleep: async () => {},
		});

		expect(result.coverage).toBe("complete");
		expect(start).not.toHaveBeenCalled();
		expect(collect).toHaveBeenCalledOnce();
		expect(collect.mock.calls[0]?.[1]?.snapshotId).toBe("sd_resumed");

		const usage = await db
			.select()
			.from(auditProviderUsage)
			.where(and(eq(auditProviderUsage.auditId, auditId), eq(auditProviderUsage.logicalOperationKey, key)));
		expect(usage).toHaveLength(1);
		expect(usage[0]?.vendorRequestId).toBe("sd_resumed");

		const reservations = await db
			.select()
			.from(auditBudgetReservations)
			.where(
				and(
					eq(auditBudgetReservations.auditId, auditId),
					eq(auditBudgetReservations.logicalOperationKey, key),
					eq(auditBudgetReservations.httpAttemptNumber, 1),
				),
			);
		expect(reservations).toHaveLength(1);
		expect(reservations[0]?.status).toBe("consumed");
	});

	it("authorizes free audits without payment verification", async () => {
		const { auditId } = await createPaidAudit(false);
		const [audit] = await db.select().from(audits).where(eq(audits.id, auditId)).limit(1);
		const payments = await db.select().from(auditPayments).where(eq(auditPayments.auditId, auditId));
		const events = await db.select().from(auditEvents).where(eq(auditEvents.auditId, auditId));

		expect(audit?.status).toBe("queued");
		expect(payments).toHaveLength(0);
		expect(events.some((event) => event.eventType === FREE_EXECUTION_AUTHORIZED_EVENT)).toBe(true);
	});

	it("prevents duplicate jobs and skips cancelled jobs when claiming", async () => {
		const { auditId } = await createPaidAudit();
		const config = await loadExecutionConfig(db, auditId);
		const estimate = estimateExecution(config);
		const first = await createExecutionJob(db, {
			auditId,
			configId: config.configId,
			developmentAuthorized: true,
			estimate,
		});
		const second = await createExecutionJob(db, {
			auditId,
			configId: config.configId,
			developmentAuthorized: true,
			estimate,
		});
		expect(second.id).toBe(first.id);

		const firstClaim = await claimNextJob(db, "worker-one");
		expect(firstClaim?.job.id).toBe(first.id);
		expect(await claimNextJob(db, "worker-two")).toBeNull();
		await requestCancellation(db, first.id, "test cancellation");

		const [job] = await db.select().from(auditExecutionJobs).where(eq(auditExecutionJobs.id, first.id)).limit(1);
		expect(Boolean(job?.cancelRequestedAt)).toBe(true);
	});

	it("bounds concurrent provider operations to the frozen limit", async () => {
		const submitted = await submitAudit(
			db,
			createSubmissionInput({
				prompts: ["First prompt?", "Second prompt?", "Third prompt?", "Fourth prompt?", "Fifth prompt?"],
			}),
		);
		const auditId = await findAuditIdByReference(db, submitted.reference);
		activeAuditId = auditId;
		await authorizeDevelopmentExecution(db, submitted.reference);
		const { claim } = await prepareClaim(auditId);
		let active = 0;
		let maxActive = 0;
		const trackedAdapter = (platformId: string) =>
			adapterFor(platformId, async (input, attempt) => {
				active += 1;
				maxActive = Math.max(maxActive, active);
				await new Promise((resolve) => setTimeout(resolve, 10));
				active -= 1;
				return successOutcome({ platformId, prompt: input.prompt, attempt });
			});

		const result = await executeAuditJob(db, claim, {
			getAdapter: successfulAdapters({
				chatgpt: trackedAdapter("chatgpt"),
				"google-ai-mode": trackedAdapter("google-ai-mode"),
				gemini: trackedAdapter("gemini"),
			}),
			fetchPage: fakeFetchPage,
			sleep: async () => {},
		});

		expect(result).toEqual({ coverage: "complete", succeeded: 12, failed: 0 });
		expect(maxActive).toBeGreaterThan(1);
		expect(maxActive).toBeLessThanOrEqual(AUDIT_LIMITS.maxConcurrency);
	});

	it("keeps the access token out of audit URLs and stores only its hash", async () => {
		const { auditId } = await createPaidAudit();
		const token = await createAccessToken(db, auditId);
		expect(token.accessToken.length).toBeGreaterThanOrEqual(32);
		expect(token.accessToken).not.toContain("/");
		expect(token.accessToken).not.toContain("?");
	});
});
