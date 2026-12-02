import { and, eq } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import { auditEvents, auditExecutionJobs, audits } from "../db/schema";
import { AUDIT_JOB_STAGE, AUDIT_JOB_TYPE } from "./execution-jobs";

export const EXECUTION_DEFERRED_EVENT = "execution.deferred";
export const EXECUTION_RESUMED_EVENT = "execution.resumed";

export type DeferredAudit = {
	id: string;
	reference: string;
	status: string;
	jobId: string | null;
};

export async function markExecutionDeferred(
	db: AuditDb,
	input: { auditId: string; paymentId: string; eventId: string; reason: string },
): Promise<void> {
	const [existing] = await db
		.select({ id: auditEvents.id })
		.from(auditEvents)
		.where(and(eq(auditEvents.auditId, input.auditId), eq(auditEvents.eventType, EXECUTION_DEFERRED_EVENT)))
		.limit(1);
	if (existing) return;

	await db.insert(auditEvents).values({
		auditId: input.auditId,
		eventType: EXECUTION_DEFERRED_EVENT,
		actorType: "webhook",
		actorId: input.eventId,
		payloadJson: { payment_id: input.paymentId, reason: input.reason },
	});
}

export async function findDeferredAudit(db: AuditDb, reference: string): Promise<DeferredAudit | null> {
	const [audit] = await db
		.select({ id: audits.id, reference: audits.publicId, status: audits.status })
		.from(audits)
		.where(eq(audits.publicId, reference))
		.limit(1);
	if (!audit || !["paid", "queued"].includes(audit.status)) return null;

	const [deferred] = await db
		.select({ id: auditEvents.id })
		.from(auditEvents)
		.where(and(eq(auditEvents.auditId, audit.id), eq(auditEvents.eventType, EXECUTION_DEFERRED_EVENT)))
		.limit(1);
	if (!deferred) return null;

	const [job] = await db
		.select({ id: auditExecutionJobs.id })
		.from(auditExecutionJobs)
		.where(
			and(
				eq(auditExecutionJobs.auditId, audit.id),
				eq(auditExecutionJobs.jobType, AUDIT_JOB_TYPE),
				eq(auditExecutionJobs.stageKey, AUDIT_JOB_STAGE),
			),
		)
		.limit(1);

	return { id: audit.id, reference: audit.reference, status: audit.status, jobId: job?.id ?? null };
}

export async function markDeferredExecutionResumed(
	db: AuditDb,
	input: { auditId: string; jobId: string },
): Promise<void> {
	const [existing] = await db
		.select({ id: auditEvents.id })
		.from(auditEvents)
		.where(
			and(
				eq(auditEvents.auditId, input.auditId),
				eq(auditEvents.eventType, EXECUTION_RESUMED_EVENT),
				eq(auditEvents.actorId, input.jobId),
			),
		)
		.limit(1);
	if (existing) return;

	await db.insert(auditEvents).values({
		auditId: input.auditId,
		eventType: EXECUTION_RESUMED_EVENT,
		actorType: "operator",
		actorId: input.jobId,
		payloadJson: { reason: "operator_resume" },
	});
}
