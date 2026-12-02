import { and, eq, sql } from "drizzle-orm";
import { AUDIT_LIMITS } from "../config/limits";
import type { AuditDb } from "../db/client";
import { hasPostgresErrorCode } from "../db/errors";
import {
	auditBudgetReservations,
	auditCostRecords,
	auditExecutionBudgets,
	auditExecutionConfigs,
	auditProviderUsage,
} from "../db/schema";
import { BudgetExhaustedError, ReservationConflictError } from "./errors";

export type AuditOperationType = "answer" | "research" | "judge" | "crawl";

export type ReserveInput = {
	auditId: string;
	configId: string;
	jobId?: string;
	logicalOperationKey: string;
	httpAttemptNumber?: number;
	operationType: AuditOperationType;
	provider: string;
	requests?: number;
	estimatedCostCents?: number;
};

export type UsageInput = {
	vendorRequestId?: string;
	promptTokens?: number;
	completionTokens?: number;
	totalTokens?: number;
	httpStatus?: number;
	success: boolean;
	errorCode?: string;
	startedAt?: Date;
	finishedAt?: Date;
	deliveredRecords?: number;
	actualCostCents?: number | null;
	costKind?: "estimate" | "actual";
	unitsJson?: Record<string, unknown>;
};

export async function reserveBudget(db: AuditDb, input: ReserveInput) {
	const requests = input.requests ?? 1;
	const cost = input.estimatedCostCents ?? 0;
	const httpAttemptNumber = input.httpAttemptNumber ?? 1;

	if (!Number.isInteger(requests) || requests <= 0 || !Number.isInteger(cost) || cost < 0) {
		throw new BudgetExhaustedError();
	}

	const researchDecrement = input.operationType === "research" ? requests : 0;
	const judgeDecrement = input.operationType === "judge" ? requests : 0;
	const crawlDecrement = input.operationType === "crawl" ? requests : 0;

	return db.transaction(async (tx) => {
		const result = await tx.execute(sql`
			UPDATE audit_execution_budgets
			SET remaining_vendor_requests = remaining_vendor_requests - ${requests},
				remaining_research_requests = remaining_research_requests - ${researchDecrement},
				remaining_judge_requests = remaining_judge_requests - ${judgeDecrement},
				remaining_crawl_requests = remaining_crawl_requests - ${crawlDecrement},
				remaining_estimated_cost_cents = remaining_estimated_cost_cents - ${cost},
				reserved_requests = reserved_requests + ${requests},
				reserved_estimated_cost_cents = reserved_estimated_cost_cents + ${cost},
				updated_at = now()
			WHERE config_id = ${input.configId}
				AND remaining_vendor_requests >= ${requests}
				AND remaining_research_requests >= ${researchDecrement}
				AND remaining_judge_requests >= ${judgeDecrement}
				AND remaining_crawl_requests >= ${crawlDecrement}
				AND remaining_estimated_cost_cents >= ${cost}
			RETURNING config_id
		`);

		if (result.rows.length === 0) throw new BudgetExhaustedError();

		try {
			const [reservation] = await tx
				.insert(auditBudgetReservations)
				.values({
					auditId: input.auditId,
					configId: input.configId,
					jobId: input.jobId ?? null,
					logicalOperationKey: input.logicalOperationKey,
					httpAttemptNumber,
					operationType: input.operationType,
					provider: input.provider,
					reservedRequests: requests,
					reservedEstimatedCostCents: cost,
					status: "reserved",
					expiresAt: new Date(Date.now() + AUDIT_LIMITS.reservationTtlMs),
				})
				.returning();

			return reservation;
		} catch (error) {
			if (hasPostgresErrorCode(error, "23505")) throw new ReservationConflictError("invalid_state");
			throw error;
		}
	});
}

export async function releaseReservation(db: AuditDb, reservationId: string): Promise<boolean> {
	return db.transaction(async (tx) => {
		const [reservation] = await tx
			.update(auditBudgetReservations)
			.set({ status: "released", resolvedAt: new Date() })
			.where(and(eq(auditBudgetReservations.id, reservationId), eq(auditBudgetReservations.status, "reserved")))
			.returning();

		if (!reservation) return false;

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

		return true;
	});
}

type BudgetTransaction = Parameters<Parameters<AuditDb["transaction"]>[0]>[0];
type ReservationRow = typeof auditBudgetReservations.$inferSelect;

function conflictReasonFor(status: string | undefined) {
	if (status === "consumed") return "already_consumed";
	if (status === "released") return "released_by_recovery";
	return "invalid_state";
}

async function claimReservationForConsumption(tx: BudgetTransaction, reservationId: string) {
	const [reservation] = await tx
		.update(auditBudgetReservations)
		.set({ status: "consumed", resolvedAt: new Date() })
		.where(and(eq(auditBudgetReservations.id, reservationId), eq(auditBudgetReservations.status, "reserved")))
		.returning();

	if (reservation) return reservation;

	const [current] = await tx
		.select({ status: auditBudgetReservations.status })
		.from(auditBudgetReservations)
		.where(eq(auditBudgetReservations.id, reservationId))
		.limit(1);
	throw new ReservationConflictError(conflictReasonFor(current?.status));
}

async function applyConsumptionToBudget(tx: BudgetTransaction, reservation: ReservationRow) {
	await tx.execute(sql`
		UPDATE audit_execution_budgets
		SET reserved_requests = reserved_requests - ${reservation.reservedRequests},
			reserved_estimated_cost_cents = reserved_estimated_cost_cents - ${reservation.reservedEstimatedCostCents},
			consumed_requests = consumed_requests + ${reservation.reservedRequests},
			consumed_estimated_cost_cents = consumed_estimated_cost_cents + ${reservation.reservedEstimatedCostCents},
			updated_at = now()
		WHERE config_id = ${reservation.configId}
	`);
}

async function insertSettlement(tx: BudgetTransaction, reservation: ReservationRow, usage: UsageInput) {
	const [usageRow] = await tx
		.insert(auditProviderUsage)
		.values({
			auditId: reservation.auditId,
			configId: reservation.configId,
			jobId: reservation.jobId,
			reservationId: reservation.id,
			logicalOperationKey: reservation.logicalOperationKey,
			httpAttemptNumber: reservation.httpAttemptNumber,
			provider: reservation.provider,
			operationType: reservation.operationType,
			vendorRequestId: usage.vendorRequestId ?? null,
			requestCount: reservation.reservedRequests,
			promptTokens: usage.promptTokens ?? null,
			completionTokens: usage.completionTokens ?? null,
			totalTokens: usage.totalTokens ?? null,
			httpStatus: usage.httpStatus ?? null,
			success: usage.success,
			errorCode: usage.errorCode ?? null,
			startedAt: usage.startedAt ?? new Date(),
			finishedAt: usage.finishedAt ?? new Date(),
		})
		.returning();

	await tx.insert(auditCostRecords).values({
		auditId: reservation.auditId,
		configId: reservation.configId,
		usageId: usageRow.id,
		kind: usage.costKind ?? "actual",
		provider: reservation.provider,
		operationType: reservation.operationType,
		costTableVersion: AUDIT_LIMITS.costTableVersion,
		unitsJson: usage.unitsJson ?? {
			requests: reservation.reservedRequests,
			deliveredRecords: usage.deliveredRecords ?? null,
			promptTokens: usage.promptTokens ?? null,
			completionTokens: usage.completionTokens ?? null,
			totalTokens: usage.totalTokens ?? null,
		},
		estimatedCostCents: reservation.reservedEstimatedCostCents,
		actualCostCents: usage.actualCostCents ?? null,
		currency: "USD",
	});

	return usageRow;
}

export async function consumeReservation(db: AuditDb, reservationId: string, usage: UsageInput) {
	return db.transaction(async (tx) => {
		const reservation = await claimReservationForConsumption(tx, reservationId);
		await applyConsumptionToBudget(tx, reservation);
		return insertSettlement(tx, reservation, usage);
	});
}

export async function hasValidSettlement(db: AuditDb, reservationId: string): Promise<boolean> {
	const usageRows = await db
		.select({ id: auditProviderUsage.id })
		.from(auditProviderUsage)
		.where(eq(auditProviderUsage.reservationId, reservationId))
		.limit(2);
	if (usageRows.length !== 1) return false;

	const costRows = await db
		.select({ id: auditCostRecords.id })
		.from(auditCostRecords)
		.where(eq(auditCostRecords.usageId, usageRows[0]?.id ?? ""))
		.limit(2);
	return costRows.length === 1;
}

export async function getBudgetSummary(db: AuditDb, auditId: string) {
	const [config] = await db
		.select({ id: auditExecutionConfigs.id })
		.from(auditExecutionConfigs)
		.where(eq(auditExecutionConfigs.auditId, auditId))
		.limit(1);

	if (!config) return null;

	const [budget] = await db
		.select()
		.from(auditExecutionBudgets)
		.where(eq(auditExecutionBudgets.configId, config.id))
		.limit(1);

	const reservations = await db
		.select({ status: auditBudgetReservations.status })
		.from(auditBudgetReservations)
		.where(eq(auditBudgetReservations.auditId, auditId));

	const usageRows = await db
		.select({
			requestCount: auditProviderUsage.requestCount,
			promptTokens: auditProviderUsage.promptTokens,
			completionTokens: auditProviderUsage.completionTokens,
		})
		.from(auditProviderUsage)
		.where(eq(auditProviderUsage.auditId, auditId));

	const costRows = await db
		.select({ unitsJson: auditCostRecords.unitsJson })
		.from(auditCostRecords)
		.where(eq(auditCostRecords.auditId, auditId));
	const deliveredRecords = costRows.reduce((total, row) => {
		const value = (row.unitsJson as Record<string, unknown> | null)?.deliveredRecords;
		return total + (typeof value === "number" && Number.isFinite(value) ? value : 0);
	}, 0);

	return {
		remainingVendorRequests: budget?.remainingVendorRequests ?? 0,
		remainingResearchRequests: budget?.remainingResearchRequests ?? 0,
		remainingJudgeRequests: budget?.remainingJudgeRequests ?? 0,
		remainingCrawlRequests: budget?.remainingCrawlRequests ?? 0,
		remainingEstimatedCostCents: budget?.remainingEstimatedCostCents ?? 0,
		reservedRequests: budget?.reservedRequests ?? 0,
		consumedRequests: budget?.consumedRequests ?? 0,
		reservations: {
			reserved: reservations.filter((row) => row.status === "reserved").length,
			consumed: reservations.filter((row) => row.status === "consumed").length,
			released: reservations.filter((row) => row.status === "released").length,
		},
		usage: {
			externalAttempts: usageRows.length,
			requestCount: usageRows.reduce((total, row) => total + row.requestCount, 0),
			deliveredRecords,
			promptTokens: usageRows.reduce((total, row) => total + (row.promptTokens ?? 0), 0),
			completionTokens: usageRows.reduce((total, row) => total + (row.completionTokens ?? 0), 0),
		},
	};
}
