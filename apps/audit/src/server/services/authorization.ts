import { and, eq } from "drizzle-orm";
import {
	DEV_EXECUTION_ACTOR,
	isDevelopmentExecutionEnabled,
	requireDevelopmentAuthorizationToken,
} from "../config/development";
import type { AuditDb } from "../db/client";
import { auditEvents, audits } from "../db/schema";
import { sha256Key } from "../lib/crypto";
import { FREE_EXECUTION_AUTHORIZED_EVENT } from "../lifecycle/rules";
import { AuditNotFoundError, ExecutionAuthorizationError } from "./errors";
import { transitionAudit } from "./lifecycle";

export type ExecutionAuthorization = {
	mode: "payment" | "development" | "free";
	actorId: string;
};

export const DEV_EXECUTION_AUTHORIZED_EVENT = "dev_execution_authorized";
export const PAYMENT_VERIFIED_EVENT = "payment_verified";
export { FREE_EXECUTION_AUTHORIZED_EVENT };

export async function authorizeDevelopmentExecution(db: AuditDb, reference: string): Promise<ExecutionAuthorization> {
	const token = requireDevelopmentAuthorizationToken();
	const actorId = sha256Key(`dev:${token}`);

	const [audit] = await db.select().from(audits).where(eq(audits.publicId, reference)).limit(1);
	if (!audit) throw new AuditNotFoundError();

	const [freeAuthorization] = await db
		.select({ id: auditEvents.id })
		.from(auditEvents)
		.where(and(eq(auditEvents.auditId, audit.id), eq(auditEvents.eventType, FREE_EXECUTION_AUTHORIZED_EVENT)))
		.limit(1);

	if (audit.status !== "paid" && !(audit.status === "queued" && freeAuthorization)) {
		await transitionAudit(db, {
			reference,
			to: "paid",
			actorType: DEV_EXECUTION_ACTOR,
			actorId,
			developmentAuthorized: true,
			note: "Explicit development execution authorization",
		});
	}

	const [existing] = await db
		.select({ id: auditEvents.id })
		.from(auditEvents)
		.where(and(eq(auditEvents.auditId, audit.id), eq(auditEvents.eventType, DEV_EXECUTION_AUTHORIZED_EVENT)))
		.limit(1);

	if (!existing) {
		await db.insert(auditEvents).values({
			auditId: audit.id,
			eventType: DEV_EXECUTION_AUTHORIZED_EVENT,
			actorType: DEV_EXECUTION_ACTOR,
			actorId,
			payloadJson: { environment: "development", payment: "not_collected" },
		});
	}

	return { mode: "development", actorId };
}

export async function assertExecutionAuthorized(db: AuditDb, auditId: string): Promise<ExecutionAuthorization> {
	const [audit] = await db.select().from(audits).where(eq(audits.id, auditId)).limit(1);
	if (!audit) throw new AuditNotFoundError();
	if (!["paid", "queued", "processing"].includes(audit.status)) throw new ExecutionAuthorizationError();

	const events = await db
		.select({ eventType: auditEvents.eventType, actorId: auditEvents.actorId })
		.from(auditEvents)
		.where(eq(auditEvents.auditId, auditId));

	const devEvent = events.find((event) => event.eventType === DEV_EXECUTION_AUTHORIZED_EVENT);
	if (devEvent) {
		if (!isDevelopmentExecutionEnabled()) {
			throw new ExecutionAuthorizationError("Development authorization is unavailable in this environment.");
		}
		return { mode: "development", actorId: devEvent.actorId ?? "unknown" };
	}

	const freeEvent = events.find((event) => event.eventType === FREE_EXECUTION_AUTHORIZED_EVENT);
	if (freeEvent) return { mode: "free", actorId: freeEvent.actorId ?? "system" };

	const paymentEvent = events.find((event) => event.eventType === PAYMENT_VERIFIED_EVENT);
	if (!paymentEvent) throw new ExecutionAuthorizationError("No verified payment authorization was found.");
	return { mode: "payment", actorId: paymentEvent.actorId ?? "webhook" };
}
