import type { AuditDb } from "../db/client";
import type { ProviderOutcome, ProviderTriggerResult } from "../providers/types";
import { ProviderRequestError } from "../providers/types";
import {
	type AuditOperationType,
	consumeReservation,
	hasValidSettlement,
	reserveBudget,
	type UsageInput,
} from "./budget";
import { BudgetExhaustedError, ReservationConflictError, SettlementError } from "./errors";

export type SettlementResult = {
	applied: boolean;
	alreadySettled: boolean;
};

export type BudgetedProviderInput = {
	auditId: string;
	configId: string;
	jobId?: string;
	logicalOperationKey: string;
	operationType: AuditOperationType;
	provider: string;
	requests?: number;
	estimatedCostCents?: number;
	httpAttemptNumber: number;
	signal?: AbortSignal;
	isCancelled?: () => Promise<boolean> | boolean;
};

export type BudgetedProviderTrigger = {
	reservationId: string;
	trigger: ProviderTriggerResult;
};

export function usageFromOutcome(outcome: ProviderOutcome, actualCostCents: number | null = null): UsageInput {
	return {
		vendorRequestId: outcome.vendorRequestId,
		promptTokens: outcome.usage.promptTokens,
		completionTokens: outcome.usage.completionTokens,
		totalTokens: outcome.usage.totalTokens,
		deliveredRecords: outcome.usage.deliveredRecords,
		httpStatus: outcome.httpStatus,
		success: outcome.status === "succeeded",
		errorCode: outcome.errorCode,
		startedAt: outcome.startedAt,
		finishedAt: outcome.finishedAt,
		actualCostCents,
	};
}

export function usageFromError(error: unknown): UsageInput {
	if (error instanceof ProviderRequestError) {
		return {
			success: false,
			errorCode: error.code,
			httpStatus: error.httpStatus,
			startedAt: new Date(),
			finishedAt: new Date(),
			actualCostCents: null,
		};
	}
	return {
		success: false,
		errorCode: "data_validation",
		startedAt: new Date(),
		finishedAt: new Date(),
		actualCostCents: null,
	};
}

async function assertNotCancelled(input: BudgetedProviderInput): Promise<void> {
	if (input.signal?.aborted || (input.isCancelled && (await input.isCancelled()))) {
		throw new BudgetExhaustedError();
	}
}

export async function reserveForAttempt(db: AuditDb, input: BudgetedProviderInput) {
	return reserveBudget(db, {
		auditId: input.auditId,
		configId: input.configId,
		jobId: input.jobId,
		logicalOperationKey: input.logicalOperationKey,
		httpAttemptNumber: input.httpAttemptNumber,
		operationType: input.operationType,
		provider: input.provider,
		requests: input.requests ?? 1,
		estimatedCostCents: input.estimatedCostCents ?? 0,
	});
}

export async function runBudgetedProviderAttempt(
	db: AuditDb,
	input: BudgetedProviderInput,
	execute: (httpAttemptNumber: number) => Promise<ProviderOutcome>,
): Promise<ProviderOutcome> {
	await assertNotCancelled(input);
	const reservation = await reserveForAttempt(db, input);

	try {
		const outcome = await execute(input.httpAttemptNumber);
		await consumeReservation(db, reservation.id, usageFromOutcome(outcome));
		return outcome;
	} catch (error) {
		await consumeReservation(db, reservation.id, usageFromError(error));
		throw error;
	}
}

export async function runBudgetedProviderTrigger(
	db: AuditDb,
	input: BudgetedProviderInput,
	trigger: () => Promise<ProviderTriggerResult>,
): Promise<BudgetedProviderTrigger> {
	await assertNotCancelled(input);
	const reservation = await reserveForAttempt(db, input);

	try {
		const result = await trigger();
		return { reservationId: reservation.id, trigger: result };
	} catch (error) {
		await consumeReservation(db, reservation.id, usageFromError(error));
		throw error;
	}
}

export async function settleBudgetedProviderTrigger(
	db: AuditDb,
	reservationId: string,
	usage: UsageInput,
): Promise<SettlementResult> {
	try {
		await consumeReservation(db, reservationId, usage);
		return { applied: true, alreadySettled: false };
	} catch (error) {
		if (error instanceof ReservationConflictError && error.reason === "already_consumed") {
			if (await hasValidSettlement(db, reservationId)) {
				return { applied: false, alreadySettled: true };
			}
			throw new SettlementError("The reservation was consumed without a complete usage settlement.");
		}
		throw error;
	}
}
