import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditConfigError } from "../config/env";
import type { AuditDb } from "../db/client";
import { auditEvents, audits } from "../db/schema";
import { assertExecutionAuthorized, authorizeDevelopmentExecution } from "./authorization";
import { ExecutionAuthorizationError } from "./errors";

const environmentKeys = ["AUDIT_ENV", "NODE_ENV", "AUDIT_DEV_EXECUTION", "AUDIT_DEV_AUTHORIZATION_TOKEN"] as const;
let originalEnvironment: Record<string, string | undefined> = {};

beforeEach(() => {
	originalEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));
});

afterEach(() => {
	for (const key of environmentKeys) {
		const value = originalEnvironment[key];
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
});

function queryResult(rows: readonly unknown[]) {
	const values = [...rows];
	return Object.assign(Promise.resolve(values), { limit: async () => values });
}

function fakeDb(
	audit: { id: string; publicId: string; status: string },
	events: readonly { eventType: string; actorId: string | null }[] = [],
): AuditDb {
	return {
		select: () => ({
			from: (table: unknown) => ({
				where: () => queryResult(table === audits ? [audit] : table === auditEvents ? events : []),
			}),
		}),
	} as unknown as AuditDb;
}

describe("execution authorization", () => {
	it("accepts a paid audit only when a verified payment event exists", async () => {
		const authorization = await assertExecutionAuthorized(
			fakeDb({ id: "audit-1", publicId: "reference-1", status: "paid" }, [
				{ eventType: "payment_verified", actorId: "webhook" },
			]),
			"audit-1",
		);

		expect(authorization.mode).toBe("payment");
	});

	it("accepts a queued free audit without any payment event", async () => {
		const authorization = await assertExecutionAuthorized(
			fakeDb({ id: "audit-1", publicId: "reference-1", status: "queued" }, [
				{ eventType: "free_execution_authorized", actorId: "submission" },
			]),
			"audit-1",
		);

		expect(authorization).toEqual({ mode: "free", actorId: "submission" });
	});

	it("blocks a queued audit without free or payment authorization", async () => {
		await expect(
			assertExecutionAuthorized(fakeDb({ id: "audit-1", publicId: "reference-1", status: "queued" }), "audit-1"),
		).rejects.toBeInstanceOf(ExecutionAuthorizationError);
	});

	it("blocks execution without a verified payment event", async () => {
		await expect(
			assertExecutionAuthorized(fakeDb({ id: "audit-1", publicId: "reference-1", status: "paid" }), "audit-1"),
		).rejects.toBeInstanceOf(ExecutionAuthorizationError);
	});

	it("blocks a stored development authorization outside the explicit development environment", async () => {
		process.env.AUDIT_ENV = "production";
		process.env.NODE_ENV = "production";
		delete process.env.AUDIT_DEV_EXECUTION;

		await expect(
			assertExecutionAuthorized(
				fakeDb({ id: "audit-1", publicId: "reference-1", status: "queued" }, [
					{ eventType: "dev_execution_authorized", actorId: "developer" },
				]),
				"audit-1",
			),
		).rejects.toBeInstanceOf(ExecutionAuthorizationError);
	});

	it("allows a stored development authorization in the explicit development environment", async () => {
		process.env.AUDIT_ENV = "development";
		process.env.NODE_ENV = "development";
		process.env.AUDIT_DEV_EXECUTION = "1";

		const authorization = await assertExecutionAuthorized(
			fakeDb({ id: "audit-1", publicId: "reference-1", status: "processing" }, [
				{ eventType: "dev_execution_authorized", actorId: "developer" },
			]),
			"audit-1",
		);
		expect(authorization.mode).toBe("development");
	});

	it("refuses to create development authorization in production", async () => {
		process.env.AUDIT_ENV = "production";
		process.env.NODE_ENV = "production";
		process.env.AUDIT_DEV_EXECUTION = "1";
		process.env.AUDIT_DEV_AUTHORIZATION_TOKEN = "production-authorization-token-1234567890";

		await expect(
			authorizeDevelopmentExecution(
				fakeDb({ id: "audit-1", publicId: "reference-1", status: "pending_payment" }),
				"reference-1",
			),
		).rejects.toBeInstanceOf(AuditConfigError);
	});
});
