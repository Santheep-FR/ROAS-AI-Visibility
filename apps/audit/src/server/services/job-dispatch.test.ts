import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditDb } from "../db/client";

const { executeDelegatedAuditJob, executeEmailDeliveryJob } = vi.hoisted(() => ({
	executeDelegatedAuditJob: vi.fn(async () => ({ coverage: "complete", succeeded: 1, failed: 0 })),
	executeEmailDeliveryJob: vi.fn(async () => ({ delivered: true })),
}));

vi.mock("./product-a-execution", () => ({ executeDelegatedAuditJob }));
vi.mock("../email/email-delivery", () => ({
	AUDIT_EMAIL_JOB_TYPE: "audit.email",
	executeEmailDeliveryJob,
}));

import type { ClaimedJob } from "./execution-jobs";
import { executeClaimedAuditJob } from "./job-dispatch";

const db = {} as AuditDb;

function claim(jobType: string): ClaimedJob {
	return {
		job: { id: "job-1", auditId: "audit-1", jobType } as ClaimedJob["job"],
		leaseToken: "lease-1",
	};
}

describe("executeClaimedAuditJob", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("routes email jobs to delivery without starting AI execution", async () => {
		const signal = new AbortController().signal;
		await expect(executeClaimedAuditJob(db, claim("audit.email"), { signal })).resolves.toEqual({ delivered: true });

		expect(executeEmailDeliveryJob).toHaveBeenCalledOnce();
		expect(executeEmailDeliveryJob).toHaveBeenCalledWith(db, claim("audit.email"), { signal });
		expect(executeDelegatedAuditJob).not.toHaveBeenCalled();
	});

	it("routes audit jobs to Product A delegation instead of local provider execution", async () => {
		const signal = new AbortController().signal;
		await executeClaimedAuditJob(db, claim("audit.execution"), { signal });

		expect(executeDelegatedAuditJob).toHaveBeenCalledOnce();
		expect(executeDelegatedAuditJob).toHaveBeenCalledWith(db, claim("audit.execution"), { signal });
		expect(executeEmailDeliveryJob).not.toHaveBeenCalled();
	});
});
