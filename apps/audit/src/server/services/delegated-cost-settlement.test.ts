import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIT_LIMITS } from "../config/limits";
import type { AuditDb } from "../db/client";
import { auditBudgetReservations, auditCostRecords, auditProviderUsage } from "../db/schema";
import { consumeReservation, hasValidSettlement, reserveBudget } from "./budget";
import { delegatedUsageKey, settleDelegatedUsage } from "./delegated-cost-settlement";
import { BudgetExhaustedError, ReservationConflictError, SettlementError } from "./errors";
import type { FrozenExecutionConfig } from "./execution-config";
import type {
	ProductAExternalAuditResult,
	ProductAExternalAuditUsageEvent,
	ProductAExternalAuditUsageSummary,
} from "./product-a-client";

vi.mock("./budget", () => ({
	reserveBudget: vi.fn(),
	consumeReservation: vi.fn(),
	hasValidSettlement: vi.fn(),
}));

const config = {
	auditId: "audit-1",
	configId: "config-1",
	platforms: [{ id: "chatgpt", model: "chatgpt", position: 1 }],
} as FrozenExecutionConfig;

function usageEvent(overrides: Partial<ProductAExternalAuditUsageEvent> = {}): ProductAExternalAuditUsageEvent {
	return {
		id: "usage-1",
		eventType: "external_audit_run",
		provider: "stub",
		model: "chatgpt",
		webSearchEnabled: false,
		units: 1,
		estimatedCostUsd: "0.010000",
		actualCostUsd: null,
		costBasis: "estimated",
		createdAt: "2026-11-30T00:00:00.000Z",
		...overrides,
	};
}

function resultWithUsage(
	events: ProductAExternalAuditUsageEvent[],
	overrides: Partial<ProductAExternalAuditUsageSummary> = {},
): ProductAExternalAuditResult {
	return {
		schemaVersion: 1,
		reference: "audit-public-1",
		brandName: "Northwind",
		brandWebsite: "https://northwind.example",
		targetCountry: "US",
		competitors: [],
		prompts: ["which tool is best?"],
		platforms: ["chatgpt"],
		runsPerPrompt: 1,
		expectedRuns: events.length,
		successfulRuns: events.filter((event) => event.eventType === "external_audit_run").length,
		failedRuns: events.filter((event) => event.eventType === "external_audit_run_failed").length,
		failedPrompts: 0,
		coverage: "complete",
		runs: [
			{
				prompt: "which tool is best?",
				platformId: "chatgpt",
				provider: "stub",
				model: "chatgpt",
				version: null,
				webSearchEnabled: false,
				status: "succeeded",
				textContent: "answer",
				rawOutput: {},
				webQueries: [],
				brandMentioned: true,
				competitorsMentioned: [],
				citations: [],
			},
		],
		usage: {
			schemaVersion: 1,
			reference: "audit-public-1",
			costBasis: "estimated",
			events,
			estimatedCostUsd: "0.010000",
			actualCostUsd: null,
			...overrides,
		},
		generatedAt: "2026-11-30T00:00:02.000Z",
	};
}

function reservation(overrides: Record<string, unknown> = {}) {
	return {
		id: "reservation-1",
		auditId: "audit-1",
		configId: "config-1",
		jobId: "job-1",
		logicalOperationKey: delegatedUsageKey("audit-public-1", "usage-1"),
		httpAttemptNumber: 1,
		operationType: "answer",
		provider: "stub",
		reservedRequests: 1,
		reservedEstimatedCostCents: 1,
		status: "reserved",
		expiresAt: new Date("2026-11-30T01:00:00.000Z"),
		createdAt: new Date("2026-11-30T00:00:00.000Z"),
		resolvedAt: null,
		...overrides,
	};
}

function fakeDb(rows: { usage?: unknown[]; cost?: unknown[]; reservation?: unknown[] } = {}) {
	const select = vi.fn(() => {
		let selected: unknown[] = [];
		const query = {
			from: (table: unknown) => {
				if (table === auditProviderUsage) selected = rows.usage ?? [];
				else if (table === auditCostRecords) selected = rows.cost ?? [];
				else if (table === auditBudgetReservations) selected = rows.reservation ?? [];
				return query;
			},
			where: () => query,
			limit: async () => selected,
		};
		return query;
	});
	return { db: { select } as unknown as AuditDb, select };
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(reserveBudget).mockResolvedValue(reservation() as never);
	vi.mocked(consumeReservation).mockResolvedValue({ id: "usage-row-1" } as never);
	vi.mocked(hasValidSettlement).mockResolvedValue(true);
});

describe("delegated cost settlement", () => {
	it("settles successful and failed provider usage against the owning audit", async () => {
		const { db } = fakeDb();
		const events = [
			usageEvent(),
			usageEvent({
				id: "usage-2",
				eventType: "external_audit_run_failed",
				model: "chatgpt",
				estimatedCostUsd: "0.005000",
				createdAt: "2026-11-30T00:00:01.000Z",
			}),
		];

		const settlement = await settleDelegatedUsage(db, {
			config,
			jobId: "job-1",
			result: resultWithUsage(events),
		});

		expect(settlement).toEqual({
			applied: 2,
			alreadySettled: 0,
			estimatedCostCents: 2,
			actualCostCents: 0,
			costBasis: "estimated",
			missingUsage: false,
		});
		expect(reserveBudget).toHaveBeenCalledTimes(2);
		expect(reserveBudget).toHaveBeenNthCalledWith(
			1,
			db,
			expect.objectContaining({
				auditId: "audit-1",
				configId: "config-1",
				jobId: "job-1",
				logicalOperationKey: delegatedUsageKey("audit-public-1", "usage-1"),
				provider: "stub",
				requests: 1,
				estimatedCostCents: 1,
			}),
		);
		expect(consumeReservation).toHaveBeenNthCalledWith(
			1,
			db,
			"reservation-1",
			expect.objectContaining({
				success: true,
				vendorRequestId: "product-a:usage-1",
				costKind: "estimate",
				unitsJson: expect.objectContaining({
					platformId: "chatgpt",
					runCount: 1,
					promptCount: 1,
					costBasis: "estimated",
				}),
			}),
		);
		expect(consumeReservation).toHaveBeenNthCalledWith(
			2,
			db,
			"reservation-1",
			expect.objectContaining({ success: false, errorCode: "external_provider_failure" }),
		);
	});

	it("does not settle when Product A exposes no usage", async () => {
		const { db } = fakeDb();
		const result = resultWithUsage([]);
		delete result.usage;

		const settlement = await settleDelegatedUsage(db, { config, jobId: "job-1", result });

		expect(settlement).toMatchObject({ applied: 0, missingUsage: true });
		expect(reserveBudget).not.toHaveBeenCalled();
		expect(consumeReservation).not.toHaveBeenCalled();
	});

	it("accepts zero-cost usage without inventing a charge", async () => {
		const { db } = fakeDb();
		const settlement = await settleDelegatedUsage(db, {
			config,
			jobId: "job-1",
			result: resultWithUsage([usageEvent({ estimatedCostUsd: "0.000000" })]),
		});

		expect(settlement.applied).toBe(1);
		expect(reserveBudget).toHaveBeenCalledWith(db, expect.objectContaining({ requests: 1, estimatedCostCents: 0 }));
	});

	it("labels actual costs separately from estimates", async () => {
		const { db } = fakeDb();
		const settlement = await settleDelegatedUsage(db, {
			config,
			jobId: "job-1",
			result: resultWithUsage([usageEvent({ estimatedCostUsd: "0.004000", actualCostUsd: "0.012000" })], {
				costBasis: "actual",
				estimatedCostUsd: "0.004000",
				actualCostUsd: "0.012000",
			}),
		});

		expect(settlement).toMatchObject({ costBasis: "actual", estimatedCostCents: 1, actualCostCents: 1 });
		expect(consumeReservation).toHaveBeenCalledWith(
			db,
			"reservation-1",
			expect.objectContaining({ costKind: "actual", actualCostCents: 1 }),
		);
	});

	it("treats an already imported usage event as settled without a second charge", async () => {
		const usage = usageEvent();
		const key = delegatedUsageKey("audit-public-1", usage.id);
		const { db } = fakeDb({
			usage: [
				{
					id: "usage-row-1",
					auditId: "audit-1",
					configId: "config-1",
					jobId: "job-1",
					logicalOperationKey: key,
					httpAttemptNumber: 1,
					provider: "stub",
					requestCount: 1,
					vendorRequestId: "product-a:usage-1",
				},
			],
			cost: [
				{
					id: "cost-row-1",
					usageId: "usage-row-1",
					kind: "estimate",
					estimatedCostCents: 1,
					actualCostCents: null,
				},
			],
		});

		const settlement = await settleDelegatedUsage(db, {
			config,
			jobId: "job-1",
			result: resultWithUsage([usage]),
		});

		expect(settlement).toMatchObject({ applied: 0, alreadySettled: 1, estimatedCostCents: 1 });
		expect(reserveBudget).not.toHaveBeenCalled();
		expect(consumeReservation).not.toHaveBeenCalled();
	});

	it("reuses a reserved slot after a retry instead of reserving twice", async () => {
		const { db } = fakeDb({
			reservation: [reservation()],
		});
		vi.mocked(reserveBudget).mockRejectedValue(new ReservationConflictError("invalid_state"));

		const settlement = await settleDelegatedUsage(db, {
			config,
			jobId: "job-1",
			result: resultWithUsage([usageEvent()]),
		});

		expect(settlement.applied).toBe(1);
		expect(consumeReservation).toHaveBeenCalledWith(db, "reservation-1", expect.anything());
	});

	it("stops when the Product B budget cannot cover the delegated usage", async () => {
		const { db } = fakeDb();
		vi.mocked(reserveBudget).mockRejectedValue(new BudgetExhaustedError());

		await expect(
			settleDelegatedUsage(db, {
				config,
				jobId: "job-1",
				result: resultWithUsage([usageEvent()]),
			}),
		).rejects.toBeInstanceOf(BudgetExhaustedError);
		expect(consumeReservation).not.toHaveBeenCalled();
	});

	it("rejects usage attributed to a different audit reference", async () => {
		const { db } = fakeDb();
		const result = resultWithUsage([usageEvent()], { reference: "another-audit" });

		await expect(settleDelegatedUsage(db, { config, jobId: "job-1", result })).rejects.toBeInstanceOf(SettlementError);
		expect(reserveBudget).not.toHaveBeenCalled();
	});

	it("scopes reservations to the owning Product B audit", async () => {
		const { db } = fakeDb();
		const result = resultWithUsage([usageEvent()]);

		await settleDelegatedUsage(db, { config, jobId: "job-1", result });
		await settleDelegatedUsage(db, {
			config: { ...config, auditId: "audit-2", configId: "config-2" } as FrozenExecutionConfig,
			jobId: "job-2",
			result,
		});

		const calls = vi.mocked(reserveBudget).mock.calls;
		expect(calls).toHaveLength(2);
		expect(calls[0]?.[1]).toMatchObject({ auditId: "audit-1", configId: "config-1" });
		expect(calls[1]?.[1]).toMatchObject({ auditId: "audit-2", configId: "config-2" });
		expect(calls[0]?.[1].logicalOperationKey).toBe(calls[1]?.[1].logicalOperationKey);
		expect(AUDIT_LIMITS.maxPrompts).toBeGreaterThan(0);
	});
});
