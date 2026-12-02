import { and, eq } from "drizzle-orm";
import { assertProductAExecutionConfigured } from "../config/product-a";
import type { AuditDb } from "../db/client";
import { auditEvents, audits } from "../db/schema";
import { AuditNotFoundError, ExecutionAuthorizationError } from "./errors";
import { assertBudgetCanCover, estimateExecution, loadExecutionConfig } from "./execution-config";
import { createExecutionJob } from "./execution-jobs";

export type PaidExecutionStart = {
	status: "queued";
	jobId: string;
};

export type PaidExecutionDependencies = {
	preflight?: () => void;
	assertSpendPolicy?: () => void;
	assertPaymentAuthorized?: (db: AuditDb, auditId: string) => Promise<void>;
};

export async function requirePaymentAuthorization(db: AuditDb, auditId: string): Promise<void> {
	const [event] = await db
		.select({ id: auditEvents.id })
		.from(auditEvents)
		.where(and(eq(auditEvents.auditId, auditId), eq(auditEvents.eventType, "payment_verified")))
		.limit(1);
	if (!event) throw new ExecutionAuthorizationError("No verified payment authorization was found.");
}

export async function startPaidExecution(
	db: AuditDb,
	input: { auditId: string },
	dependencies: PaidExecutionDependencies = {},
): Promise<PaidExecutionStart> {
	(dependencies.preflight ?? (() => assertProductAExecutionConfigured()))();
	dependencies.assertSpendPolicy?.();

	const [audit] = await db.select().from(audits).where(eq(audits.id, input.auditId)).limit(1);
	if (!audit) throw new AuditNotFoundError();
	if (audit.status !== "paid") throw new ExecutionAuthorizationError("The audit is not ready for execution.");

	await (dependencies.assertPaymentAuthorized ?? requirePaymentAuthorization)(db, input.auditId);

	const config = await loadExecutionConfig(db, input.auditId);
	const estimate = estimateExecution(config);
	await assertBudgetCanCover(db, config, estimate);

	const job = await createExecutionJob(db, {
		auditId: input.auditId,
		configId: config.configId,
		developmentAuthorized: false,
		paymentVerified: true,
		estimate,
	});

	return { status: "queued", jobId: job.id };
}
