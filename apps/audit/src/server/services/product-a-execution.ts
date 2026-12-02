import { and, desc, eq } from "drizzle-orm";
import { AUDIT_LIMITS } from "../config/limits";
import type { AuditDb } from "../db/client";
import {
	auditBrandAnalyses,
	auditBrandDetails,
	auditEvents,
	auditExecutionJobs,
	auditPayments,
	auditProviderCitations,
	auditProviderResults,
	auditScoringResults,
	audits,
	auditWebhookEvents,
} from "../db/schema";
import { queueReportEmail } from "../email/email-delivery";
import { persistAnalysis } from "./analysis-persistence";
import { type DelegatedCostSettlement, settleDelegatedUsage } from "./delegated-cost-settlement";
import { InvalidTransitionError } from "./errors";
import { type FrozenExecutionConfig, loadExecutionConfig, validateExecutionConfig } from "./execution-config";
import { type ClaimedJob, finishJob, isCancellationRequested, requeueJob, workerActorId } from "./execution-jobs";
import { transitionAudit } from "./lifecycle";
import {
	assertProductAResultMatchesRequest,
	assertProductAStatusMatchesRequest,
	getExternalAuditStatus,
	ProductAClientError,
	type ProductAExternalAuditRequest,
	type ProductAExternalAuditResponse,
	type ProductAExternalAuditResult,
	productAClientErrorReason,
	startExternalAudit,
	waitForExternalAudit,
} from "./product-a-client";
import {
	assertMappedProductAResultsCoverContract,
	mapProductAResultToProviderResults,
	type ProviderResultInsert,
} from "./product-a-result-mapper";
import { getProgress, updateProgress } from "./progress";

type DelegatedAuditContext = {
	publicId: string;
	contactEmail: string;
	targetCountry: string;
	paymentEventRef: string;
	paymentIdempotencyKey: string;
};

export type DelegatedExecutionResult = {
	coverage: "complete" | "partial" | "incomplete";
	succeeded: number;
	failed: number;
};

class DelegatedExecutionFailure extends Error {
	constructor(
		readonly reason: string,
		readonly retryable = false,
	) {
		super(reason);
		this.name = "DelegatedExecutionFailure";
	}
}

export type DelegatedExecutionDependencies = {
	loadExecutionConfig?: typeof loadExecutionConfig;
	loadAuditContext?: (db: AuditDb, auditId: string) => Promise<DelegatedAuditContext>;
	startExternalAudit?: typeof startExternalAudit;
	getExternalAuditStatus?: typeof getExternalAuditStatus;
	waitForExternalAudit?: typeof waitForExternalAudit;
	persistAnalysis?: typeof persistAnalysis;
	settleDelegatedUsage?: typeof settleDelegatedUsage;
	queueReportEmail?: typeof queueReportEmail;
	updateProgress?: typeof updateProgress;
	transitionAudit?: typeof transitionAudit;
	finishJob?: typeof finishJob;
	requeueJob?: typeof requeueJob;
	isCancellationRequested?: typeof isCancellationRequested;
	completionPolicy?: (typeof AUDIT_LIMITS)["completionPolicy"];
	now?: () => Date;
	signal?: AbortSignal;
};

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

async function defaultLoadAuditContext(db: AuditDb, auditId: string): Promise<DelegatedAuditContext> {
	const [audit] = await db.select().from(audits).where(eq(audits.id, auditId)).limit(1);
	if (!audit) throw new Error("The audit was not found.");

	const [brand] = await db
		.select({ countryText: auditBrandDetails.countryText })
		.from(auditBrandDetails)
		.where(eq(auditBrandDetails.auditId, auditId))
		.limit(1);
	const [payment] = await db
		.select({
			id: auditPayments.id,
			paymentIntentId: auditPayments.paymentIntentId,
			idempotencyKey: auditPayments.idempotencyKey,
		})
		.from(auditPayments)
		.where(eq(auditPayments.auditId, auditId))
		.orderBy(desc(auditPayments.createdAt))
		.limit(1);
	const event = payment
		? (
				await db
					.select({ eventId: auditWebhookEvents.eventId })
					.from(auditWebhookEvents)
					.where(and(eq(auditWebhookEvents.paymentId, payment.id), eq(auditWebhookEvents.status, "processed")))
					.orderBy(desc(auditWebhookEvents.receivedAt))
					.limit(1)
			)[0]
		: undefined;

	return {
		publicId: audit.publicId,
		contactEmail: audit.contactEmail,
		targetCountry: brand?.countryText ?? "",
		paymentEventRef: event?.eventId ?? payment?.paymentIntentId ?? payment?.id ?? `audit:${auditId}`,
		paymentIdempotencyKey: payment?.idempotencyKey ?? `audit:${auditId}`,
	};
}

function buildRequest(config: FrozenExecutionConfig, context: DelegatedAuditContext): ProductAExternalAuditRequest {
	const targetCountry = config.brand.countryCode?.trim() || context.targetCountry.trim();
	if (!targetCountry) throw new Error("The frozen audit configuration has no target country.");

	return {
		reference: context.publicId,
		idempotencyKey: context.paymentIdempotencyKey,
		configHash: config.configHash,
		paymentEventRef: context.paymentEventRef,
		customerEmail: context.contactEmail,
		brandName: config.brand.name,
		brandWebsite: config.brand.websiteUrl,
		targetCountry,
		competitors: config.competitors.map((competitor) => ({
			name: competitor.name,
			websiteUrl: competitor.websiteUrl,
		})),
		prompts: config.prompts.map((prompt) => prompt.text),
		platforms: config.platforms.map((platform) => platform.id),
		runsPerPrompt: config.limits.runsPerPrompt,
	};
}

type PlatformProgressCounts = Record<string, { succeeded: number; failed: number }>;

function platformProgress(config: FrozenExecutionConfig, counts: PlatformProgressCounts = {}): Record<string, unknown> {
	return Object.fromEntries(
		config.platforms.map((platform) => [
			platform.id,
			{
				total: config.prompts.length * config.limits.runsPerPrompt,
				succeeded: counts[platform.id]?.succeeded ?? 0,
				failed: counts[platform.id]?.failed ?? 0,
			},
		]),
	);
}

function mergePlatformProgress(
	config: FrozenExecutionConfig,
	existing: unknown,
	externalProgress: number,
): Record<string, unknown> {
	const previous = asRecord(existing);
	const merged = platformProgress(config);
	for (const platform of config.platforms) {
		const counts = asRecord(previous[platform.id]);
		merged[platform.id] = {
			total: config.prompts.length * config.limits.runsPerPrompt,
			succeeded: typeof counts.succeeded === "number" ? counts.succeeded : 0,
			failed: typeof counts.failed === "number" ? counts.failed : 0,
		};
	}
	return { ...merged, externalProgress };
}

function rowsPlatformProgress(config: FrozenExecutionConfig, rows: ProviderResultInsert[]): Record<string, unknown> {
	const counts: PlatformProgressCounts = {};
	for (const platform of config.platforms) counts[platform.id] = { succeeded: 0, failed: 0 };
	for (const row of rows) {
		const countsForPlatform = counts[row.platformId];
		if (!countsForPlatform) continue;
		if (row.status === "succeeded") countsForPlatform.succeeded++;
		else if (row.status === "failed") countsForPlatform.failed++;
	}
	return platformProgress(config, counts);
}

async function clearImportedResults(db: AuditDb, config: FrozenExecutionConfig): Promise<void> {
	await db.delete(auditProviderCitations).where(eq(auditProviderCitations.auditId, config.auditId));
	await db
		.delete(auditBrandAnalyses)
		.where(and(eq(auditBrandAnalyses.auditId, config.auditId), eq(auditBrandAnalyses.configId, config.configId)));
	await db
		.delete(auditScoringResults)
		.where(and(eq(auditScoringResults.auditId, config.auditId), eq(auditScoringResults.configId, config.configId)));
	await db
		.delete(auditProviderResults)
		.where(and(eq(auditProviderResults.auditId, config.auditId), eq(auditProviderResults.configId, config.configId)));
}

type DelegatedFinalizationDependencies = Pick<
	DelegatedExecutionDependencies,
	"updateProgress" | "transitionAudit" | "finishJob" | "requeueJob" | "isCancellationRequested" | "now" | "signal"
>;

async function markReattachPending(
	db: AuditDb,
	claim: ClaimedJob,
	reason: string,
	dependencies: DelegatedFinalizationDependencies,
): Promise<void> {
	const { job, leaseToken } = claim;
	const actorId = workerActorId(job.id);
	await (dependencies.updateProgress ?? updateProgress)(db, job.auditId, {
		configId: job.configId,
		jobId: job.id,
		stage: "reattach_pending",
		failureReason: reason,
		finishedAt: null,
	});
	await db.insert(auditEvents).values({
		auditId: job.auditId,
		eventType: "execution.reattach_pending",
		actorType: "worker",
		actorId,
		payloadJson: { jobId: job.id, reason },
	});
	await (dependencies.requeueJob ?? requeueJob)(db, job.id, leaseToken, reason);
}

async function markTerminalFailure(
	db: AuditDb,
	claim: ClaimedJob,
	reason: string,
	dependencies: DelegatedFinalizationDependencies,
	cancelled: boolean,
): Promise<void> {
	const { job, leaseToken } = claim;
	const now = dependencies.now ?? (() => new Date());
	const actorId = workerActorId(job.id);
	await (dependencies.updateProgress ?? updateProgress)(db, job.auditId, {
		configId: job.configId,
		jobId: job.id,
		stage: "failed",
		coverage: "incomplete",
		failureReason: reason,
		finishedAt: now(),
	});
	if (cancelled) {
		await db.insert(auditEvents).values({
			auditId: job.auditId,
			eventType: "execution.cancelled",
			actorType: "worker",
			actorId,
			payloadJson: { jobId: job.id, reason },
		});
	}
	const [latest] = await db.select().from(audits).where(eq(audits.id, job.auditId)).limit(1);
	if (latest?.status === "processing") {
		await (dependencies.transitionAudit ?? transitionAudit)(db, {
			auditId: job.auditId,
			to: cancelled ? "cancelled" : "execution_failed",
			actorType: "worker",
			actorId,
		});
	}
	await (dependencies.finishJob ?? finishJob)(db, job.id, leaseToken, cancelled ? "cancelled" : "failed", reason);
}

async function failDelegatedJob(
	db: AuditDb,
	claim: ClaimedJob,
	reason: string,
	dependencies: DelegatedFinalizationDependencies,
	retryable = false,
): Promise<never> {
	const cancelled =
		Boolean(dependencies.signal?.aborted) ||
		(await (dependencies.isCancellationRequested ?? isCancellationRequested)(db, claim.job.id));

	try {
		if (retryable && !cancelled) {
			await markReattachPending(db, claim, reason, dependencies);
		} else {
			await markTerminalFailure(db, claim, reason, dependencies, cancelled);
		}
	} catch (finalizeError) {
		console.error(`[audit-worker] failed to finalize delegated job ${claim.job.id}`, finalizeError);
	}
	throw new DelegatedExecutionFailure(reason, retryable);
}

async function importDelegatedResults(
	db: AuditDb,
	config: FrozenExecutionConfig,
	result: ProductAExternalAuditResult,
	jobId: string,
	completedAt: Date,
): Promise<{ succeeded: number; failed: number; rows: ProviderResultInsert[] }> {
	const rows = mapProductAResultToProviderResults(config, result, jobId, completedAt);
	assertMappedProductAResultsCoverContract(rows, config);
	await clearImportedResults(db, config);
	for (const row of rows) {
		await db
			.insert(auditProviderResults)
			.values(row)
			.onConflictDoUpdate({
				target: [
					auditProviderResults.auditId,
					auditProviderResults.platformId,
					auditProviderResults.promptPosition,
					auditProviderResults.runNumber,
				],
				set: {
					logicalOperationKey: row.logicalOperationKey,
					executionSource: row.executionSource,
					model: row.model,
					engine: row.engine,
					responseTextRaw: row.responseTextRaw,
					citationUrls: row.citationUrls,
					mentionedBrands: row.mentionedBrands,
					providerMetadataJson: row.providerMetadataJson,
					status: row.status,
					errorCode: row.errorCode,
					targetCountryCode: row.targetCountryCode,
					completedAt: row.completedAt,
				},
			});
	}
	return {
		succeeded: rows.filter((row) => row.status === "succeeded").length,
		failed: rows.filter((row) => row.status === "failed").length,
		rows,
	};
}

async function queueDelegatedReportEmail(
	db: AuditDb,
	config: FrozenExecutionConfig,
	actorId: string,
	dependencies: Pick<DelegatedExecutionDependencies, "queueReportEmail">,
): Promise<void> {
	try {
		await (dependencies.queueReportEmail ?? queueReportEmail)(db, {
			auditId: config.auditId,
			configId: config.configId,
		});
	} catch {
		try {
			await db.insert(auditEvents).values({
				auditId: config.auditId,
				eventType: "email.queue_failed",
				actorType: "worker",
				actorId,
				payloadJson: { reason: "queue_failed" },
			});
		} catch {
			return;
		}
	}
}

async function beginDelegatedAudit(
	db: AuditDb,
	claim: ClaimedJob,
	currentJob: Record<string, unknown>,
	config: FrozenExecutionConfig,
	actorId: string,
	dependencies: DelegatedExecutionDependencies,
	now: () => Date,
	update: typeof updateProgress,
	transition: typeof transitionAudit,
): Promise<{ request: ProductAExternalAuditRequest; status: ProductAExternalAuditResponse }> {
	const { job, leaseToken } = claim;
	const [audit] = await db.select({ status: audits.status }).from(audits).where(eq(audits.id, job.auditId)).limit(1);
	if (!audit) throw new Error("The audit was not found.");
	if (audit.status === "queued") {
		await transition(db, {
			auditId: job.auditId,
			to: "processing",
			actorType: "worker",
			actorId,
		});
	} else if (audit.status !== "processing") {
		throw new InvalidTransitionError(audit.status, "processing");
	}
	await update(db, job.auditId, {
		configId: config.configId,
		jobId: job.id,
		stage: "delegating",
		totalPrompts: config.prompts.length,
		platformProgressJson: platformProgress(config),
		startedAt: now(),
		finishedAt: null,
		failureReason: null,
	});

	const context = await (dependencies.loadAuditContext ?? defaultLoadAuditContext)(db, job.auditId);
	const request = buildRequest(config, context);
	await db
		.update(auditExecutionJobs)
		.set({
			payloadJson: {
				...asRecord(currentJob.payloadJson),
				externalAudit: {
					reference: request.reference,
					idempotencyKey: request.idempotencyKey,
					paymentEventRef: request.paymentEventRef,
					configHash: request.configHash,
					runsPerPrompt: request.runsPerPrompt,
					platforms: request.platforms,
				},
			},
		})
		.where(and(eq(auditExecutionJobs.id, job.id), eq(auditExecutionJobs.leaseToken, leaseToken)));

	const stored = asRecord(asRecord(currentJob.payloadJson).externalAudit);
	const hasStoredReference = typeof stored.reference === "string" && stored.reference.length > 0;
	const reattach =
		hasStoredReference &&
		stored.reference === request.reference &&
		stored.idempotencyKey === request.idempotencyKey &&
		stored.paymentEventRef === request.paymentEventRef &&
		stored.configHash === request.configHash &&
		stored.runsPerPrompt === request.runsPerPrompt &&
		JSON.stringify(stored.platforms) === JSON.stringify(request.platforms);
	if (hasStoredReference && !reattach) {
		throw new ProductAClientError(
			"The stored external audit does not match the frozen configuration.",
			"config_conflict",
		);
	}

	let status: ProductAExternalAuditResponse;
	let eventType: string;
	if (reattach) {
		status = await (dependencies.getExternalAuditStatus ?? getExternalAuditStatus)(stored.reference as string, {
			signal: dependencies.signal,
		});
		if (status.configHash !== request.configHash) {
			throw new ProductAClientError("Product A returned a different configuration hash.", "config_conflict");
		}
		assertProductAStatusMatchesRequest(status, request);
		eventType = "execution.reattached";
	} else {
		status = await (dependencies.startExternalAudit ?? startExternalAudit)(request, {
			signal: dependencies.signal,
		});
		eventType = "execution.delegated";
	}
	await db.insert(auditEvents).values({
		auditId: job.auditId,
		eventType,
		actorType: "worker",
		actorId,
		payloadJson: {
			reference: request.reference,
			idempotencyKey: request.idempotencyKey,
			paymentEventRef: request.paymentEventRef,
		},
	});
	return { request, status };
}

async function completeDelegatedAudit(
	db: AuditDb,
	claim: ClaimedJob,
	config: FrozenExecutionConfig,
	result: ProductAExternalAuditResult,
	counts: { succeeded: number; failed: number; rows: ProviderResultInsert[] },
	costSettlement: DelegatedCostSettlement,
	actorId: string,
	dependencies: DelegatedExecutionDependencies,
	completionPolicy: (typeof AUDIT_LIMITS)["completionPolicy"],
	now: () => Date,
	update: typeof updateProgress,
	transition: typeof transitionAudit,
	finish: typeof finishJob,
	failJob: (reason: string) => Promise<never>,
): Promise<void> {
	const { job, leaseToken } = claim;
	const coverage = result.coverage;
	const analysis = await (dependencies.persistAnalysis ?? persistAnalysis)(db, config, job.id);
	const priorProgress = await getProgress(db, job.auditId);
	await update(db, job.auditId, {
		configId: config.configId,
		jobId: job.id,
		stage: "completed",
		totalPrompts: config.prompts.length,
		completedPrompts: result.prompts.length - result.failedPrompts,
		failedPrompts: result.failedPrompts,
		platformProgressJson: {
			...rowsPlatformProgress(config, counts.rows),
			externalProgress:
				result.coverage === "complete"
					? 100
					: result.expectedRuns > 0
						? Math.round(((result.successfulRuns + result.failedRuns) / result.expectedRuns) * 100)
						: 100,
		},
		coverage,
		startedAt: priorProgress?.startedAt ?? now(),
		finishedAt: now(),
		failureReason: null,
	});
	await db.insert(auditEvents).values({
		auditId: job.auditId,
		eventType: "execution.result_imported",
		actorType: "worker",
		actorId,
		payloadJson: {
			reference: result.reference,
			successfulRuns: counts.succeeded,
			failedRuns: counts.failed,
			coverage,
			analysis,
			costSettlement,
		},
	});

	if (coverage === "incomplete") {
		await failJob("incomplete_coverage");
		return;
	}
	if (completionPolicy === "require_all" && coverage === "partial") {
		await failJob("partial_coverage_not_allowed");
		return;
	}
	await transition(db, {
		auditId: job.auditId,
		to: "completed",
		actorType: "worker",
		actorId,
	});
	await queueDelegatedReportEmail(db, config, actorId, dependencies);
	await finish(db, job.id, leaseToken, "completed");
}

function errorCode(error: unknown): string | undefined {
	if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string") {
		return error.code;
	}
	return undefined;
}

function delegatedFailure(error: unknown): { reason: string; retryable: boolean } {
	const code = errorCode(error);
	if (code === "budget_exhausted") return { reason: "budget_exhausted", retryable: false };
	if (code === "settlement_failed") return { reason: "cost_settlement_failed", retryable: false };
	if (error instanceof ProductAClientError) {
		if (error.code === "aborted") return { reason: "execution_cancelled", retryable: false };
		return { reason: productAClientErrorReason(error), retryable: error.retryable };
	}
	return { reason: "execution_failed", retryable: false };
}

export async function executeDelegatedAuditJob(
	db: AuditDb,
	claim: ClaimedJob,
	dependencies: DelegatedExecutionDependencies = {},
): Promise<DelegatedExecutionResult> {
	const { job, leaseToken } = claim;
	const now = dependencies.now ?? (() => new Date());
	const update = dependencies.updateProgress ?? updateProgress;
	const transition = dependencies.transitionAudit ?? transitionAudit;
	const finish = dependencies.finishJob ?? finishJob;
	const completionPolicy = dependencies.completionPolicy ?? AUDIT_LIMITS.completionPolicy;
	const actorId = workerActorId(job.id);
	const finalization: DelegatedFinalizationDependencies = {
		updateProgress: update,
		transitionAudit: transition,
		finishJob: finish,
		requeueJob: dependencies.requeueJob,
		isCancellationRequested: dependencies.isCancellationRequested,
		now,
		signal: dependencies.signal,
	};
	const failJob = (reason: string, retryable = false) => failDelegatedJob(db, claim, reason, finalization, retryable);

	try {
		const [currentJob] = await db
			.select()
			.from(auditExecutionJobs)
			.where(and(eq(auditExecutionJobs.id, job.id), eq(auditExecutionJobs.leaseToken, leaseToken)))
			.limit(1);
		if (!currentJob) return failJob("lease_lost");

		const config = await (dependencies.loadExecutionConfig ?? loadExecutionConfig)(db, job.auditId);
		validateExecutionConfig(config);
		const { request, status } = await beginDelegatedAudit(
			db,
			claim,
			currentJob,
			config,
			actorId,
			dependencies,
			now,
			update,
			transition,
		);
		const result = await (dependencies.waitForExternalAudit ?? waitForExternalAudit)(request.reference, {
			signal: dependencies.signal,
			expectedConfigHash: request.configHash,
			initialStatus: status,
			onProgress: async (statusUpdate) => {
				try {
					const progress = await getProgress(db, job.auditId);
					await update(db, job.auditId, {
						configId: config.configId,
						jobId: job.id,
						stage: "processing",
						platformProgressJson: mergePlatformProgress(config, progress?.platformProgressJson, statusUpdate.progress),
					});
				} catch {
					return;
				}
			},
		});
		assertProductAResultMatchesRequest(result, request);
		const counts = await importDelegatedResults(db, config, result, job.id, now());
		const costSettlement = await (dependencies.settleDelegatedUsage ?? settleDelegatedUsage)(db, {
			config,
			jobId: job.id,
			result,
		});
		await completeDelegatedAudit(
			db,
			claim,
			config,
			result,
			counts,
			costSettlement,
			actorId,
			dependencies,
			completionPolicy,
			now,
			update,
			transition,
			finish,
			failJob,
		);
		return { coverage: result.coverage, succeeded: counts.succeeded, failed: counts.failed };
	} catch (error) {
		if (error instanceof DelegatedExecutionFailure) throw error;
		const failure = delegatedFailure(error);
		return failJob(failure.reason, failure.retryable);
	}
}
