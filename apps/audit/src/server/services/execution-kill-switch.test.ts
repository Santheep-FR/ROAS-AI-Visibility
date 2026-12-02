import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditConfigError } from "../config/env";
import type { AuditDb } from "../db/client";
import { BrightDataDisabledError } from "./errors";
import { executeAuditJob } from "./execution";
import type { AuditExecutionJob, ClaimedJob } from "./execution-jobs";
import { startPaidExecution } from "./paid-execution";

afterEach(() => {
	vi.unstubAllEnvs();
});

function disabledProductA(): void {
	vi.stubEnv("AUDIT_PRODUCT_A_API_URL", "");
	vi.stubEnv("AUDIT_PRODUCT_A_SERVICE_TOKEN", "unused-test-token");
}

function disabledBrightData(): void {
	vi.stubEnv("AUDIT_BRIGHTDATA_ENABLED", "");
	vi.stubEnv("BRIGHTDATA_API_TOKEN", "unused-test-token");
}

function inertDb() {
	const select = vi.fn();
	const insert = vi.fn();
	const update = vi.fn();
	const transaction = vi.fn();
	const db = { select, insert, update, transaction } as unknown as AuditDb;
	return { db, select, insert, update, transaction };
}

describe("execution boundaries", () => {
	it("blocks paid authorization when Product A delegation is not configured", async () => {
		disabledProductA();
		const { db, select, insert, transaction } = inertDb();

		const error = await startPaidExecution(db, { auditId: "audit-1" }).catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(AuditConfigError);
		expect((error as AuditConfigError).key).toBe("AUDIT_PRODUCT_A_API_URL");
		expect(select).not.toHaveBeenCalled();
		expect(insert).not.toHaveBeenCalled();
		expect(transaction).not.toHaveBeenCalled();
	});

	it("keeps the unused local provider executor behind the Bright Data kill switch", async () => {
		disabledBrightData();
		const { db, select, insert, update, transaction } = inertDb();
		const getAdapter = vi.fn();
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1" } as AuditExecutionJob,
			leaseToken: "lease-1",
		};

		await expect(executeAuditJob(db, claim, { getAdapter })).rejects.toBeInstanceOf(BrightDataDisabledError);

		expect(select).not.toHaveBeenCalled();
		expect(insert).not.toHaveBeenCalled();
		expect(update).not.toHaveBeenCalled();
		expect(transaction).not.toHaveBeenCalled();
		expect(getAdapter).not.toHaveBeenCalled();
	});
});
