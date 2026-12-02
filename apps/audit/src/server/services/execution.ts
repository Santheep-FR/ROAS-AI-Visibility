import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { AuditConfigError } from "../config/env";
import { AUDIT_LIMITS } from "../config/limits";
import { assertBrightDataExecutionAllowed, assertBrightDataPreflight, type ProductBProcess } from "../config/preflight";
import {
	type BrightDataSpendPolicy,
	centsForBrightDataRecords,
	requireBrightDataSpendPolicy,
} from "../config/providers";
import type { AuditDb } from "../db/client";
import {
	auditEvents,
	auditExecutionJobs,
	auditExecutionPlanReservations,
	auditProviderCitations,
	auditProviderResults,
	audits,
} from "../db/schema";
import { queueReportEmail } from "../email/email-delivery";
import { isRecord } from "../providers/json";
import { getProviderAdapter } from "../providers/registry";
import {
	isStagedProviderAdapter,
	type ProviderAdapter,
	type ProviderInput,
	type ProviderOutcome,
	ProviderRequestError,
	ProviderSnapshotCanceledError,
	ProviderSnapshotFailedError,
	ProviderSnapshotPendingError,
	type ProviderSnapshotState,
	type StagedProviderAdapter,
} from "../providers/types";
import { persistAnalysis } from "./analysis-persistence";
import { assertExecutionAuthorized } from "./authorization";
import { getBudgetSummary, releaseReservation } from "./budget";
import {
	reserveForAttempt,
	runBudgetedProviderAttempt,
	settleBudgetedProviderTrigger,
	usageFromError,
	usageFromOutcome,
} from "./budgeted-execution";
import { getCheckpoint, hasSuccessfulCheckpoint, saveCheckpoint } from "./checkpoints";
import type { FetchPage } from "./crawler";
import { SettlementError, SnapshotPendingError, TriggerReconciliationRequiredError } from "./errors";
import {
	assertBudgetCanCover,
	estimateExecution,
	type FrozenExecutionConfig,
	loadExecutionConfig,
} from "./execution-config";
import { type ClaimedJob, finishJob, isCancellationRequested, requeueJob, workerActorId } from "./execution-jobs";
import { transitionAudit } from "./lifecycle";
import { updateProgress } from "./progress";
import { runResearch } from "./research";
import { computeBackoffMs, DEFAULT_RETRY_POLICY, sleep } from "./retry";

export type ExecutionDependencies = {
	getAdapter?: (platformId: string) => ProviderAdapter | null;
	fetchPage?: FetchPage;
	sleep?: (ms: number) => Promise<void>;
	signal?: AbortSignal;
	generateIndex?: () => number;
	assertPreflight?: (process: ProductBProcess) => void;
	getSpendPolicy?: () => BrightDataSpendPolicy | null;
};

export type ExecutionResult = {
	coverage: "complete" | "partial" | "incomplete";
	succeeded: number;
	failed: number;
};

type OperationKey = {
	platformId: string;
	model: string;
	promptPosition: number;
	promptText: string;
	runNumber: number;
	triggerIndex: number;
};

function checkpointKey(operation: OperationKey): string {
	return `answer:${operation.platformId}:${operation.promptPosition}:${operation.runNumber}`;
}

type PendingSnapshot = {
	attempt: number;
	reservationId: string;
	triggerIndex: number | null;
	policy: BrightDataSpendPolicy | null;
	state: ProviderSnapshotState;
};

type TriggerIntent = {
	attempt: number;
	reservationId: string;
	triggerIndex: number | null;
	state: "trigger_intent" | "trigger_unknown";
};

function readPositiveInteger(value: unknown): number | null {
	return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function readPolicy(checkpoint: Record<string, unknown>): BrightDataSpendPolicy | null {
	const costMicrocentsPerRecord = readPositiveInteger(checkpoint.costMicrocentsPerRecord);
	const maxRecordsPerOperation = readPositiveInteger(checkpoint.maxRecordsPerOperation);
	if (!costMicrocentsPerRecord || !maxRecordsPerOperation) return null;
	return { costMicrocentsPerRecord, maxRecordsPerOperation };
}

function triggerIntentFrom(checkpoint: Awaited<ReturnType<typeof getCheckpoint>>): TriggerIntent | null {
	if (checkpoint?.status !== "skipped" || !isRecord(checkpoint.payloadJson)) return null;
	const state = checkpoint.payloadJson.state;
	if (state !== "trigger_intent" && state !== "trigger_unknown") return null;
	const reservationId = checkpoint.payloadJson.reservationId;
	if (typeof reservationId !== "string" || !reservationId) return null;
	const attempt = readPositiveInteger(checkpoint.payloadJson.httpAttemptNumber);
	if (!attempt) return null;
	const triggerIndex = readPositiveInteger(checkpoint.payloadJson.triggerIndex);
	return { attempt, reservationId, triggerIndex, state };
}

function pendingSnapshotFrom(checkpoint: Awaited<ReturnType<typeof getCheckpoint>>): PendingSnapshot | null {
	if (checkpoint?.status !== "skipped" || !isRecord(checkpoint.payloadJson)) return null;
	if (checkpoint.payloadJson.state !== "snapshot_pending") return null;

	const snapshotId = checkpoint.payloadJson.snapshotId;
	const reservationId = checkpoint.payloadJson.reservationId;
	const startedAtValue = checkpoint.payloadJson.snapshotStartedAt;
	if (typeof snapshotId !== "string" || !snapshotId) return null;
	if (typeof reservationId !== "string" || !reservationId) return null;
	if (typeof startedAtValue !== "string") return null;

	const startedAt = new Date(startedAtValue);
	if (Number.isNaN(startedAt.getTime())) return null;
	const attempt = readPositiveInteger(checkpoint.payloadJson.httpAttemptNumber);
	if (!attempt) return null;

	return {
		attempt,
		reservationId,
		triggerIndex: readPositiveInteger(checkpoint.payloadJson.triggerIndex),
		policy: readPolicy(checkpoint.payloadJson),
		state: {
			snapshotId,
			startedAt,
			...(typeof checkpoint.payloadJson.datasetId === "string" ? { datasetId: checkpoint.payloadJson.datasetId } : {}),
			...(typeof checkpoint.payloadJson.httpStatus === "number"
				? { httpStatus: checkpoint.payloadJson.httpStatus }
				: {}),
		},
	};
}

function snapshotPayload(
	state: ProviderSnapshotState,
	reservationId: string,
	extra: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		...extra,
		reservationId,
		snapshotId: state.snapshotId,
		snapshotStartedAt: state.startedAt.toISOString(),
		...(state.datasetId ? { datasetId: state.datasetId } : {}),
		...(state.httpStatus ? { httpStatus: state.httpStatus } : {}),
	};
}

function providerInputFor(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	dependencies: ExecutionDependencies,
): ProviderInput {
	return {
		platformId: operation.platformId,
		model: operation.model,
		prompt: operation.promptText,
		brandName: config.brand.name,
		websiteUrl: config.brand.websiteUrl,
		countryCode: config.brand.countryCode,
		timeoutMs: config.limits.executionTimeoutMs,
		triggerIndex: operation.triggerIndex,
		signal: dependencies.signal,
		sleep: dependencies.sleep,
		isCancelled: () => isCancellationRequested(db, jobId),
	};
}

function failureOutcome(error: unknown, fallbackSource: string, startedAt?: Date): ProviderOutcome {
	const started = startedAt ?? new Date();
	if (error instanceof ProviderRequestError) {
		return {
			status: "failed",
			executionSource: fallbackSource,
			responseText: null,
			citationUrls: [],
			usage: {},
			model: "",
			errorCode: error.code,
			errorMessage: error.message,
			retryable: error.retryable,
			providerMetadata: {},
			startedAt: started,
			finishedAt: new Date(),
		};
	}
	return {
		status: "failed",
		executionSource: fallbackSource,
		responseText: null,
		citationUrls: [],
		usage: {},
		model: "",
		errorCode: "data_validation",
		errorMessage: "The provider operation could not be completed.",
		retryable: false,
		providerMetadata: {},
		startedAt: started,
		finishedAt: new Date(),
	};
}

function domainFromUrl(value: string): string {
	try {
		return new URL(value).hostname.toLowerCase().replace(/^www\./u, "");
	} catch {
		return "";
	}
}

async function throwIfCancelled(db: AuditDb, jobId: string, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted || (await isCancellationRequested(db, jobId))) {
		throw new Error("execution_cancelled");
	}
}

async function mapWithConcurrency<T, R>(
	items: readonly T[],
	limit: number,
	worker: (item: T) => Promise<R>,
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let nextIndex = 0;
	let failed = false;
	let firstError: unknown;
	const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
		while (!failed) {
			const index = nextIndex;
			nextIndex += 1;
			if (index >= items.length) return;
			try {
				results[index] = await worker(items[index] as T);
			} catch (error) {
				if (!failed) {
					firstError = error;
					failed = true;
				}
			}
		}
	});
	await Promise.all(workers);
	if (failed) throw firstError;
	return results;
}

async function persistProviderResult(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	outcome: ProviderOutcome,
	checkpointId: string,
): Promise<void> {
	const [result] = await db
		.insert(auditProviderResults)
		.values({
			auditId: config.auditId,
			configId: config.configId,
			jobId,
			checkpointId,
			platformId: operation.platformId,
			promptPosition: operation.promptPosition,
			promptText: operation.promptText,
			runNumber: operation.runNumber,
			logicalOperationKey: checkpointKey(operation),
			executionSource: outcome.executionSource,
			model: outcome.model || operation.model,
			engine: null,
			responseTextRaw: outcome.responseText,
			citationUrls: outcome.citationUrls,
			mentionedBrands: [],
			providerMetadataJson: outcome.providerMetadata,
			status: outcome.status,
			retryCount: 0,
			vendorRequestId: outcome.vendorRequestId ?? null,
			targetCountryCode: config.brand.countryCode,
			errorCode: outcome.errorCode ?? null,
			startedAt: outcome.startedAt,
			completedAt: outcome.finishedAt,
		})
		.onConflictDoUpdate({
			target: [
				auditProviderResults.auditId,
				auditProviderResults.platformId,
				auditProviderResults.promptPosition,
				auditProviderResults.runNumber,
			],
			set: {
				executionSource: outcome.executionSource,
				model: outcome.model || operation.model,
				responseTextRaw: outcome.responseText,
				citationUrls: outcome.citationUrls,
				providerMetadataJson: outcome.providerMetadata,
				status: outcome.status,
				vendorRequestId: outcome.vendorRequestId ?? null,
				errorCode: outcome.errorCode ?? null,
				startedAt: outcome.startedAt,
				completedAt: outcome.finishedAt,
			},
		})
		.returning();

	await db.delete(auditProviderCitations).where(eq(auditProviderCitations.resultId, result.id));

	for (const [index, url] of outcome.citationUrls.entries()) {
		await db
			.insert(auditProviderCitations)
			.values({
				resultId: result.id,
				auditId: config.auditId,
				url,
				domain: domainFromUrl(url),
				position: index + 1,
				sourceType: "provider_reported",
			})
			.onConflictDoNothing();
	}
}

type PlatformProgressEntry = { total: number; succeeded: number; failed: number };
type PlatformProgress = Record<string, PlatformProgressEntry>;
type AnswerTally = { succeeded: number; failed: number; unresolved: number };
type AnswerAttemptResult = { succeeded: true } | { succeeded: false; errorCode?: string; unresolved?: boolean };

async function recordUnavailableAdapter(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	key: string,
	adapter: ProviderAdapter | null,
): Promise<AnswerAttemptResult> {
	const outcome = failureOutcome(
		new ProviderRequestError(
			"not_operational",
			adapter ? "The provider is not operational." : "No adapter is configured for this platform.",
			false,
		),
		`platform:${operation.platformId}`,
	);
	const checkpoint = await saveCheckpoint(db, {
		auditId: config.auditId,
		configId: config.configId,
		jobId,
		checkpointKey: key,
		stage: "answers",
		status: "failure",
		attemptCount: 1,
		payloadJson: { platformId: operation.platformId, errorCode: "not_operational" },
	});
	await persistProviderResult(db, config, jobId, operation, outcome, checkpoint.id);
	return { succeeded: false, errorCode: "not_operational" };
}

async function invokeAnswerAttempt(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	adapter: ProviderAdapter,
	attempt: number,
	dependencies: ExecutionDependencies,
	key: string,
): Promise<{ outcome: ProviderOutcome; thrown: unknown }> {
	try {
		const outcome = await runBudgetedProviderAttempt(
			db,
			{
				auditId: config.auditId,
				configId: config.configId,
				jobId,
				logicalOperationKey: key,
				operationType: "answer",
				provider: adapter.platformId,
				httpAttemptNumber: attempt,
				signal: dependencies.signal,
				isCancelled: () => isCancellationRequested(db, jobId),
			},
			() => adapter.execute(providerInputFor(db, config, jobId, operation, dependencies)),
		);
		return { outcome, thrown: undefined };
	} catch (error) {
		return { outcome: failureOutcome(error, `platform:${operation.platformId}`), thrown: error };
	}
}

async function recordAnswerAttempt(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	outcome: ProviderOutcome,
	attempt: number,
	key: string,
	extraPayload: Record<string, unknown> = {},
): Promise<void> {
	const checkpoint = await saveCheckpoint(db, {
		auditId: config.auditId,
		configId: config.configId,
		jobId,
		checkpointKey: key,
		stage: "answers",
		status: outcome.status === "succeeded" ? "success" : "failure",
		attemptCount: attempt,
		payloadJson: {
			platformId: operation.platformId,
			executionSource: outcome.executionSource,
			errorCode: outcome.errorCode ?? null,
			...extraPayload,
		},
	});
	await persistProviderResult(db, config, jobId, operation, outcome, checkpoint.id);
}

type CancelResult = { cancelled: boolean; errorCode?: string };

function resolveSpendPolicy(dependencies: ExecutionDependencies): BrightDataSpendPolicy {
	const policy = dependencies.getSpendPolicy ? dependencies.getSpendPolicy() : requireBrightDataSpendPolicy();
	if (!policy) {
		throw new AuditConfigError(
			"AUDIT_BRIGHTDATA_COST_MICROCENTS_PER_RECORD and AUDIT_BRIGHTDATA_MAX_RECORDS_PER_OPERATION must be positive integers before paid Bright Data execution.",
			"AUDIT_BRIGHTDATA_COST_MICROCENTS_PER_RECORD",
		);
	}
	return policy;
}

function policyPayload(policy: BrightDataSpendPolicy): Record<string, unknown> {
	return {
		costMicrocentsPerRecord: policy.costMicrocentsPerRecord,
		maxRecordsPerOperation: policy.maxRecordsPerOperation,
	};
}

function isConfirmedSafeTriggerFailure(error: unknown): boolean {
	if (!(error instanceof ProviderRequestError)) return false;
	return ["authentication", "invalid_request", "rate_limit", "cancellation", "not_operational"].includes(error.code);
}

async function recordSnapshotCancel(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	key: string,
	state: ProviderSnapshotState,
	reservationId: string,
	result: CancelResult,
	reason: string,
): Promise<void> {
	await db.insert(auditEvents).values({
		auditId: config.auditId,
		eventType: result.cancelled ? "execution.snapshot_cancelled" : "execution.snapshot_cancel_failed",
		actorType: "worker",
		actorId: workerActorId(jobId),
		payloadJson: {
			checkpointKey: key,
			logicalOperationKey: key,
			platformId: operation.platformId,
			reservationId,
			snapshotId: state.snapshotId,
			reason,
			...(result.errorCode ? { errorCode: result.errorCode } : {}),
		},
	});
}

async function cancelStagedSnapshot(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	key: string,
	adapter: StagedProviderAdapter,
	input: ProviderInput,
	state: ProviderSnapshotState,
	reservationId: string,
	reason: string,
): Promise<CancelResult> {
	if (!adapter.cancel) {
		const result: CancelResult = { cancelled: false, errorCode: "cancellation_unsupported" };
		await recordSnapshotCancel(db, config, jobId, operation, key, state, reservationId, result, reason);
		return result;
	}

	let result: CancelResult;
	try {
		await adapter.cancel(input, state);
		result = { cancelled: true };
	} catch (error) {
		result = {
			cancelled: false,
			errorCode: error instanceof ProviderRequestError ? error.code : "unknown",
		};
	}
	await recordSnapshotCancel(db, config, jobId, operation, key, state, reservationId, result, reason);
	return result;
}

type StagedAttempt = {
	reservationId: string;
	state: ProviderSnapshotState;
	policy: BrightDataSpendPolicy | null;
};

function isRetryableAttempt(thrown: unknown, outcome: ProviderOutcome): boolean {
	return thrown instanceof ProviderRequestError ? thrown.retryable : outcome.retryable;
}

async function stagedAttemptFor(
	db: AuditDb,
	config: FrozenExecutionConfig,
	key: string,
	attempt: number,
	initialPending: PendingSnapshot | null,
): Promise<PendingSnapshot | null> {
	const pending =
		initialPending?.attempt === attempt
			? initialPending
			: pendingSnapshotFrom(await getCheckpoint(db, config.auditId, key));
	if (!pending || pending.attempt !== attempt) return null;
	return pending;
}

async function triggerStagedSnapshot(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	adapter: StagedProviderAdapter,
	input: ProviderInput,
	dependencies: ExecutionDependencies,
	attempt: number,
	key: string,
): Promise<StagedAttempt> {
	(dependencies.assertPreflight ?? assertBrightDataPreflight)("worker");
	const policy = resolveSpendPolicy(dependencies);
	const estimatedCostCents = centsForBrightDataRecords(policy.maxRecordsPerOperation, policy.costMicrocentsPerRecord);
	const reservation = await reserveForAttempt(db, {
		auditId: config.auditId,
		configId: config.configId,
		jobId,
		logicalOperationKey: key,
		operationType: "answer",
		provider: adapter.platformId,
		requests: 1,
		estimatedCostCents,
		httpAttemptNumber: attempt,
		signal: dependencies.signal,
		isCancelled: input.isCancelled,
	});

	const intentPayload = {
		platformId: operation.platformId,
		httpAttemptNumber: attempt,
		reservationId: reservation.id,
		triggerIndex: operation.triggerIndex,
		...policyPayload(policy),
	};
	try {
		await saveCheckpoint(db, {
			auditId: config.auditId,
			configId: config.configId,
			jobId,
			checkpointKey: key,
			stage: "answers",
			status: "skipped",
			attemptCount: attempt,
			payloadJson: { ...intentPayload, state: "trigger_intent" },
		});
	} catch (error) {
		await releaseReservation(db, reservation.id);
		throw error;
	}

	let trigger: Awaited<ReturnType<StagedProviderAdapter["start"]>>;
	try {
		trigger = await adapter.start(input);
	} catch (error) {
		if (isConfirmedSafeTriggerFailure(error)) {
			await settleBudgetedProviderTrigger(db, reservation.id, usageFromError(error));
			const outcome = failureOutcome(error, `platform:${operation.platformId}`);
			await recordAnswerAttempt(db, config, jobId, operation, outcome, attempt, key, {
				...intentPayload,
				state: "trigger_failed",
			});
			throw error;
		}

		await saveCheckpoint(db, {
			auditId: config.auditId,
			configId: config.configId,
			jobId,
			checkpointKey: key,
			stage: "answers",
			status: "skipped",
			attemptCount: attempt,
			payloadJson: {
				...intentPayload,
				state: "trigger_unknown",
				errorCode: error instanceof ProviderRequestError ? error.code : "unknown",
			},
		});
		throw new TriggerReconciliationRequiredError();
	}

	const state: ProviderSnapshotState = {
		snapshotId: trigger.snapshotId,
		startedAt: trigger.startedAt,
		...(trigger.httpStatus ? { httpStatus: trigger.httpStatus } : {}),
	};
	try {
		await saveCheckpoint(db, {
			auditId: config.auditId,
			configId: config.configId,
			jobId,
			checkpointKey: key,
			stage: "answers",
			status: "skipped",
			attemptCount: attempt,
			payloadJson: snapshotPayload(state, reservation.id, {
				...intentPayload,
				state: "snapshot_pending",
			}),
		});
	} catch (error) {
		const cancel = await cancelStagedSnapshot(
			db,
			config,
			jobId,
			operation,
			key,
			adapter,
			input,
			state,
			reservation.id,
			"checkpoint_write_failed",
		);
		if (cancel.cancelled) {
			await settleBudgetedProviderTrigger(db, reservation.id, usageFromError(error));
			throw error;
		}
		throw new SnapshotPendingError();
	}

	return { reservationId: reservation.id, state, policy };
}

async function collectStagedSnapshot(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	adapter: StagedProviderAdapter,
	input: ProviderInput,
	staged: StagedAttempt,
	attempt: number,
	key: string,
): Promise<{ outcome: ProviderOutcome; thrown: unknown }> {
	const policy = staged.policy;
	if (!policy) throw new TriggerReconciliationRequiredError();

	let outcome: ProviderOutcome;
	let thrown: unknown;
	try {
		outcome = await adapter.collect(input, staged.state);
	} catch (error) {
		outcome = failureOutcome(error, `platform:${operation.platformId}`, staged.state.startedAt);
		thrown = error;
	}

	const deliveredRecords = outcome.usage.deliveredRecords ?? 0;
	if (!Number.isInteger(deliveredRecords) || deliveredRecords < 0) {
		throw new SettlementError("Bright Data reported an invalid delivered-record count.");
	}
	const actualCostCents = centsForBrightDataRecords(deliveredRecords, policy.costMicrocentsPerRecord);
	const usage = { ...usageFromOutcome(outcome), actualCostCents };

	const settleAndRecord = async (): Promise<void> => {
		const settlement = await settleBudgetedProviderTrigger(db, staged.reservationId, usage);
		if (!settlement.applied && !settlement.alreadySettled) throw new SettlementError();
		await recordAnswerAttempt(
			db,
			config,
			jobId,
			operation,
			outcome,
			attempt,
			key,
			snapshotPayload(staged.state, staged.reservationId, {
				httpAttemptNumber: attempt,
				state: "settled",
				deliveredRecords,
				actualCostCents,
				...policyPayload(policy),
			}),
		);
	};

	if (thrown instanceof ProviderSnapshotPendingError) throw new SnapshotPendingError();

	if (thrown instanceof ProviderSnapshotFailedError || thrown instanceof ProviderSnapshotCanceledError) {
		await settleAndRecord();
		return { outcome, thrown };
	}

	if (deliveredRecords > policy.maxRecordsPerOperation) {
		outcome = {
			...outcome,
			status: "failed",
			errorCode: "data_validation",
			errorMessage: "Bright Data delivered more records than the approved operation cap.",
			retryable: false,
		};
		await settleAndRecord();
		return { outcome, thrown };
	}

	if (outcome.status === "succeeded" && !thrown) {
		await settleAndRecord();
		return { outcome, thrown };
	}

	if (thrown instanceof ProviderRequestError && thrown.retryable) {
		throw new SnapshotPendingError();
	}

	const cancel = await cancelStagedSnapshot(
		db,
		config,
		jobId,
		operation,
		key,
		adapter,
		input,
		staged.state,
		staged.reservationId,
		"collection_failed",
	);
	if (!cancel.cancelled) throw new SnapshotPendingError();

	await settleAndRecord();
	return { outcome, thrown };
}

async function executeStagedAnswerOperation(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	adapter: StagedProviderAdapter,
	dependencies: ExecutionDependencies,
): Promise<AnswerAttemptResult> {
	const key = checkpointKey(operation);
	const initialCheckpoint = await getCheckpoint(db, config.auditId, key);
	if (initialCheckpoint?.status === "success") return { succeeded: true };
	if (triggerIntentFrom(initialCheckpoint)) throw new TriggerReconciliationRequiredError();

	const maxAttempts = Math.min(config.limits.maxExecutionAttempts, AUDIT_LIMITS.maxExecutionAttempts);
	const initialPending = pendingSnapshotFrom(initialCheckpoint);
	let nextAttempt = initialPending?.attempt ?? 1;

	while (nextAttempt <= maxAttempts) {
		await throwIfCancelled(db, jobId, dependencies.signal);
		const attempt = nextAttempt;
		nextAttempt += 1;
		const input = providerInputFor(db, config, jobId, operation, dependencies);
		const pending = await stagedAttemptFor(db, config, key, attempt, initialPending);
		if (pending?.triggerIndex) input.triggerIndex = pending.triggerIndex;
		const staged =
			pending ??
			(await triggerStagedSnapshot(db, config, jobId, operation, adapter, input, dependencies, attempt, key));
		const { outcome, thrown } = await collectStagedSnapshot(
			db,
			config,
			jobId,
			operation,
			adapter,
			input,
			staged,
			attempt,
			key,
		);

		if (outcome.status === "succeeded") return { succeeded: true };
		if (thrown instanceof ProviderRequestError && thrown.retryable && !isConfirmedSafeTriggerFailure(thrown)) {
			throw new SnapshotPendingError();
		}
		if (!isRetryableAttempt(thrown, outcome)) return { succeeded: false, errorCode: outcome.errorCode };
		await (dependencies.sleep ?? sleep)(computeBackoffMs(attempt, DEFAULT_RETRY_POLICY));
	}

	return { succeeded: false, errorCode: "max_attempts_exceeded" };
}

async function executeSingleShotAnswerOperation(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	adapter: ProviderAdapter,
	dependencies: ExecutionDependencies,
	key: string,
): Promise<AnswerAttemptResult> {
	const maxAttempts = Math.min(config.limits.maxExecutionAttempts, AUDIT_LIMITS.maxExecutionAttempts);
	for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
		await throwIfCancelled(db, jobId, dependencies.signal);

		if (attempt === 1 && (await hasSuccessfulCheckpoint(db, config.auditId, key))) {
			return { succeeded: true };
		}

		const { outcome, thrown } = await invokeAnswerAttempt(
			db,
			config,
			jobId,
			operation,
			adapter,
			attempt,
			dependencies,
			key,
		);
		await recordAnswerAttempt(db, config, jobId, operation, outcome, attempt, key);
		if (outcome.status === "succeeded") return { succeeded: true };

		if (!isRetryableAttempt(thrown, outcome) || attempt >= maxAttempts) {
			return { succeeded: false, errorCode: outcome.errorCode };
		}
		await (dependencies.sleep ?? sleep)(computeBackoffMs(attempt, DEFAULT_RETRY_POLICY));
	}

	return { succeeded: false, errorCode: "max_attempts_exceeded" };
}

async function executeAnswerOperation(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	operation: OperationKey,
	dependencies: ExecutionDependencies,
): Promise<AnswerAttemptResult> {
	assertBrightDataExecutionAllowed();
	const key = checkpointKey(operation);
	const adapter = (dependencies.getAdapter ?? getProviderAdapter)(operation.platformId);
	if (!adapter || !adapter.isOperational()) {
		return recordUnavailableAdapter(db, config, jobId, operation, key, adapter);
	}
	if (isStagedProviderAdapter(adapter)) {
		return executeStagedAnswerOperation(db, config, jobId, operation, adapter, dependencies);
	}
	return executeSingleShotAnswerOperation(db, config, jobId, operation, adapter, dependencies, key);
}

function buildOperations(config: FrozenExecutionConfig, dependencies: ExecutionDependencies): OperationKey[] {
	const generateIndex = dependencies.generateIndex ?? (() => randomInt(1, 1_000_000_000));
	const operations: OperationKey[] = [];
	for (const platform of config.platforms) {
		for (const prompt of config.prompts) {
			for (let run = 1; run <= config.limits.runsPerPrompt; run += 1) {
				const triggerIndex = generateIndex();
				if (!readPositiveInteger(triggerIndex)) {
					throw new AuditConfigError("A trigger index must be a positive integer.", "AUDIT_BRIGHTDATA_INDEX");
				}
				operations.push({
					platformId: platform.id,
					model: platform.model,
					promptPosition: prompt.position,
					promptText: prompt.text,
					runNumber: run,
					triggerIndex,
				});
			}
		}
	}
	return operations;
}

function coverageFor(succeeded: number, failed: number, total: number): "complete" | "partial" | "incomplete" {
	if (failed === 0 && succeeded === total) return "complete";
	if (AUDIT_LIMITS.completionPolicy === "allow_partial" && succeeded > 0) return "partial";
	return "incomplete";
}

function buildPlatformProgress(operations: readonly OperationKey[]): PlatformProgress {
	const progress: PlatformProgress = {};
	for (const operation of operations) {
		const entry = progress[operation.platformId] ?? { total: 0, succeeded: 0, failed: 0 };
		entry.total += 1;
		progress[operation.platformId] = entry;
	}
	return progress;
}

async function prepareExecution(
	db: AuditDb,
	job: ClaimedJob["job"],
	leaseToken: string,
): Promise<FrozenExecutionConfig> {
	const [currentJob] = await db.select().from(auditExecutionJobs).where(eq(auditExecutionJobs.id, job.id)).limit(1);
	if (!currentJob || currentJob.leaseToken !== leaseToken) throw new Error("lease_lost");

	const authorization = await assertExecutionAuthorized(db, job.auditId);
	const config = await loadExecutionConfig(db, job.auditId);
	await assertBudgetCanCover(db, config, estimateExecution(config));

	await db
		.update(auditExecutionPlanReservations)
		.set({ status: "consumed", resolvedAt: new Date() })
		.where(eq(auditExecutionPlanReservations.jobId, job.id));

	await db.insert(auditEvents).values({
		auditId: job.auditId,
		eventType: "execution.authorized",
		actorType: "system",
		actorId: workerActorId(job.id),
		payloadJson: { mode: authorization.mode },
	});

	const [currentAudit] = await db.select().from(audits).where(eq(audits.id, job.auditId)).limit(1);
	if (currentAudit?.status !== "processing") {
		await transitionAudit(db, {
			auditId: job.auditId,
			to: "processing",
			actorType: "worker",
			actorId: workerActorId(job.id),
		});
	}
	return config;
}

async function runAnswerOperations(
	db: AuditDb,
	config: FrozenExecutionConfig,
	job: ClaimedJob["job"],
	operations: readonly OperationKey[],
	dependencies: ExecutionDependencies,
	platformProgress: PlatformProgress,
	tally: AnswerTally,
): Promise<void> {
	await mapWithConcurrency(operations, config.limits.maxConcurrency, async (operation) => {
		const result = await executeAnswerOperation(db, config, job.id, operation, dependencies);
		const platform = platformProgress[operation.platformId];
		if (!platform) throw new Error("platform_progress_missing");
		if (result.succeeded) {
			tally.succeeded += 1;
			platform.succeeded += 1;
		} else {
			tally.failed += 1;
			platform.failed += 1;
		}
		const pending = operations.length - tally.succeeded - tally.failed;
		await updateProgress(db, job.auditId, {
			configId: config.configId,
			jobId: job.id,
			stage: "answers",
			totalPrompts: operations.length,
			completedPrompts: tally.succeeded,
			failedPrompts: tally.failed,
			pendingPrompts: pending,
			platformProgressJson: platformProgress,
			lastCheckpointKey: checkpointKey(operation),
		});
		return result;
	});
}

async function completeExecution(
	db: AuditDb,
	config: FrozenExecutionConfig,
	job: ClaimedJob["job"],
	leaseToken: string,
	operations: readonly OperationKey[],
	platformProgress: PlatformProgress,
	tally: AnswerTally,
	dependencies: ExecutionDependencies,
): Promise<ExecutionResult> {
	await throwIfCancelled(db, job.id, dependencies.signal);
	await updateProgress(db, job.auditId, {
		configId: config.configId,
		jobId: job.id,
		stage: "analysis",
	});
	const analysis = await persistAnalysis(db, config, job.id);
	const coverage = coverageFor(tally.succeeded, tally.failed, operations.length);
	const budget = await getBudgetSummary(db, job.auditId);
	await updateProgress(db, job.auditId, {
		configId: config.configId,
		jobId: job.id,
		stage: "complete",
		totalPrompts: operations.length,
		completedPrompts: tally.succeeded,
		failedPrompts: tally.failed,
		pendingPrompts: 0,
		platformProgressJson: platformProgress,
		requestAttempts: budget?.usage.externalAttempts ?? 0,
		budgetJson: budget ? { ...budget } : {},
		lastCheckpointKey: "analysis:derived",
		coverage,
		failureReason: tally.failed > 0 ? `${tally.failed} provider operations failed.` : null,
		finishedAt: new Date(),
	});

	await db.insert(auditEvents).values({
		auditId: job.auditId,
		eventType: "execution.analysis_complete",
		actorType: "worker",
		actorId: workerActorId(job.id),
		payloadJson: { succeeded: tally.succeeded, failed: tally.failed, coverage, analysis },
	});

	if (coverage === "incomplete") {
		await transitionAudit(db, {
			auditId: job.auditId,
			to: "execution_failed",
			actorType: "worker",
			actorId: workerActorId(job.id),
			note: "Provider coverage was incomplete.",
		});
		await finishJob(db, job.id, leaseToken, "failed", "incomplete_coverage");
		return { coverage, succeeded: tally.succeeded, failed: tally.failed };
	}

	await transitionAudit(db, {
		auditId: job.auditId,
		to: "completed",
		actorType: "worker",
		actorId: workerActorId(job.id),
	});
	try {
		await queueReportEmail(db, { auditId: job.auditId, configId: config.configId });
	} catch {
		await db
			.insert(auditEvents)
			.values({
				auditId: job.auditId,
				eventType: "email.queue_failed",
				actorType: "worker",
				actorId: workerActorId(job.id),
				payloadJson: { reason: "queue_failed" },
			})
			.catch(() => undefined);
	}
	await finishJob(db, job.id, leaseToken, "completed");
	return { coverage, succeeded: tally.succeeded, failed: tally.failed };
}

async function failExecution(
	db: AuditDb,
	config: FrozenExecutionConfig,
	job: ClaimedJob["job"],
	leaseToken: string,
	reason: string,
): Promise<void> {
	await updateProgress(db, job.auditId, {
		configId: config.configId,
		jobId: job.id,
		stage: "failed",
		coverage: "incomplete",
		failureReason: reason,
		finishedAt: new Date(),
	});
	if (reason === "execution_cancelled") {
		await db.insert(auditEvents).values({
			auditId: job.auditId,
			eventType: "execution.cancelled",
			actorType: "worker",
			actorId: workerActorId(job.id),
			payloadJson: { jobId: job.id, reason },
		});
	}
	const [latest] = await db.select().from(audits).where(eq(audits.id, job.auditId)).limit(1);
	if (latest?.status === "processing") {
		await transitionAudit(db, {
			auditId: job.auditId,
			to: reason === "execution_cancelled" ? "cancelled" : "execution_failed",
			actorType: "worker",
			actorId: workerActorId(job.id),
		});
	}
	await finishJob(db, job.id, leaseToken, reason === "execution_cancelled" ? "cancelled" : "failed", reason);
}

export async function executeAuditJob(
	db: AuditDb,
	claim: ClaimedJob,
	dependencies: ExecutionDependencies = {},
): Promise<ExecutionResult> {
	assertBrightDataExecutionAllowed();
	const { job, leaseToken } = claim;
	const config = await prepareExecution(db, job, leaseToken);
	const operations = buildOperations(config, dependencies);
	const platformProgress = buildPlatformProgress(operations);
	const tally: AnswerTally = { succeeded: 0, failed: 0, unresolved: 0 };

	await updateProgress(db, job.auditId, {
		configId: config.configId,
		jobId: job.id,
		stage: "research",
		totalPrompts: operations.length,
		pendingPrompts: operations.length,
		platformProgressJson: platformProgress,
		startedAt: new Date(),
	});

	try {
		await throwIfCancelled(db, job.id, dependencies.signal);
		const research = await runResearch(db, config, job.id, { fetchPage: dependencies.fetchPage });
		await updateProgress(db, job.auditId, {
			configId: config.configId,
			jobId: job.id,
			stage: "answers",
			researchProgressJson: {
				customerProvided: research.customerProvided,
				websiteSources: research.websiteSources,
				failedSources: research.failedSources,
			},
		});
		await runAnswerOperations(db, config, job, operations, dependencies, platformProgress, tally);
		return await completeExecution(db, config, job, leaseToken, operations, platformProgress, tally, dependencies);
	} catch (error) {
		if (error instanceof SnapshotPendingError) {
			await updateProgress(db, job.auditId, {
				configId: config.configId,
				jobId: job.id,
				stage: "answers",
				pendingPrompts: Math.max(0, operations.length - tally.succeeded - tally.failed),
				platformProgressJson: platformProgress,
				failureReason: "A vendor snapshot is still running; the job will resume on the same snapshot.",
			});
			await db.insert(auditEvents).values({
				auditId: job.auditId,
				eventType: "execution.snapshot_pending",
				actorType: "worker",
				actorId: workerActorId(job.id),
				payloadJson: { jobId: job.id, reason: "snapshot_pending" },
			});
			await requeueJob(db, job.id, leaseToken, "snapshot_pending");
			return { coverage: "incomplete", succeeded: tally.succeeded, failed: tally.failed };
		}
		const reason =
			error instanceof ProviderRequestError && error.code === "cancellation"
				? "execution_cancelled"
				: error instanceof Error
					? error.message
					: "unexpected_error";
		await failExecution(db, config, job, leaseToken, reason);
		throw error;
	}
}

export async function getStoredCheckpoint(db: AuditDb, auditId: string, key: string) {
	return getCheckpoint(db, auditId, key);
}

export const EXECUTION_STAGES = ["research", "answers", "analysis", "complete"] as const;

export function isOperationRetryable(error: unknown): boolean {
	return error instanceof ProviderRequestError && error.retryable;
}

export function operationCheckpointKey(operation: OperationKey): string {
	return checkpointKey(operation);
}
