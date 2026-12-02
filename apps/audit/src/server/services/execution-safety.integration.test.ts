import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
	auditBudgetReservations,
	auditCostRecords,
	auditEvents,
	auditExecutionCheckpoints,
	auditExecutionJobs,
	auditProviderResults,
	auditProviderUsage,
	auditReservationRecoveryEvents,
} from "../db/schema";
import { isRecord } from "../providers/json";
import {
	type ProviderAdapter,
	type ProviderInput,
	type ProviderOutcome,
	ProviderRequestError,
	ProviderSnapshotPendingError,
	ProviderTriggerAmbiguousError,
	type ProviderTriggerResult,
} from "../providers/types";
import { createSubmissionInput, deleteAudit, findAuditIdByReference, getIntegrationDb } from "../testing/database";
import { authorizeDevelopmentExecution } from "./authorization";
import { consumeReservation } from "./budget";
import { reserveForAttempt } from "./budgeted-execution";
import { saveCheckpoint } from "./checkpoints";
import type { FetchPage } from "./crawler";
import { SettlementError, TriggerReconciliationRequiredError } from "./errors";
import { type ExecutionDependencies, executeAuditJob } from "./execution";
import { assertBudgetCanCover, estimateExecution, loadExecutionConfig } from "./execution-config";
import { claimNextJob, createExecutionJob } from "./execution-jobs";
import { recoverExpiredReservations } from "./reservation-recovery";
import { submitAudit } from "./submission";

const db = getIntegrationDb();
const DEV_TOKEN = "phase4-integration-authorization-token-1234567890";
const POLICY = { costMicrocentsPerRecord: 2_500, maxRecordsPerOperation: 5 };
const TARGET_PLATFORM = "chatgpt";
const OTHER_PLATFORMS = ["google-ai-mode", "gemini"];
let activeAuditId: string | null = null;

beforeAll(() => {
	process.env.AUDIT_ENV = "development";
	process.env.AUDIT_DEV_EXECUTION = "1";
	process.env.AUDIT_DEV_AUTHORIZATION_TOKEN = DEV_TOKEN;
});

beforeEach(() => {
	vi.stubEnv("BRIGHTDATA_API_TOKEN", "brightdata-integration-test-token");
	vi.stubEnv("AUDIT_BRIGHTDATA_ENABLED", "1");
});

afterEach(async () => {
	if (activeAuditId) await deleteAudit(db, activeAuditId);
	activeAuditId = null;
	vi.unstubAllEnvs();
});

async function createFixture() {
	const submitted = await submitAudit(db, createSubmissionInput());
	const auditId = await findAuditIdByReference(db, submitted.reference);
	activeAuditId = auditId;
	await authorizeDevelopmentExecution(db, submitted.reference);
	const config = await loadExecutionConfig(db, auditId);
	const estimate = estimateExecution(config);
	await assertBudgetCanCover(db, config, estimate);
	await createExecutionJob(db, {
		auditId,
		configId: config.configId,
		developmentAuthorized: true,
		estimate,
	});
	const claim = await claimNextJob(db, "safety-worker");
	if (!claim) throw new Error("Expected the integration job to be claimed.");
	return { auditId, configId: config.configId, claim };
}

function successOutcome(input: ProviderInput, deliveredRecords = 0): ProviderOutcome {
	const now = new Date();
	return {
		status: "succeeded",
		executionSource: `test:${input.platformId}`,
		responseText: `${input.prompt} answer`,
		citationUrls: ["https://source.example.com/article"],
		usage: { deliveredRecords, totalTokens: 1 },
		model: "test-model",
		retryable: false,
		providerMetadata: {},
		startedAt: now,
		finishedAt: now,
	};
}

function singleShotAdapter(platformId: string): ProviderAdapter {
	return {
		platformId,
		label: platformId,
		capabilities: { citations: true, usage: true, cancellation: true, externalHttp: true },
		isOperational: () => true,
		async execute(input) {
			return successOutcome(input);
		},
	};
}

type StagedHandlers = {
	start?: (input: ProviderInput) => Promise<ProviderTriggerResult>;
	collect?: (input: ProviderInput, state: { snapshotId: string; startedAt: Date }) => Promise<ProviderOutcome>;
	cancel?: (input: ProviderInput, state: { snapshotId: string; startedAt: Date }) => Promise<void>;
};

function stagedAdapter(handlers: StagedHandlers = {}) {
	const calls = { start: 0, collect: 0, cancel: 0 };
	const trigger = {
		snapshotId: "sd_safety_snapshot",
		startedAt: new Date("2026-01-01T00:00:00.000Z"),
		finishedAt: new Date("2026-01-01T00:00:01.000Z"),
	};
	const adapter: ProviderAdapter = {
		platformId: TARGET_PLATFORM,
		label: TARGET_PLATFORM,
		capabilities: { citations: true, usage: false, cancellation: true, externalHttp: true },
		isOperational: () => true,
		async execute() {
			throw new Error("staged adapter execute must not be used");
		},
		async start(input) {
			calls.start += 1;
			if (handlers.start) return handlers.start(input);
			return trigger;
		},
		async collect(input, state) {
			calls.collect += 1;
			if (handlers.collect) return handlers.collect(input, state);
			return successOutcome(input, 1);
		},
		async cancel(input, state) {
			calls.cancel += 1;
			if (handlers.cancel) await handlers.cancel(input, state);
		},
	};
	return { adapter, calls, trigger };
}

const fakeFetchPage: FetchPage = async (url) => ({
	ok: true,
	url,
	finalUrl: url,
	status: 200,
	contentType: "text/html",
	body: "<html><head><title>Safety fixture</title></head><body>Trusted source content.</body></html>",
	redirects: 0,
});

function dependenciesFor(
	target: ProviderAdapter,
	overrides: Partial<ExecutionDependencies> = {},
): ExecutionDependencies {
	let nextIndex = 101;
	const adapters = new Map<string, ProviderAdapter>([[TARGET_PLATFORM, target]]);
	for (const platformId of OTHER_PLATFORMS) adapters.set(platformId, singleShotAdapter(platformId));
	return {
		getAdapter: (platformId) => adapters.get(platformId) ?? null,
		fetchPage: fakeFetchPage,
		sleep: async () => {},
		generateIndex: () => nextIndex++,
		assertPreflight: () => {},
		getSpendPolicy: () => POLICY,
		...overrides,
	};
}

const checkpointKey = `answer:${TARGET_PLATFORM}:1:1`;

async function reservePendingOperation(
	auditId: string,
	configId: string,
	jobId: string,
	status: "reserved" | "consumed" = "reserved",
) {
	const reservation = await reserveForAttempt(db, {
		auditId,
		configId,
		jobId,
		logicalOperationKey: checkpointKey,
		operationType: "answer",
		provider: TARGET_PLATFORM,
		httpAttemptNumber: 1,
		estimatedCostCents: 2,
	});
	if (status === "consumed") {
		await consumeReservation(db, reservation.id, {
			success: true,
			deliveredRecords: 2,
			actualCostCents: 1,
			startedAt: new Date(),
			finishedAt: new Date(),
		});
	}
	return reservation;
}

async function saveSnapshotCheckpoint(
	auditId: string,
	configId: string,
	jobId: string,
	reservationId: string,
	snapshotId = "sd_existing_snapshot",
) {
	await saveCheckpoint(db, {
		auditId,
		configId,
		jobId,
		checkpointKey,
		stage: "answers",
		status: "skipped",
		attemptCount: 1,
		payloadJson: {
			platformId: TARGET_PLATFORM,
			httpAttemptNumber: 1,
			state: "snapshot_pending",
			reservationId,
			triggerIndex: 101,
			snapshotId,
			snapshotStartedAt: "2026-01-01T00:00:00.000Z",
			costMicrocentsPerRecord: POLICY.costMicrocentsPerRecord,
			maxRecordsPerOperation: POLICY.maxRecordsPerOperation,
		},
	});
}

async function reservationsFor(auditId: string) {
	return db
		.select()
		.from(auditBudgetReservations)
		.where(
			and(eq(auditBudgetReservations.auditId, auditId), eq(auditBudgetReservations.logicalOperationKey, checkpointKey)),
		);
}

async function usageFor(auditId: string) {
	return db
		.select()
		.from(auditProviderUsage)
		.where(and(eq(auditProviderUsage.auditId, auditId), eq(auditProviderUsage.logicalOperationKey, checkpointKey)));
}

async function costsFor(auditId: string, provider = TARGET_PLATFORM) {
	return db
		.select()
		.from(auditCostRecords)
		.where(and(eq(auditCostRecords.auditId, auditId), eq(auditCostRecords.provider, provider)));
}

async function resultsFor(auditId: string, platformId = TARGET_PLATFORM) {
	return db
		.select()
		.from(auditProviderResults)
		.where(and(eq(auditProviderResults.auditId, auditId), eq(auditProviderResults.platformId, platformId)));
}

async function checkpointState(auditId: string): Promise<Record<string, unknown> | null> {
	const [checkpoint] = await db
		.select()
		.from(auditExecutionCheckpoints)
		.where(
			and(eq(auditExecutionCheckpoints.auditId, auditId), eq(auditExecutionCheckpoints.checkpointKey, checkpointKey)),
		)
		.limit(1);
	return isRecord(checkpoint?.payloadJson) ? checkpoint.payloadJson : null;
}

async function eventsFor(auditId: string, eventType: string) {
	return db
		.select()
		.from(auditEvents)
		.where(and(eq(auditEvents.auditId, auditId), eq(auditEvents.eventType, eventType)));
}

describe("paid Bright Data safety paths", () => {
	it("marks an ambiguous trigger unresolved and never retries it automatically", async () => {
		const { auditId, claim } = await createFixture();
		const { adapter, calls } = stagedAdapter({
			start: async () => {
				throw new ProviderTriggerAmbiguousError(new ProviderRequestError("network", "The request timed out.", true));
			},
		});

		await expect(executeAuditJob(db, claim, dependenciesFor(adapter))).rejects.toBeInstanceOf(
			TriggerReconciliationRequiredError,
		);

		expect(calls.start).toBe(1);
		expect(await checkpointState(auditId)).toMatchObject({ state: "trigger_unknown" });
		expect((await reservationsFor(auditId)).map((row) => row.status)).toEqual(["reserved"]);
		expect(await usageFor(auditId)).toHaveLength(0);
	});

	it("does not retrigger when a trigger intent was persisted before the request", async () => {
		const { auditId, configId, claim } = await createFixture();
		const reservation = await reservePendingOperation(auditId, configId, claim.job.id);
		await saveCheckpoint(db, {
			auditId,
			configId,
			jobId: claim.job.id,
			checkpointKey,
			stage: "answers",
			status: "skipped",
			attemptCount: 1,
			payloadJson: {
				platformId: TARGET_PLATFORM,
				httpAttemptNumber: 1,
				state: "trigger_intent",
				reservationId: reservation.id,
				triggerIndex: 101,
				costMicrocentsPerRecord: POLICY.costMicrocentsPerRecord,
				maxRecordsPerOperation: POLICY.maxRecordsPerOperation,
			},
		});
		const { adapter, calls } = stagedAdapter();

		await expect(executeAuditJob(db, claim, dependenciesFor(adapter))).rejects.toBeInstanceOf(
			TriggerReconciliationRequiredError,
		);

		expect(calls.start).toBe(0);
		expect((await reservationsFor(auditId))[0]?.status).toBe("reserved");
	});

	it("resumes the persisted snapshot without issuing a second trigger", async () => {
		const { auditId, configId, claim } = await createFixture();
		const reservation = await reservePendingOperation(auditId, configId, claim.job.id);
		await saveSnapshotCheckpoint(auditId, configId, claim.job.id, reservation.id);
		const { adapter, calls } = stagedAdapter({
			collect: async (input) => successOutcome(input, 2),
		});

		const result = await executeAuditJob(db, claim, dependenciesFor(adapter));

		expect(result.coverage).toBe("complete");
		expect(calls).toEqual({ start: 0, collect: 1, cancel: 0 });
		expect((await reservationsFor(auditId))[0]?.status).toBe("consumed");
		expect(await usageFor(auditId)).toHaveLength(1);
		expect(await costsFor(auditId)).toHaveLength(1);
	});

	it("fails closed when a paid reservation was consumed without a complete settlement", async () => {
		const { auditId, configId, claim } = await createFixture();
		const reservation = await reservePendingOperation(auditId, configId, claim.job.id);
		await db
			.update(auditBudgetReservations)
			.set({ status: "consumed", resolvedAt: new Date() })
			.where(eq(auditBudgetReservations.id, reservation.id));
		await saveSnapshotCheckpoint(auditId, configId, claim.job.id, reservation.id);
		const { adapter } = stagedAdapter({ collect: async (input) => successOutcome(input, 1) });

		await expect(executeAuditJob(db, claim, dependenciesFor(adapter))).rejects.toBeInstanceOf(SettlementError);
		expect((await resultsFor(auditId)).some((row) => row.status === "succeeded")).toBe(false);
		expect(await usageFor(auditId)).toHaveLength(0);
	});

	it("keeps an unresolved snapshot reservation reserved during recovery", async () => {
		const { auditId, configId, claim } = await createFixture();
		const reservation = await reservePendingOperation(auditId, configId, claim.job.id);
		await saveSnapshotCheckpoint(auditId, configId, claim.job.id, reservation.id);
		await db
			.update(auditBudgetReservations)
			.set({ expiresAt: new Date("2026-01-01T00:00:00.000Z") })
			.where(eq(auditBudgetReservations.id, reservation.id));

		const recovered = await recoverExpiredReservations(db, new Date("2026-01-02T00:00:00.000Z"));

		expect(recovered.retained).toBeGreaterThanOrEqual(1);
		expect((await reservationsFor(auditId))[0]?.status).toBe("reserved");
		const events = await db
			.select()
			.from(auditReservationRecoveryEvents)
			.where(eq(auditReservationRecoveryEvents.reservationId, reservation.id));
		expect(events[0]).toMatchObject({ action: "retained", reason: "unresolved_snapshot" });
	});

	it("charges delivered records at the approved rate and leaves unpriced adapters at null cost", async () => {
		const { auditId, claim } = await createFixture();
		const { adapter } = stagedAdapter({ collect: async (input) => successOutcome(input, 3) });

		await executeAuditJob(db, claim, dependenciesFor(adapter));

		const brightDataCost = (await costsFor(auditId))[0];
		expect(brightDataCost).toMatchObject({
			actualCostCents: 1,
			estimatedCostCents: 2,
			currency: "USD",
		});
		const units = brightDataCost?.unitsJson;
		expect(isRecord(units)).toBe(true);
		expect(isRecord(units) ? units.deliveredRecords : null).toBe(3);
		const otherCosts = await costsFor(auditId, OTHER_PLATFORMS[0] as string);
		expect(otherCosts.every((row) => row.actualCostCents === null)).toBe(true);
	});

	it("settles an over-cap delivery but refuses to record it as a successful answer", async () => {
		const { auditId, claim } = await createFixture();
		const { adapter } = stagedAdapter({ collect: async (input) => successOutcome(input, 6) });

		const result = await executeAuditJob(db, claim, dependenciesFor(adapter));

		expect(result.coverage).toBe("partial");
		expect((await resultsFor(auditId))[0]?.status).toBe("failed");
		expect((await reservationsFor(auditId))[0]?.status).toBe("consumed");
		const cost = (await costsFor(auditId))[0];
		const overCapUnits = cost?.unitsJson;
		expect(cost?.actualCostCents).toBe(2);
		expect(isRecord(overCapUnits) ? overCapUnits.deliveredRecords : null).toBe(6);
	});

	it("settles a mismatched record without attributing it to the requested prompt", async () => {
		const { auditId, claim } = await createFixture();
		const { adapter } = stagedAdapter({
			collect: async () => {
				const now = new Date();
				return {
					status: "failed",
					executionSource: "test:chatgpt",
					responseText: null,
					citationUrls: [],
					usage: { deliveredRecords: 1 },
					model: "test-model",
					errorCode: "data_validation",
					retryable: false,
					providerMetadata: {},
					startedAt: now,
					finishedAt: now,
				};
			},
		});

		const result = await executeAuditJob(db, claim, dependenciesFor(adapter));

		expect(result.coverage).toBe("partial");
		expect((await resultsFor(auditId))[0]).toMatchObject({ status: "failed", responseTextRaw: null });
		expect((await reservationsFor(auditId))[0]?.status).toBe("consumed");
		expect((await costsFor(auditId))[0]?.actualCostCents).toBe(1);
	});

	it("requeues a still-running snapshot on the same snapshot id without retriggering", async () => {
		const { auditId, configId, claim } = await createFixture();
		const reservation = await reservePendingOperation(auditId, configId, claim.job.id);
		await saveSnapshotCheckpoint(auditId, configId, claim.job.id, reservation.id);
		const { adapter, calls } = stagedAdapter({
			collect: async () => {
				throw new ProviderSnapshotPendingError();
			},
		});

		const result = await executeAuditJob(db, claim, dependenciesFor(adapter));

		expect(result.coverage).toBe("incomplete");
		expect(calls).toEqual({ start: 0, collect: 1, cancel: 0 });
		expect(await checkpointState(auditId)).toMatchObject({ state: "snapshot_pending" });
		expect((await reservationsFor(auditId))[0]?.status).toBe("reserved");
		expect(await usageFor(auditId)).toHaveLength(0);
		const [job] = await db.select().from(auditExecutionJobs).where(eq(auditExecutionJobs.id, claim.job.id)).limit(1);
		expect(job?.status).toBe("queued");
		expect(await eventsFor(auditId, "execution.snapshot_pending")).toHaveLength(1);
	});

	it("cancels a vendor snapshot, settles it, and records the cancellation", async () => {
		const { auditId, claim } = await createFixture();
		const { adapter, calls } = stagedAdapter({
			collect: async () => {
				throw new ProviderRequestError("cancellation", "The Bright Data request was cancelled.", false);
			},
		});

		const result = await executeAuditJob(db, claim, dependenciesFor(adapter));

		expect(result.coverage).toBe("partial");
		expect(calls.cancel).toBe(1);
		expect(await eventsFor(auditId, "execution.snapshot_cancelled")).toHaveLength(1);
		expect((await reservationsFor(auditId))[0]?.status).toBe("consumed");
		expect(await usageFor(auditId)).toHaveLength(1);
	});

	it("retains the reservation and records a failed vendor cancellation", async () => {
		const { auditId, claim } = await createFixture();
		const { adapter, calls } = stagedAdapter({
			collect: async () => {
				throw new ProviderRequestError("cancellation", "The Bright Data request was cancelled.", false);
			},
			cancel: async () => {
				throw new ProviderRequestError("provider_outage", "Cancel endpoint failed.", false, 500);
			},
		});

		const result = await executeAuditJob(db, claim, dependenciesFor(adapter));

		expect(result.coverage).toBe("incomplete");
		expect(calls.cancel).toBe(1);
		expect(await eventsFor(auditId, "execution.snapshot_cancel_failed")).toHaveLength(1);
		expect((await reservationsFor(auditId))[0]?.status).toBe("reserved");
		expect(await checkpointState(auditId)).toMatchObject({ state: "snapshot_pending" });
		expect(await usageFor(auditId)).toHaveLength(0);
	});

	it("does not duplicate settlement when a resumed snapshot was already settled", async () => {
		const { auditId, configId, claim } = await createFixture();
		const reservation = await reservePendingOperation(auditId, configId, claim.job.id, "consumed");
		await saveSnapshotCheckpoint(auditId, configId, claim.job.id, reservation.id);
		const { adapter, calls } = stagedAdapter({
			collect: async (input) => successOutcome(input, 2),
		});

		const result = await executeAuditJob(db, claim, dependenciesFor(adapter));

		expect(result.coverage).toBe("complete");
		expect(calls).toEqual({ start: 0, collect: 1, cancel: 0 });
		expect((await reservationsFor(auditId))[0]?.status).toBe("consumed");
		expect(await usageFor(auditId)).toHaveLength(1);
		expect(await costsFor(auditId)).toHaveLength(1);
	});
});
