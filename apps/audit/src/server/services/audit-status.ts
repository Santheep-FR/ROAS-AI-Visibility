import { and, desc, eq, inArray } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import { auditEvents, auditExecutionJobs, auditPayments, audits } from "../db/schema";
import { AUDIT_EMAIL_JOB_STAGE, AUDIT_EMAIL_JOB_TYPE } from "../email/email-delivery";
import { getProviderStatus, type ProviderStatus } from "../providers/registry";
import { getReportAvailability } from "../reports/report-service";
import { redeemAccessToken, type ScopedAuditDetail } from "./access";
import { PAYMENT_VERIFIED_EVENT } from "./authorization";
import { EXECUTION_DEFERRED_EVENT, EXECUTION_RESUMED_EVENT } from "./deferred-execution";
import { AuditNotFoundError } from "./errors";
import { AUDIT_JOB_TYPE } from "./execution-jobs";
import { getProgress } from "./progress";

type ProgressSnapshot = {
	stage: string;
	totalPrompts: number;
	completedPrompts: number;
	failedPrompts: number;
	pendingPrompts: number;
	platformProgressJson: Record<string, unknown>;
	researchProgressJson: Record<string, unknown>;
	budgetJson: Record<string, unknown>;
	coverage: "complete" | "partial" | "incomplete";
	failureReason: string | null;
	lastCheckpointKey: string | null;
	requestAttempts: number;
	startedAt: string | null;
	finishedAt: string | null;
	updatedAt: string;
};

type JobSnapshot = {
	id: string;
	status: string;
	attemptCount: number;
	maxAttempts: number;
	lastError: string | null;
	startedAt: string | null;
	finishedAt: string | null;
};

export type EmailDeliverySnapshot = {
	status: "not_queued" | "queued" | "sending" | "sent" | "failed";
	sentAt: string | null;
};

export type PaymentVerificationSnapshot = {
	status: string;
	verified: boolean;
	outcome: "paid" | "no_payment_required" | null;
	verifiedAt: string | null;
	failureCode: string | null;
};

export type ExecutionDeferralSnapshot = {
	deferred: boolean;
	reason: string | null;
	deferredAt: string | null;
	resumed: boolean;
	resumedAt: string | null;
};

export type AuditStatusResponse = ScopedAuditDetail & {
	progress: ProgressSnapshot | null;
	job: JobSnapshot | null;
	providers: Record<string, ProviderStatus>;
	report: { ready: boolean; reasons: string[] };
	email: EmailDeliverySnapshot;
	payment: PaymentVerificationSnapshot;
	execution: ExecutionDeferralSnapshot;
};

export function toEmailDeliverySnapshot(
	emailJob: { status: string; finishedAt: Date | null } | null,
): EmailDeliverySnapshot {
	return {
		status:
			emailJob?.status === "completed"
				? "sent"
				: emailJob?.status === "failed"
					? "failed"
					: emailJob?.status === "running"
						? "sending"
						: emailJob
							? "queued"
							: "not_queued",
		sentAt: emailJob?.status === "completed" ? iso(emailJob.finishedAt) : null,
	};
}

function iso(value: Date | null | undefined): string | null {
	return value instanceof Date ? value.toISOString() : null;
}

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

type StatusEventRow = {
	eventType: string;
	occurredAt: Date;
	payloadJson: unknown;
};

type StatusPaymentRow = {
	status: string;
	paidAt: Date | null;
	failureCode: string | null;
};

export function toPaymentVerificationSnapshot(
	payment: StatusPaymentRow | null,
	verificationEvent: StatusEventRow | undefined,
): PaymentVerificationSnapshot {
	const { outcome: outcomeValue } = asRecord(verificationEvent?.payloadJson);
	return {
		status: payment?.status ?? "not_started",
		verified: Boolean(verificationEvent),
		outcome: outcomeValue === "paid" || outcomeValue === "no_payment_required" ? outcomeValue : null,
		verifiedAt: iso(verificationEvent?.occurredAt ?? payment?.paidAt),
		failureCode: payment?.failureCode ?? null,
	};
}

export function toExecutionDeferralSnapshot(events: StatusEventRow[]): ExecutionDeferralSnapshot {
	const deferredEvent = events.find((event) => event.eventType === EXECUTION_DEFERRED_EVENT);
	const resumedEvent = events.find((event) => event.eventType === EXECUTION_RESUMED_EVENT);
	const { reason: reasonValue } = asRecord(deferredEvent?.payloadJson);

	return {
		deferred: Boolean(deferredEvent && (!resumedEvent || deferredEvent.occurredAt >= resumedEvent.occurredAt)),
		reason: typeof reasonValue === "string" ? reasonValue : null,
		deferredAt: iso(deferredEvent?.occurredAt),
		resumed: Boolean(resumedEvent),
		resumedAt: iso(resumedEvent?.occurredAt),
	};
}

export async function getAuditStatus(db: AuditDb, accessToken: string): Promise<AuditStatusResponse> {
	const detail = await redeemAccessToken(db, accessToken);

	const [audit] = await db.select({ id: audits.id }).from(audits).where(eq(audits.publicId, detail.reference)).limit(1);
	if (!audit) throw new AuditNotFoundError();

	const relevantEvents = await db
		.select({
			eventType: auditEvents.eventType,
			occurredAt: auditEvents.occurredAt,
			payloadJson: auditEvents.payloadJson,
		})
		.from(auditEvents)
		.where(
			and(
				eq(auditEvents.auditId, audit.id),
				inArray(auditEvents.eventType, [PAYMENT_VERIFIED_EVENT, EXECUTION_DEFERRED_EVENT, EXECUTION_RESUMED_EVENT]),
			),
		)
		.orderBy(desc(auditEvents.occurredAt));
	const paymentRows = await db
		.select({ status: auditPayments.status, paidAt: auditPayments.paidAt, failureCode: auditPayments.failureCode })
		.from(auditPayments)
		.where(eq(auditPayments.auditId, audit.id))
		.orderBy(desc(auditPayments.createdAt))
		.limit(1);

	const progressRow = await getProgress(db, audit.id);
	const jobs = await db
		.select()
		.from(auditExecutionJobs)
		.where(and(eq(auditExecutionJobs.auditId, audit.id), eq(auditExecutionJobs.jobType, AUDIT_JOB_TYPE)))
		.orderBy(desc(auditExecutionJobs.createdAt))
		.limit(1);
	const jobRow = jobs[0] ?? null;
	const emailJobs = await db
		.select()
		.from(auditExecutionJobs)
		.where(
			and(
				eq(auditExecutionJobs.auditId, audit.id),
				eq(auditExecutionJobs.jobType, AUDIT_EMAIL_JOB_TYPE),
				eq(auditExecutionJobs.stageKey, AUDIT_EMAIL_JOB_STAGE),
			),
		)
		.limit(1);
	const emailJob = emailJobs[0] ?? null;

	const progress: ProgressSnapshot | null = progressRow
		? {
				stage: progressRow.stage,
				totalPrompts: progressRow.totalPrompts,
				completedPrompts: progressRow.completedPrompts,
				failedPrompts: progressRow.failedPrompts,
				pendingPrompts: progressRow.pendingPrompts,
				platformProgressJson: asRecord(progressRow.platformProgressJson),
				researchProgressJson: asRecord(progressRow.researchProgressJson),
				budgetJson: asRecord(progressRow.budgetJson),
				coverage: progressRow.coverage as ProgressSnapshot["coverage"],
				failureReason: progressRow.failureReason ?? null,
				lastCheckpointKey: progressRow.lastCheckpointKey ?? null,
				requestAttempts: progressRow.requestAttempts,
				startedAt: iso(progressRow.startedAt),
				finishedAt: iso(progressRow.finishedAt),
				updatedAt: progressRow.updatedAt.toISOString(),
			}
		: null;

	const job: JobSnapshot | null = jobRow
		? {
				id: jobRow.id,
				status: jobRow.status,
				attemptCount: jobRow.attemptCount,
				maxAttempts: jobRow.maxAttempts,
				lastError: jobRow.lastError ?? null,
				startedAt: iso(jobRow.startedAt),
				finishedAt: iso(jobRow.finishedAt),
			}
		: null;

	const report = await getReportAvailability(db, audit.id);
	return {
		...detail,
		progress,
		job,
		providers: getProviderStatus(),
		report,
		email: toEmailDeliverySnapshot(emailJob),
		payment: toPaymentVerificationSnapshot(
			paymentRows[0] ?? null,
			relevantEvents.find((event) => event.eventType === PAYMENT_VERIFIED_EVENT),
		),
		execution: toExecutionDeferralSnapshot(relevantEvents),
	};
}
