import { requireOperatorAuthorizationToken } from "../config/operator";
import { assertProductAExecutionConfigured } from "../config/product-a";
import type { AuditDb } from "../db/client";
import { safeEqualSecrets } from "../lib/crypto";
import { findDeferredAudit, markDeferredExecutionResumed } from "./deferred-execution";
import { ExecutionAuthorizationError } from "./errors";
import { assertBudgetCanCover, estimateExecution, loadExecutionConfig } from "./execution-config";
import { createExecutionJob } from "./execution-jobs";
import { requirePaymentAuthorization } from "./paid-execution";

export type ResumeDeferredExecutionInput = {
	reference: string;
	authorizationToken: string;
};

export type ResumeDeferredExecutionResult = {
	reference: string;
	status: "queued";
	jobId: string;
	alreadyQueued: boolean;
};

export type ResumeDeferredExecutionDependencies = {
	requireAuthorizationToken?: () => string;
	assertPreflight?: () => void;
	assertSpendPolicy?: () => void;
	findDeferredAudit?: typeof findDeferredAudit;
	requirePaymentAuthorization?: typeof requirePaymentAuthorization;
	loadExecutionConfig?: typeof loadExecutionConfig;
	estimateExecution?: typeof estimateExecution;
	assertBudgetCanCover?: typeof assertBudgetCanCover;
	createExecutionJob?: typeof createExecutionJob;
	markResumed?: typeof markDeferredExecutionResumed;
};

export async function resumeDeferredExecution(
	db: AuditDb,
	input: ResumeDeferredExecutionInput,
	dependencies: ResumeDeferredExecutionDependencies = {},
): Promise<ResumeDeferredExecutionResult> {
	const configuredToken = (dependencies.requireAuthorizationToken ?? requireOperatorAuthorizationToken)();
	if (!safeEqualSecrets(input.authorizationToken, configuredToken)) {
		throw new ExecutionAuthorizationError("The operator authorization token is invalid.");
	}

	(dependencies.assertPreflight ?? (() => assertProductAExecutionConfigured()))();
	dependencies.assertSpendPolicy?.();

	const deferred = await (dependencies.findDeferredAudit ?? findDeferredAudit)(db, input.reference);
	if (!deferred) throw new ExecutionAuthorizationError("No deferred execution is available for this audit.");

	if (deferred.jobId) {
		await (dependencies.markResumed ?? markDeferredExecutionResumed)(db, {
			auditId: deferred.id,
			jobId: deferred.jobId,
		});
		return { reference: input.reference, status: "queued", jobId: deferred.jobId, alreadyQueued: true };
	}

	await (dependencies.requirePaymentAuthorization ?? requirePaymentAuthorization)(db, deferred.id);
	const config = await (dependencies.loadExecutionConfig ?? loadExecutionConfig)(db, deferred.id);
	const estimate = (dependencies.estimateExecution ?? estimateExecution)(config);
	await (dependencies.assertBudgetCanCover ?? assertBudgetCanCover)(db, config, estimate);
	const job = await (dependencies.createExecutionJob ?? createExecutionJob)(db, {
		auditId: deferred.id,
		configId: config.configId,
		developmentAuthorized: false,
		paymentVerified: true,
		estimate,
	});
	await (dependencies.markResumed ?? markDeferredExecutionResumed)(db, { auditId: deferred.id, jobId: job.id });

	return { reference: input.reference, status: "queued", jobId: job.id, alreadyQueued: false };
}
