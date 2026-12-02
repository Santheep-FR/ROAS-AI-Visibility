import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { auditEvents, auditExecutionJobs, auditPayments, audits } from "../db/schema";
import { FREE_EXECUTION_AUTHORIZED_EVENT } from "../lifecycle/rules";
import { createSubmissionInput, deleteAudit, findAuditIdByReference, getIntegrationDb } from "../testing/database";
import { transitionAudit } from "./lifecycle";
import { submitAudit } from "./submission";

const db = getIntegrationDb();
const auditIds: string[] = [];

afterEach(async () => {
	for (const auditId of auditIds) await deleteAudit(db, auditId);
	auditIds.length = 0;
});

describe("audit lifecycle service", () => {
	it("queues a free audit without creating a payment", async () => {
		const result = await submitAudit(db, createSubmissionInput());
		const auditId = await findAuditIdByReference(db, result.reference);
		auditIds.push(auditId);

		const [audit] = await db.select().from(audits).where(eq(audits.id, auditId));
		const jobs = await db.select().from(auditExecutionJobs).where(eq(auditExecutionJobs.auditId, auditId));
		const payments = await db.select().from(auditPayments).where(eq(auditPayments.auditId, auditId));
		const events = await db.select().from(auditEvents).where(eq(auditEvents.auditId, auditId));

		expect(result.status).toBe("queued");
		expect(audit?.status).toBe("queued");
		expect(jobs).toHaveLength(1);
		expect(jobs[0]?.status).toBe("queued");
		expect(payments).toHaveLength(0);
		expect(events.some((event) => event.eventType === FREE_EXECUTION_AUTHORIZED_EVENT)).toBe(true);
		expect(events.some((event) => event.eventType === "payment_verified")).toBe(false);
	});

	it("blocks paid and pending-payment transitions for free audits", async () => {
		const result = await submitAudit(db, createSubmissionInput());
		const auditId = await findAuditIdByReference(db, result.reference);
		auditIds.push(auditId);

		await expect(
			transitionAudit(db, { reference: result.reference, to: "pending_payment", actorType: "system" }),
		).rejects.toMatchObject({ code: "invalid_transition" });
		await expect(
			transitionAudit(db, { reference: result.reference, to: "paid", actorType: "webhook" }),
		).rejects.toMatchObject({ code: "invalid_transition" });

		const [audit] = await db.select().from(audits).where(eq(audits.id, auditId));
		expect(audit?.status).toBe("queued");
	});

	it("applies allowed transitions and records status events", async () => {
		const result = await submitAudit(db, createSubmissionInput());
		const auditId = await findAuditIdByReference(db, result.reference);
		auditIds.push(auditId);

		await transitionAudit(db, {
			reference: result.reference,
			to: "processing",
			actorType: "worker",
			note: "execution started",
		});

		const [updated] = await db.select().from(audits).where(eq(audits.id, auditId));
		expect(updated?.status).toBe("processing");

		await expect(
			transitionAudit(db, { reference: result.reference, to: "completed", actorType: "worker" }),
		).resolves.toMatchObject({ status: "completed" });

		const events = await db.select().from(auditEvents).where(eq(auditEvents.auditId, auditId));
		expect(events.some((event) => event.eventType === "status_transition" && event.toStatus === "processing")).toBe(
			true,
		);
	});
});
