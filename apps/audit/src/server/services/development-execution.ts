import { eq } from "drizzle-orm";
import { requireDevelopmentAuthorizationToken } from "../config/development";
import type { AuditDb } from "../db/client";
import { audits } from "../db/schema";
import { safeEqualSecrets } from "../lib/crypto";
import { redeemAccessToken } from "./access";
import { authorizeDevelopmentExecution } from "./authorization";
import { AuditNotFoundError, ExecutionAuthorizationError } from "./errors";
import { assertBudgetCanCover, estimateExecution, loadExecutionConfig } from "./execution-config";
import { createExecutionJob } from "./execution-jobs";

export type StartDevelopmentExecutionInput = {
	accessToken: string;
	authorizationToken: string;
};

export type DevelopmentExecutionStart = {
	reference: string;
	status: "queued";
	jobId: string;
	mode: "development";
};

export async function startDevelopmentExecution(
	db: AuditDb,
	input: StartDevelopmentExecutionInput,
): Promise<DevelopmentExecutionStart> {
	const configuredToken = requireDevelopmentAuthorizationToken();
	if (!safeEqualSecrets(input.authorizationToken, configuredToken)) {
		throw new ExecutionAuthorizationError("The development authorization token is invalid.");
	}

	const detail = await redeemAccessToken(db, input.accessToken);
	await authorizeDevelopmentExecution(db, detail.reference);

	const [audit] = await db.select({ id: audits.id }).from(audits).where(eq(audits.publicId, detail.reference)).limit(1);
	if (!audit) throw new AuditNotFoundError();

	const config = await loadExecutionConfig(db, audit.id);
	const estimate = estimateExecution(config);
	await assertBudgetCanCover(db, config, estimate);

	const job = await createExecutionJob(db, {
		auditId: audit.id,
		configId: config.configId,
		developmentAuthorized: true,
		estimate,
	});

	return { reference: detail.reference, status: "queued", jobId: job.id, mode: "development" };
}
