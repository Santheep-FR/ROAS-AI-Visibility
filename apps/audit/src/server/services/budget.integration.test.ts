import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { auditCostRecords, auditExecutionBudgets, auditExecutionConfigs, auditProviderUsage } from "../db/schema";
import { createSubmissionInput, deleteAudit, findAuditIdByReference, getIntegrationDb } from "../testing/database";
import { consumeReservation, releaseReservation, reserveBudget } from "./budget";
import { submitAudit } from "./submission";

const db = getIntegrationDb();
const auditIds: string[] = [];

afterEach(async () => {
	for (const auditId of auditIds) await deleteAudit(db, auditId);
	auditIds.length = 0;
});

async function createLimitedFixture(remainingRequests: number) {
	const result = await submitAudit(db, createSubmissionInput());
	const auditId = await findAuditIdByReference(db, result.reference);
	auditIds.push(auditId);

	const [config] = await db
		.select({ id: auditExecutionConfigs.id })
		.from(auditExecutionConfigs)
		.where(eq(auditExecutionConfigs.auditId, auditId));

	await db
		.update(auditExecutionBudgets)
		.set({ remainingVendorRequests: remainingRequests, remainingEstimatedCostCents: 0 })
		.where(eq(auditExecutionBudgets.configId, config.id));

	return { auditId, configId: config.id };
}

describe("budget reservations", () => {
	it("reserves concurrently without overspending and records usage once consumed", async () => {
		const { auditId, configId } = await createLimitedFixture(2);
		const attempts = await Promise.allSettled(
			["operation-1", "operation-2", "operation-3"].map((key) =>
				reserveBudget(db, {
					auditId,
					configId,
					logicalOperationKey: key,
					operationType: "answer",
					provider: "stub-provider",
				}),
			),
		);

		const fulfilled = attempts.filter((attempt) => attempt.status === "fulfilled");
		const rejected = attempts.filter((attempt) => attempt.status === "rejected");
		expect(fulfilled).toHaveLength(2);
		expect(rejected).toHaveLength(1);
		expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: "budget_exhausted" });

		const [toRelease, toConsume] = fulfilled.map(
			(attempt) => (attempt as PromiseFulfilledResult<{ id: string }>).value,
		);

		expect(await releaseReservation(db, toRelease.id)).toBe(true);
		await consumeReservation(db, toConsume.id, {
			success: true,
			promptTokens: 12,
			completionTokens: 7,
			totalTokens: 19,
			httpStatus: 200,
			vendorRequestId: "stub-request",
		});

		const [budget] = await db.select().from(auditExecutionBudgets).where(eq(auditExecutionBudgets.configId, configId));
		expect(budget?.remainingVendorRequests).toBe(1);
		expect(budget?.reservedRequests).toBe(0);
		expect(budget?.consumedRequests).toBe(1);

		const usage = await db.select().from(auditProviderUsage).where(eq(auditProviderUsage.auditId, auditId));
		expect(usage).toHaveLength(1);
		expect(usage[0]?.totalTokens).toBe(19);

		const costs = await db.select().from(auditCostRecords).where(eq(auditCostRecords.auditId, auditId));
		const actualCosts = costs.filter((cost) => cost.kind === "actual");
		expect(actualCosts).toHaveLength(1);
		expect(actualCosts[0]?.actualCostCents).toBeNull();
	});

	it("rejects duplicate logical operations without changing the budget", async () => {
		const { auditId, configId } = await createLimitedFixture(2);
		const input = {
			auditId,
			configId,
			logicalOperationKey: "single-operation",
			operationType: "answer" as const,
			provider: "stub-provider",
		};

		const reservation = await reserveBudget(db, input);

		await expect(reserveBudget(db, input)).rejects.toMatchObject({ code: "reservation_conflict" });

		const [budget] = await db.select().from(auditExecutionBudgets).where(eq(auditExecutionBudgets.configId, configId));
		expect(budget?.remainingVendorRequests).toBe(1);
		expect(budget?.reservedRequests).toBe(1);
		expect(reservation.status).toBe("reserved");
	});
});
