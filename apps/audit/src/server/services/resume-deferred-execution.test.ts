import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditConfigError } from "../config/env";
import type { AuditDb } from "../db/client";
import type { assertBudgetCanCover, estimateExecution, loadExecutionConfig } from "./execution-config";
import type { createExecutionJob } from "./execution-jobs";
import type { requirePaymentAuthorization } from "./paid-execution";
import { resumeDeferredExecution } from "./resume-deferred-execution";

const db = {} as AuditDb;
const auditId = "audit-1";
const reference = "reference-1";
const operatorToken = "operator-authorization-token-1234567890";

function enabledEnvironment(): void {
	vi.stubEnv("AUDIT_PRODUCT_A_API_URL", "http://product-a:3000");
	vi.stubEnv("AUDIT_PRODUCT_A_SERVICE_TOKEN", "test-service-token");
}

function baseDependencies() {
	return {
		requireAuthorizationToken: () => operatorToken,
		loadExecutionConfig: vi.fn(async () => ({
			auditId,
			configId: "config-1",
		})) as unknown as typeof loadExecutionConfig,
		estimateExecution: vi.fn(() => ({ answerOperations: 1 })) as unknown as typeof estimateExecution,
		assertBudgetCanCover: vi.fn(async () => undefined) as unknown as typeof assertBudgetCanCover,
		createExecutionJob: vi.fn(async () => ({ id: "job-1" })) as unknown as typeof createExecutionJob,
		requirePaymentAuthorization: vi.fn(async () => undefined) as unknown as typeof requirePaymentAuthorization,
	};
}

describe("resumeDeferredExecution", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("resumes a deferred audit through existing authorization and budget controls", async () => {
		enabledEnvironment();
		const dependencies = baseDependencies();
		const findDeferredAudit = vi.fn(async () => ({ id: auditId, reference, status: "paid", jobId: null }));
		const markResumed = vi.fn(async () => undefined);

		const result = await resumeDeferredExecution(
			db,
			{ reference, authorizationToken: operatorToken },
			{
				...dependencies,
				findDeferredAudit,
				markResumed,
			},
		);

		expect(result).toEqual({ reference, status: "queued", jobId: "job-1", alreadyQueued: false });
		expect(dependencies.requirePaymentAuthorization).toHaveBeenCalledWith(db, auditId);
		expect(dependencies.assertBudgetCanCover).toHaveBeenCalledOnce();
		expect(dependencies.createExecutionJob).toHaveBeenCalledWith(
			db,
			expect.objectContaining({ auditId, developmentAuthorized: false, paymentVerified: true }),
		);
		expect(markResumed).toHaveBeenCalledWith(db, { auditId, jobId: "job-1" });
	});

	it("cannot bypass Product A preflight", async () => {
		vi.stubEnv("AUDIT_PRODUCT_A_API_URL", "");
		vi.stubEnv("AUDIT_PRODUCT_A_SERVICE_TOKEN", "");
		const dependencies = baseDependencies();
		const findDeferredAudit = vi.fn(async () => ({ id: auditId, reference, status: "paid", jobId: null }));

		const error = await resumeDeferredExecution(
			db,
			{ reference, authorizationToken: operatorToken },
			{ ...dependencies, findDeferredAudit },
		).catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(AuditConfigError);
		expect((error as AuditConfigError).key).toBe("AUDIT_PRODUCT_A_API_URL");
		expect(findDeferredAudit).not.toHaveBeenCalled();
		expect(dependencies.createExecutionJob).not.toHaveBeenCalled();
	});

	it("reuses the existing job on repeated resume requests", async () => {
		enabledEnvironment();
		const dependencies = baseDependencies();
		const findDeferredAudit = vi.fn(async () => ({ id: auditId, reference, status: "queued", jobId: "job-1" }));
		const markResumed = vi.fn(async () => undefined);
		const input = { reference, authorizationToken: operatorToken };

		const first = await resumeDeferredExecution(db, input, { ...dependencies, findDeferredAudit, markResumed });
		const second = await resumeDeferredExecution(db, input, { ...dependencies, findDeferredAudit, markResumed });

		expect(first).toEqual({ reference, status: "queued", jobId: "job-1", alreadyQueued: true });
		expect(second).toEqual(first);
		expect(dependencies.createExecutionJob).not.toHaveBeenCalled();
		expect(markResumed).toHaveBeenCalledTimes(2);
	});

	it("rejects an invalid operator authorization token before preflight", async () => {
		enabledEnvironment();
		const dependencies = baseDependencies();
		const findDeferredAudit = vi.fn(async () => ({ id: auditId, reference, status: "paid", jobId: null }));

		const error = await resumeDeferredExecution(
			db,
			{ reference, authorizationToken: "wrong-authorization-token-1234567890" },
			{ ...dependencies, findDeferredAudit },
		).catch((caught: unknown) => caught);

		expect((error as { code?: string }).code).toBe("execution_unauthorized");
		expect(findDeferredAudit).not.toHaveBeenCalled();
	});
});
