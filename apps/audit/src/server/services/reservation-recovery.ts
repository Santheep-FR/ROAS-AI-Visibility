import { and, eq, lt, sql } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import {
	auditBudgetReservations,
	auditEvents,
	auditExecutionCheckpoints,
	auditExecutionJobs,
	auditExecutionPlanReservations,
	auditReservationRecoveryEvents,
	audits,
} from "../db/schema";

type OperationState = {
	active: boolean;
	unresolvedSnapshot: boolean;
	jobStatus: string | null;
	auditStatus: string | null;
};

type AuditTransaction = Parameters<Parameters<AuditDb["transaction"]>[0]>[0];

async function hasUnresolvedSnapshot(tx: AuditTransaction, auditId: string, reservationId: string): Promise<boolean> {
	const rows = await tx.execute(sql`
		SELECT 1
		FROM ${auditExecutionCheckpoints}
		WHERE ${auditExecutionCheckpoints.auditId} = ${auditId}
			AND ${auditExecutionCheckpoints.payloadJson} ->> 'reservationId' = ${reservationId}
			AND ${auditExecutionCheckpoints.payloadJson} ->> 'state' IN ('snapshot_pending', 'trigger_intent', 'trigger_unknown')
		LIMIT 1
	`);
	return rows.rows.length > 0;
}

async function operationState(
	tx: AuditTransaction,
	reservationId: string,
	jobId: string | null,
	auditId: string,
	now: Date,
): Promise<OperationState> {
	const unresolvedSnapshot = await hasUnresolvedSnapshot(tx, auditId, reservationId);
	if (jobId) {
		const [job] = await tx
			.select()
			.from(auditExecutionJobs)
			.where(eq(auditExecutionJobs.id, jobId))
			.limit(1)
			.for("update");
		if (!job) return { active: false, unresolvedSnapshot, jobStatus: null, auditStatus: null };
		return {
			active:
				job.status === "running" && Boolean(job.leaseExpiresAt && job.leaseExpiresAt > now) && !job.cancelRequestedAt,
			unresolvedSnapshot,
			jobStatus: job.status,
			auditStatus: null,
		};
	}

	const [audit] = await tx.select().from(audits).where(eq(audits.id, auditId)).limit(1).for("update");
	return {
		active: audit?.status === "processing" || audit?.status === "queued",
		unresolvedSnapshot,
		jobStatus: null,
		auditStatus: audit?.status ?? null,
	};
}

type BudgetReservation = typeof auditBudgetReservations.$inferSelect;
type PlanReservation = typeof auditExecutionPlanReservations.$inferSelect;

async function recordRecoveryEvent(
	tx: AuditTransaction,
	reservation: BudgetReservation,
	state: OperationState,
): Promise<void> {
	const retained = state.active || state.unresolvedSnapshot;
	await tx.insert(auditReservationRecoveryEvents).values({
		auditId: reservation.auditId,
		reservationId: reservation.id,
		jobId: reservation.jobId,
		action: retained ? "retained" : "released",
		reason: state.unresolvedSnapshot
			? "unresolved_snapshot"
			: state.active
				? "expired_but_operation_active"
				: "expired_and_operation_inactive",
		activeOperationJson: state,
	});
}

async function restoreBudget(tx: AuditTransaction, reservation: BudgetReservation): Promise<void> {
	await tx.execute(sql`
		UPDATE audit_execution_budgets
		SET remaining_vendor_requests = remaining_vendor_requests + ${reservation.reservedRequests},
			remaining_research_requests = remaining_research_requests + ${
				reservation.operationType === "research" ? reservation.reservedRequests : 0
			},
			remaining_judge_requests = remaining_judge_requests + ${
				reservation.operationType === "judge" ? reservation.reservedRequests : 0
			},
			remaining_crawl_requests = remaining_crawl_requests + ${
				reservation.operationType === "crawl" ? reservation.reservedRequests : 0
			},
			remaining_estimated_cost_cents = remaining_estimated_cost_cents + ${reservation.reservedEstimatedCostCents},
			reserved_requests = reserved_requests - ${reservation.reservedRequests},
			reserved_estimated_cost_cents = reserved_estimated_cost_cents - ${reservation.reservedEstimatedCostCents},
			updated_at = now()
		WHERE config_id = ${reservation.configId}
	`);
}

async function releaseReservation(tx: AuditTransaction, reservation: BudgetReservation, now: Date): Promise<void> {
	await tx
		.update(auditBudgetReservations)
		.set({ status: "released", resolvedAt: now })
		.where(eq(auditBudgetReservations.id, reservation.id));
	await restoreBudget(tx, reservation);
}

async function releasePlan(tx: AuditTransaction, plan: PlanReservation, now: Date): Promise<void> {
	await tx
		.update(auditExecutionPlanReservations)
		.set({ status: "released", resolvedAt: now })
		.where(eq(auditExecutionPlanReservations.id, plan.id));
	await tx.insert(auditEvents).values({
		auditId: plan.auditId,
		eventType: "execution.plan_reservation_recovered",
		actorType: "worker",
		actorId: `plan:${plan.id}`,
		payloadJson: { reason: "expired_and_operation_inactive" },
	});
}

export async function recoverExpiredReservations(db: AuditDb, now = new Date()) {
	return db.transaction(async (tx) => {
		const expired = await tx
			.select()
			.from(auditBudgetReservations)
			.where(and(eq(auditBudgetReservations.status, "reserved"), lt(auditBudgetReservations.expiresAt, now)))
			.for("update", { skipLocked: true });

		let released = 0;
		let retained = 0;

		for (const reservation of expired) {
			const state = await operationState(tx, reservation.id, reservation.jobId, reservation.auditId, now);
			await recordRecoveryEvent(tx, reservation, state);
			if (state.active || state.unresolvedSnapshot) {
				retained += 1;
				continue;
			}
			await releaseReservation(tx, reservation, now);
			released += 1;
		}

		const expiredPlans = await tx
			.select()
			.from(auditExecutionPlanReservations)
			.where(
				and(eq(auditExecutionPlanReservations.status, "reserved"), lt(auditExecutionPlanReservations.expiresAt, now)),
			)
			.for("update", { skipLocked: true });

		let plansReleased = 0;
		for (const plan of expiredPlans) {
			const state = await operationState(tx, "", plan.jobId, plan.auditId, now);
			if (state.active) continue;
			await releasePlan(tx, plan, now);
			plansReleased += 1;
		}

		return { released, retained, plansReleased };
	});
}
