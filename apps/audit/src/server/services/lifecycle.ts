import { and, eq } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import { auditEvents, audits } from "../db/schema";
import {
	type AuditActorType,
	type AuditStatus,
	assertAllowedTransition,
	FREE_EXECUTION_AUTHORIZED_EVENT,
} from "../lifecycle/rules";
import { AuditNotFoundError, InvalidTransitionError } from "./errors";

type AuditTransaction = Parameters<Parameters<AuditDb["transaction"]>[0]>[0];

export type TransitionInput = {
	auditId?: string;
	reference?: string;
	to: AuditStatus;
	actorType: AuditActorType;
	actorId?: string;
	note?: string;
	developmentAuthorized?: boolean;
	paymentVerified?: boolean;
	freeAuthorized?: boolean;
};

export async function transitionAuditInTx(tx: AuditTransaction, input: TransitionInput) {
	const { auditId, reference } = input;
	if (!auditId && !reference) throw new AuditNotFoundError();
	const condition = auditId ? eq(audits.id, auditId) : eq(audits.publicId, reference as string);

	const [audit] = await tx.select().from(audits).where(condition).limit(1).for("update");
	if (!audit) throw new AuditNotFoundError();

	if (input.to === "pending_payment" || input.to === "paid") {
		const [freeAuthorization] = await tx
			.select({ id: auditEvents.id })
			.from(auditEvents)
			.where(and(eq(auditEvents.auditId, audit.id), eq(auditEvents.eventType, FREE_EXECUTION_AUTHORIZED_EVENT)))
			.limit(1);
		if (freeAuthorization) throw new InvalidTransitionError(audit.status, input.to);
	}

	assertAllowedTransition({
		from: audit.status,
		to: input.to,
		actorType: input.actorType,
		hasFrozenConfig: Boolean(audit.configHash),
		hasVerifiedPayment: Boolean(input.paymentVerified),
		developmentAuthorized: input.developmentAuthorized,
		freeAuthorized: input.freeAuthorized,
	});

	const [updated] = await tx
		.update(audits)
		.set({ status: input.to, version: audit.version + 1 })
		.where(and(eq(audits.id, audit.id), eq(audits.version, audit.version)))
		.returning();

	if (!updated) throw new InvalidTransitionError(audit.status, input.to);

	await tx.insert(auditEvents).values({
		auditId: audit.id,
		eventType: "status_transition",
		actorType: input.actorType,
		actorId: input.actorId ?? null,
		fromStatus: audit.status,
		toStatus: input.to,
		payloadJson: input.note ? { note: input.note } : {},
	});

	return updated;
}

export async function transitionAudit(db: AuditDb, input: TransitionInput) {
	return db.transaction((tx) => transitionAuditInTx(tx, input));
}
