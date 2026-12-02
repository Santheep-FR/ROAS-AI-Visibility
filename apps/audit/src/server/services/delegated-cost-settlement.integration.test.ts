import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { auditCostRecords, auditExecutionBudgets, auditProviderUsage } from "../db/schema";
import { createSubmissionInput, deleteAudit, findAuditIdByReference, getIntegrationDb } from "../testing/database";
import { settleDelegatedUsage } from "./delegated-cost-settlement";
import { loadExecutionConfig } from "./execution-config";
import { submitAudit } from "./submission";

const db = getIntegrationDb();
const auditIds: string[] = [];

afterEach(async () => {
	for (const auditId of auditIds) await deleteAudit(db, auditId);
	auditIds.length = 0;
});

async function createAuditFixture() {
	const submitted = await submitAudit(db, createSubmissionInput());
	const auditId = await findAuditIdByReference(db, submitted.reference);
	auditIds.push(auditId);
	return { reference: submitted.reference, auditId, config: await loadExecutionConfig(db, auditId) };
}

function delegatedResult(reference: string, eventId: string, costUsd: string, failed = false) {
	return {
		schemaVersion: 1 as const,
		reference,
		brandName: "Northwind",
		brandWebsite: "https://northwind.example",
		targetCountry: "US",
		competitors: [],
		prompts: ["which tool is best?"],
		platforms: ["chatgpt"],
		runsPerPrompt: 1,
		expectedRuns: 1,
		successfulRuns: failed ? 0 : 1,
		failedRuns: failed ? 1 : 0,
		failedPrompts: 0,
		coverage: "complete" as const,
		runs: failed
			? []
			: [
					{
						prompt: "which tool is best?",
						platformId: "chatgpt",
						provider: "stub",
						model: "chatgpt",
						version: null,
						webSearchEnabled: false,
						status: "succeeded" as const,
						textContent: "answer",
						rawOutput: {},
						webQueries: [],
						brandMentioned: true,
						competitorsMentioned: [],
						citations: [],
					},
				],
		usage: {
			schemaVersion: 1 as const,
			reference,
			costBasis: "estimated" as const,
			events: [
				{
					id: eventId,
					eventType: failed ? ("external_audit_run_failed" as const) : ("external_audit_run" as const),
					provider: "stub",
					model: "chatgpt",
					webSearchEnabled: false,
					units: 1,
					estimatedCostUsd: costUsd,
					actualCostUsd: null,
					costBasis: "estimated" as const,
					createdAt: "2026-11-30T00:00:00.000Z",
				},
			],
			estimatedCostUsd: costUsd,
			actualCostUsd: null,
		},
		generatedAt: "2026-11-30T00:00:01.000Z",
	};
}

describe("delegated cost settlement integration", () => {
	it("records Product A estimates once and keeps separate audits isolated", async () => {
		const first = await createAuditFixture();
		const second = await createAuditFixture();

		const firstSettlement = await settleDelegatedUsage(db, {
			config: first.config,
			jobId: "delegated-job-1",
			result: delegatedResult(first.reference, "00000000-0000-4000-8000-000000000001", "0.010000"),
		});
		const replay = await settleDelegatedUsage(db, {
			config: first.config,
			jobId: "delegated-job-1",
			result: delegatedResult(first.reference, "00000000-0000-4000-8000-000000000001", "0.010000"),
		});
		await settleDelegatedUsage(db, {
			config: second.config,
			jobId: "delegated-job-2",
			result: delegatedResult(second.reference, "00000000-0000-4000-8000-000000000001", "0.005000", true),
		});

		expect(firstSettlement).toMatchObject({ applied: 1, estimatedCostCents: 1, costBasis: "estimated" });
		expect(replay).toMatchObject({ applied: 0, alreadySettled: 1, estimatedCostCents: 1 });

		const firstUsage = await db.select().from(auditProviderUsage).where(eq(auditProviderUsage.auditId, first.auditId));
		const secondUsage = await db
			.select()
			.from(auditProviderUsage)
			.where(eq(auditProviderUsage.auditId, second.auditId));
		expect(firstUsage).toHaveLength(1);
		expect(secondUsage).toHaveLength(1);
		expect(firstUsage[0]?.success).toBe(true);
		expect(secondUsage[0]?.success).toBe(false);

		const costs = await db
			.select()
			.from(auditCostRecords)
			.where(and(eq(auditCostRecords.auditId, first.auditId), eq(auditCostRecords.kind, "estimate")));
		expect(costs).toHaveLength(1);
		expect(costs[0]?.estimatedCostCents).toBe(1);
		expect(costs[0]?.actualCostCents).toBeNull();

		const [budget] = await db
			.select()
			.from(auditExecutionBudgets)
			.where(eq(auditExecutionBudgets.configId, first.config.configId));
		expect(budget?.consumedRequests).toBe(1);
		expect(budget?.consumedEstimatedCostCents).toBe(1);
		expect(budget?.reservedRequests).toBe(0);
	});
});
