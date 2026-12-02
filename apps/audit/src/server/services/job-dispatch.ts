import type { AuditDb } from "../db/client";
import { AUDIT_EMAIL_JOB_TYPE, executeEmailDeliveryJob } from "../email/email-delivery";
import type { ExecutionDependencies } from "./execution";
import type { ClaimedJob } from "./execution-jobs";
import { executeDelegatedAuditJob } from "./product-a-execution";

export async function executeClaimedAuditJob(
	db: AuditDb,
	claim: ClaimedJob,
	dependencies: ExecutionDependencies = {},
): Promise<unknown> {
	if (claim.job.jobType === AUDIT_EMAIL_JOB_TYPE) {
		return executeEmailDeliveryJob(db, claim, { signal: dependencies.signal });
	}
	return executeDelegatedAuditJob(db, claim, { signal: dependencies.signal });
}
