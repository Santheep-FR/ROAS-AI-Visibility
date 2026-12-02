import { and, eq } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import { auditBudgetReservations, auditCostRecords, auditProviderUsage } from "../db/schema";
import { consumeReservation, hasValidSettlement, reserveBudget } from "./budget";
import { ReservationConflictError, SettlementError } from "./errors";
import type { FrozenExecutionConfig } from "./execution-config";
import type {
	ProductAExternalAuditResult,
	ProductAExternalAuditUsageEvent,
	ProductAExternalAuditUsageSummary,
} from "./product-a-client";

export type DelegatedCostSettlement = {
	applied: number;
	alreadySettled: number;
	estimatedCostCents: number;
	actualCostCents: number;
	costBasis: "estimated" | "actual";
	missingUsage: boolean;
};

type SettlementInput = {
	config: FrozenExecutionConfig;
	jobId: string;
	result: ProductAExternalAuditResult;
};

type CostBasis = "estimate" | "actual";

function parseUsd(value: string | null): number {
	if (value === null) return 0;
	if (!/^\d+(\.\d{1,6})?$/.test(value)) throw new SettlementError("Product A supplied an invalid cost value.");
	const parsed = Number(value);
	if (!Number.isFinite(parsed) || parsed < 0) {
		throw new SettlementError("Product A supplied an invalid cost value.");
	}
	return parsed;
}

function allocateCents(events: readonly ProductAExternalAuditUsageEvent[], basis: "estimated" | "actual"): number[] {
	let cumulativeUsd = 0;
	let allocatedCents = 0;
	return events.map((event) => {
		const value = basis === "actual" ? event.actualCostUsd : event.estimatedCostUsd;
		cumulativeUsd += parseUsd(value);
		const cumulativeCents = Math.round(cumulativeUsd * 100);
		const cents = cumulativeCents - allocatedCents;
		allocatedCents = cumulativeCents;
		return cents;
	});
}

export function delegatedUsageKey(reference: string, eventId: string): string {
	return `delegated:${reference}:${eventId}`;
}

function platformIdForModel(config: FrozenExecutionConfig, model: string | null): string {
	if (!model) return "unknown";
	return config.platforms.find((platform) => platform.id === model || platform.model === model)?.id ?? model;
}

function providerForEvent(event: ProductAExternalAuditUsageEvent): string {
	return event.provider ?? event.model ?? "unknown";
}

function promptCountForEvent(result: ProductAExternalAuditResult, event: ProductAExternalAuditUsageEvent): number {
	const model = event.model;
	const provider = event.provider;
	const matches = (candidate: { prompt: string; platformId: string; provider?: string; model?: string }) => {
		const samePlatform = !model || candidate.platformId === model || candidate.model === model;
		const sameProvider = !provider || candidate.provider === provider;
		return samePlatform && sameProvider;
	};
	const prompts = new Set<string>();
	for (const run of result.runs) {
		if (run.status === "succeeded" && matches(run)) prompts.add(run.prompt);
	}
	for (const run of result.failedRunDetails ?? []) {
		if (matches(run)) prompts.add(run.prompt);
	}
	return prompts.size;
}

function timestampForEvent(event: ProductAExternalAuditUsageEvent): Date {
	const timestamp = new Date(event.createdAt);
	if (Number.isNaN(timestamp.getTime())) throw new SettlementError("Product A supplied an invalid usage timestamp.");
	return timestamp;
}

async function findUsage(
	db: AuditDb,
	auditId: string,
	logicalOperationKey: string,
): Promise<typeof auditProviderUsage.$inferSelect | undefined> {
	const [row] = await db
		.select()
		.from(auditProviderUsage)
		.where(
			and(
				eq(auditProviderUsage.auditId, auditId),
				eq(auditProviderUsage.logicalOperationKey, logicalOperationKey),
				eq(auditProviderUsage.httpAttemptNumber, 1),
			),
		)
		.limit(1);
	return row;
}

async function findReservation(
	db: AuditDb,
	auditId: string,
	logicalOperationKey: string,
): Promise<typeof auditBudgetReservations.$inferSelect | undefined> {
	const [row] = await db
		.select()
		.from(auditBudgetReservations)
		.where(
			and(
				eq(auditBudgetReservations.auditId, auditId),
				eq(auditBudgetReservations.logicalOperationKey, logicalOperationKey),
				eq(auditBudgetReservations.httpAttemptNumber, 1),
			),
		)
		.limit(1);
	return row;
}

async function hasMatchingCostRecord(
	db: AuditDb,
	usageId: string,
	kind: CostBasis,
	estimatedCostCents: number,
	actualCostCents: number | null,
): Promise<boolean> {
	const rows = await db.select().from(auditCostRecords).where(eq(auditCostRecords.usageId, usageId)).limit(100);
	return rows.some(
		(row) =>
			row.kind === kind && row.estimatedCostCents === estimatedCostCents && row.actualCostCents === actualCostCents,
	);
}

async function assertExistingSettlement(
	db: AuditDb,
	auditId: string,
	logicalOperationKey: string,
	expected: {
		provider: string;
		requestCount: number;
		vendorRequestId: string;
		kind: CostBasis;
		estimatedCostCents: number;
		actualCostCents: number | null;
	},
): Promise<boolean> {
	const usage = await findUsage(db, auditId, logicalOperationKey);
	if (!usage) return false;
	const matches =
		usage.provider === expected.provider &&
		usage.requestCount === expected.requestCount &&
		usage.vendorRequestId === expected.vendorRequestId;
	if (!matches) throw new SettlementError("A different usage event already claimed this logical operation.");
	const valid = await hasMatchingCostRecord(
		db,
		usage.id,
		expected.kind,
		expected.estimatedCostCents,
		expected.actualCostCents,
	);
	if (!valid) throw new SettlementError("A reservation was consumed without a matching cost settlement.");
	return true;
}

async function reserveOrReuse(
	db: AuditDb,
	input: {
		auditId: string;
		configId: string;
		jobId: string;
		logicalOperationKey: string;
		provider: string;
		requests: number;
		estimatedCostCents: number;
	},
) {
	try {
		return await reserveBudget(db, {
			auditId: input.auditId,
			configId: input.configId,
			jobId: input.jobId,
			logicalOperationKey: input.logicalOperationKey,
			httpAttemptNumber: 1,
			operationType: "answer",
			provider: input.provider,
			requests: input.requests,
			estimatedCostCents: input.estimatedCostCents,
		});
	} catch (error) {
		if (!(error instanceof ReservationConflictError)) throw error;
		const reservation = await findReservation(db, input.auditId, input.logicalOperationKey);
		if (!reservation) throw error;
		if (
			reservation.provider !== input.provider ||
			reservation.reservedRequests !== input.requests ||
			reservation.reservedEstimatedCostCents !== input.estimatedCostCents
		) {
			throw new SettlementError("A different operation already reserved this budget slot.");
		}
		if (reservation.status === "reserved") return reservation;
		if (reservation.status === "consumed" && (await hasValidSettlement(db, reservation.id))) return undefined;
		throw new SettlementError("The reservation for this usage event cannot be settled.");
	}
}

function requireUsage(result: ProductAExternalAuditResult): ProductAExternalAuditUsageSummary {
	const usage = result.usage;
	if (!usage) throw new SettlementError("Product A completed without a usage summary.");
	if (usage.reference !== result.reference) {
		throw new SettlementError("Product A supplied usage for a different audit.");
	}
	return usage;
}

type EventSettlement = {
	alreadySettled: boolean;
	estimatedCostCents: number;
	actualCostCents: number;
};

async function settleUsageEvent(
	db: AuditDb,
	input: {
		config: FrozenExecutionConfig;
		jobId: string;
		result: ProductAExternalAuditResult;
		usage: ProductAExternalAuditUsageSummary;
		event: ProductAExternalAuditUsageEvent;
		eventCents: number;
		basis: CostBasis;
	},
): Promise<EventSettlement> {
	const { config, jobId, result, usage, event, eventCents, basis } = input;
	const logicalOperationKey = delegatedUsageKey(usage.reference, event.id);
	const provider = providerForEvent(event);
	const actualCostCents = basis === "actual" ? eventCents : null;
	const expected = {
		provider,
		requestCount: event.units,
		vendorRequestId: `product-a:${event.id}`,
		kind: basis,
		estimatedCostCents: eventCents,
		actualCostCents,
	};
	const settled = {
		estimatedCostCents: eventCents,
		actualCostCents: actualCostCents ?? 0,
	};
	if (await assertExistingSettlement(db, config.auditId, logicalOperationKey, expected)) {
		return { alreadySettled: true, ...settled };
	}

	const reservation = await reserveOrReuse(db, {
		auditId: config.auditId,
		configId: config.configId,
		jobId,
		logicalOperationKey,
		provider,
		requests: event.units,
		estimatedCostCents: eventCents,
	});
	if (!reservation) {
		if (await assertExistingSettlement(db, config.auditId, logicalOperationKey, expected)) {
			return { alreadySettled: true, ...settled };
		}
		throw new SettlementError("The reservation for this usage event cannot be settled.");
	}

	await consumeReservation(db, reservation.id, {
		success: event.eventType === "external_audit_run",
		errorCode: event.eventType === "external_audit_run_failed" ? "external_provider_failure" : undefined,
		vendorRequestId: expected.vendorRequestId,
		startedAt: timestampForEvent(event),
		finishedAt: timestampForEvent(event),
		actualCostCents,
		costKind: basis,
		unitsJson: {
			requests: event.units,
			externalUsageId: event.id,
			externalEventType: event.eventType,
			reference: usage.reference,
			provider,
			platformId: platformIdForModel(config, event.model),
			model: event.model,
			webSearchEnabled: event.webSearchEnabled,
			runCount: event.units,
			promptCount: promptCountForEvent(result, event),
			estimatedCostUsd: event.estimatedCostUsd,
			actualCostUsd: event.actualCostUsd,
			costBasis: usage.costBasis,
		},
	});
	return { alreadySettled: false, ...settled };
}

export async function settleDelegatedUsage(
	db: AuditDb,
	{ config, jobId, result }: SettlementInput,
): Promise<DelegatedCostSettlement> {
	const summary: DelegatedCostSettlement = {
		applied: 0,
		alreadySettled: 0,
		estimatedCostCents: 0,
		actualCostCents: 0,
		costBasis: "estimated",
		missingUsage: true,
	};
	if (!result.usage) return summary;

	const usage = requireUsage(result);
	summary.missingUsage = usage.events.length === 0;
	summary.costBasis = usage.costBasis;
	if (usage.events.length === 0) return summary;

	const basis: CostBasis = usage.costBasis === "actual" ? "actual" : "estimate";
	const cents = allocateCents(usage.events, usage.costBasis);

	for (const [index, event] of usage.events.entries()) {
		const outcome = await settleUsageEvent(db, {
			config,
			jobId,
			result,
			usage,
			event,
			eventCents: cents[index] ?? 0,
			basis,
		});
		if (outcome.alreadySettled) summary.alreadySettled += 1;
		else summary.applied += 1;
		summary.estimatedCostCents += outcome.estimatedCostCents;
		summary.actualCostCents += outcome.actualCostCents;
	}

	return summary;
}
