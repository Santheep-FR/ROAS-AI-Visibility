import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import { AUDIT_LIMITS } from "../config/limits";
import type { AuditDb } from "../db/client";
import {
	auditEvents,
	auditExecutionBudgets,
	auditExecutionJobs,
	auditExecutionPlanReservations,
	audits,
} from "../db/schema";
import { generateWorkerToken } from "../lib/crypto";
import { AuditNotFoundError, JobClaimError } from "./errors";
import type { ExecutionEstimate } from "./execution-config";
import { transitionAuditInTx } from "./lifecycle";

export const AUDIT_JOB_TYPE = "audit.execution";
export const AUDIT_JOB_STAGE = "full";

export type AuditExecutionJob = typeof auditExecutionJobs.$inferSelect;

type AuditTransaction = Parameters<Parameters<AuditDb["transaction"]>[0]>[0];

export type CreateExecutionJobInput = {
	auditId: string;
	configId: string;
	developmentAuthorized: boolean;
	paymentVerified?: boolean;
	freeAuthorized?: boolean;
	estimate: ExecutionEstimate;
};

export type ClaimedJob = {
	job: AuditExecutionJob;
	leaseToken: string;
};

async function markQueuedInTx(tx: AuditTransaction, input: CreateExecutionJobInput): Promise<void> {
	const [audit] = await tx.select().from(audits).where(eq(audits.id, input.auditId)).limit(1);
	if (!audit) throw new AuditNotFoundError();

	if (audit.status === "draft" && input.freeAuthorized) {
		await transitionAuditInTx(tx, {
			auditId: input.auditId,
			to: "queued",
			actorType: "system",
			actorId: "execution-preflight",
			freeAuthorized: true,
			note: "Free audit authorized and queued",
		});
	} else if (audit.status === "paid") {
		await transitionAuditInTx(tx, {
			auditId: input.auditId,
			to: "queued",
			actorType: "system",
			actorId: "execution-preflight",
			developmentAuthorized: input.developmentAuthorized,
			paymentVerified: Boolean(input.paymentVerified),
			note: "Execution job created",
		});
	} else {
		return;
	}

	await tx.insert(auditEvents).values({
		auditId: input.auditId,
		eventType: "execution.queued",
		actorType: "system",
		actorId: "execution-preflight",
		payloadJson: { estimate: input.estimate.breakdownJson },
	});
}

export async function createExecutionJobInTx(
	tx: AuditTransaction,
	input: CreateExecutionJobInput,
): Promise<AuditExecutionJob> {
	const [existing] = await tx
		.select()
		.from(auditExecutionJobs)
		.where(
			and(
				eq(auditExecutionJobs.auditId, input.auditId),
				eq(auditExecutionJobs.jobType, AUDIT_JOB_TYPE),
				eq(auditExecutionJobs.stageKey, AUDIT_JOB_STAGE),
			),
		)
		.limit(1);
	if (existing) return existing;

	const [budget] = await tx
		.select()
		.from(auditExecutionBudgets)
		.where(eq(auditExecutionBudgets.configId, input.configId))
		.limit(1)
		.for("update");
	if (!budget) throw new JobClaimError();

	if (
		budget.remainingVendorRequests < input.estimate.totalRequests ||
		budget.remainingResearchRequests < input.estimate.researchOperations ||
		budget.remainingCrawlRequests < input.estimate.crawlOperations ||
		budget.remainingJudgeRequests < input.estimate.judgeOperations ||
		budget.remainingEstimatedCostCents < input.estimate.estimatedCostCents
	) {
		throw new JobClaimError();
	}

	const [inserted] = await tx
		.insert(auditExecutionJobs)
		.values({
			auditId: input.auditId,
			configId: input.configId,
			jobType: AUDIT_JOB_TYPE,
			stageKey: AUDIT_JOB_STAGE,
			status: "queued",
			payloadJson: { estimate: input.estimate },
			maxAttempts: AUDIT_LIMITS.jobMaxAttempts,
		})
		.onConflictDoNothing()
		.returning();

	if (!inserted) {
		const [raced] = await tx
			.select()
			.from(auditExecutionJobs)
			.where(
				and(
					eq(auditExecutionJobs.auditId, input.auditId),
					eq(auditExecutionJobs.jobType, AUDIT_JOB_TYPE),
					eq(auditExecutionJobs.stageKey, AUDIT_JOB_STAGE),
				),
			)
			.limit(1);
		if (!raced) throw new JobClaimError();
		return raced;
	}

	await tx.insert(auditExecutionPlanReservations).values({
		auditId: input.auditId,
		configId: input.configId,
		jobId: inserted.id,
		status: "reserved",
		estimatedRequests: input.estimate.totalRequests,
		estimatedCostCents: input.estimate.estimatedCostCents,
		requestBreakdownJson: input.estimate.breakdownJson,
		expiresAt: new Date(Date.now() + AUDIT_LIMITS.reservationTtlMs),
	});

	await markQueuedInTx(tx, input);
	return inserted;
}

export async function createExecutionJob(db: AuditDb, input: CreateExecutionJobInput): Promise<AuditExecutionJob> {
	let job: AuditExecutionJob | undefined;
	await db.transaction(async (tx) => {
		job = await createExecutionJobInTx(tx, input);
	});
	if (!job) throw new JobClaimError();
	return job;
}

export async function recoverExpiredLeases(db: AuditDb, now = new Date()): Promise<number> {
	return db.transaction(async (tx) => {
		const expired = await tx
			.select()
			.from(auditExecutionJobs)
			.where(and(eq(auditExecutionJobs.status, "running"), lt(auditExecutionJobs.leaseExpiresAt, now)))
			.for("update", { skipLocked: true });

		for (const job of expired) {
			const failed = job.attemptCount + 1 >= job.maxAttempts;
			await tx
				.update(auditExecutionJobs)
				.set({
					status: failed ? "failed" : "queued",
					leaseOwner: null,
					leaseToken: null,
					leaseExpiresAt: null,
					heartbeatAt: null,
					lastError: failed ? "lease_expired" : job.lastError,
					finishedAt: failed ? now : null,
				})
				.where(eq(auditExecutionJobs.id, job.id));

			await tx.insert(auditEvents).values({
				auditId: job.auditId,
				eventType: failed ? "execution.job_failed" : "execution.lease_recovered",
				actorType: "worker",
				actorId: job.leaseOwner ?? "unknown",
				payloadJson: { jobId: job.id, attemptCount: job.attemptCount, reason: "lease_expired" },
			});
		}

		return expired.length;
	});
}

export async function claimNextJob(db: AuditDb, workerId: string, now = new Date()): Promise<ClaimedJob | null> {
	await recoverExpiredLeases(db, now);

	return db.transaction(async (tx) => {
		const [job] = await tx
			.select()
			.from(auditExecutionJobs)
			.where(
				and(
					eq(auditExecutionJobs.status, "queued"),
					isNull(auditExecutionJobs.cancelRequestedAt),
					or(isNull(auditExecutionJobs.leaseExpiresAt), lt(auditExecutionJobs.leaseExpiresAt, now)),
				),
			)
			.orderBy(asc(auditExecutionJobs.createdAt))
			.limit(1)
			.for("update", { skipLocked: true });

		if (!job) return null;

		const attemptCount = job.attemptCount + 1;
		if (attemptCount > job.maxAttempts) {
			await tx
				.update(auditExecutionJobs)
				.set({ status: "failed", lastError: "max_attempts_exceeded", finishedAt: now })
				.where(eq(auditExecutionJobs.id, job.id));
			return null;
		}

		const leaseToken = generateWorkerToken();
		const [claimed] = await tx
			.update(auditExecutionJobs)
			.set({
				status: "running",
				attemptCount,
				leaseOwner: workerId,
				leaseToken,
				leaseExpiresAt: new Date(now.getTime() + AUDIT_LIMITS.workerLeaseMs),
				startedAt: job.startedAt ?? now,
				heartbeatAt: now,
				lastError: null,
			})
			.where(eq(auditExecutionJobs.id, job.id))
			.returning();

		if (!claimed) throw new JobClaimError();
		return { job: claimed, leaseToken };
	});
}

export async function heartbeatJob(db: AuditDb, jobId: string, leaseToken: string, now = new Date()): Promise<boolean> {
	const [job] = await db
		.update(auditExecutionJobs)
		.set({ heartbeatAt: now, leaseExpiresAt: new Date(now.getTime() + AUDIT_LIMITS.workerLeaseMs) })
		.where(
			and(
				eq(auditExecutionJobs.id, jobId),
				eq(auditExecutionJobs.status, "running"),
				eq(auditExecutionJobs.leaseToken, leaseToken),
			),
		)
		.returning({ id: auditExecutionJobs.id });
	return Boolean(job);
}

export async function isCancellationRequested(db: AuditDb, jobId: string): Promise<boolean> {
	const [job] = await db
		.select({ cancelRequestedAt: auditExecutionJobs.cancelRequestedAt })
		.from(auditExecutionJobs)
		.where(eq(auditExecutionJobs.id, jobId))
		.limit(1);
	return Boolean(job?.cancelRequestedAt);
}

export async function requestCancellation(db: AuditDb, jobId: string, reason: string): Promise<void> {
	await db
		.update(auditExecutionJobs)
		.set({ cancelRequestedAt: new Date(), cancellationReason: reason })
		.where(eq(auditExecutionJobs.status, "running"));
}

export async function finishJob(
	db: AuditDb,
	jobId: string,
	leaseToken: string,
	status: "completed" | "failed" | "cancelled",
	error?: string,
): Promise<boolean> {
	const [job] = await db
		.update(auditExecutionJobs)
		.set({
			status,
			finishedAt: new Date(),
			leaseOwner: null,
			leaseToken: null,
			leaseExpiresAt: null,
			heartbeatAt: null,
			lastError: error ?? null,
		})
		.where(
			and(
				eq(auditExecutionJobs.id, jobId),
				eq(auditExecutionJobs.status, "running"),
				eq(auditExecutionJobs.leaseToken, leaseToken),
			),
		)
		.returning({ auditId: auditExecutionJobs.auditId });

	if (!job) return false;

	await db.insert(auditEvents).values({
		auditId: job.auditId,
		eventType: `execution.job_${status}`,
		actorType: "worker",
		actorId: workerActorId(jobId),
		payloadJson: error ? { error } : {},
	});
	return true;
}

export async function requeueJob(db: AuditDb, jobId: string, leaseToken: string, reason: string): Promise<boolean> {
	const [job] = await db
		.update(auditExecutionJobs)
		.set({
			status: "queued",
			leaseOwner: null,
			leaseToken: null,
			leaseExpiresAt: null,
			heartbeatAt: null,
			finishedAt: null,
			lastError: reason,
		})
		.where(
			and(
				eq(auditExecutionJobs.id, jobId),
				eq(auditExecutionJobs.status, "running"),
				eq(auditExecutionJobs.leaseToken, leaseToken),
			),
		)
		.returning({ auditId: auditExecutionJobs.auditId });

	if (!job) return false;

	await db.insert(auditEvents).values({
		auditId: job.auditId,
		eventType: "execution.job_requeued",
		actorType: "worker",
		actorId: workerActorId(jobId),
		payloadJson: { reason },
	});
	return true;
}

export function workerActorId(jobId: string): string {
	return `job:${jobId}`;
}
