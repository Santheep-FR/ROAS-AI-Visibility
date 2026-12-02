import { and, eq } from "drizzle-orm";
import { AuditConfigError } from "../config/env";
import { getStripePaymentConfig, type StripePaymentConfig } from "../config/payment";
import type { AuditDb } from "../db/client";
import { auditEvents, auditExecutionConfigs, auditPayments, audits, auditWebhookEvents } from "../db/schema";
import { sha256Hex } from "../lib/crypto";
import { createStripeGateway, type WebhookVerifier } from "../payments/stripe";
import { markExecutionDeferred } from "./deferred-execution";
import {
	AuditDomainError,
	BrightDataDisabledError,
	InvalidPaymentSignatureError,
	PaymentConflictError,
	PaymentValidationError,
} from "./errors";
import { transitionAuditInTx } from "./lifecycle";
import { startPaidExecution } from "./paid-execution";

const PROVIDER = "stripe";

function isExecutionUnavailable(error: unknown): boolean {
	return (
		error instanceof BrightDataDisabledError ||
		(error instanceof AuditConfigError && Boolean(error.key?.startsWith("AUDIT_PRODUCT_A_")))
	);
}

function executionUnavailableReason(error: unknown): string {
	if (error instanceof BrightDataDisabledError) return error.code;
	if (error instanceof AuditConfigError) return error.key ?? error.code;
	return "execution_unavailable";
}

type WebhookAudit = {
	id: string;
	reference: string;
	status: string;
	configHash: string | null;
};

type PaymentRecord = {
	id: string;
	auditId: string;
	checkoutSessionId: string | null;
	paymentIntentId: string | null;
	amountMinorUnits: number;
	currency: string;
	configHash: string;
	freeCheckout: boolean;
	status: string;
};

type ClaimedEvent = {
	id: string;
	duplicate: boolean;
	payloadHash: string;
};

export type CompletionResult = {
	auditId: string;
	auditStatus: string;
	alreadyCompleted: boolean;
};

export type FailureResult = {
	auditId: string;
	auditStatus: string;
	changed: boolean;
};

export type PaymentWebhookStore = {
	claimEvent: (input: { eventId: string; eventType: string; payloadHash: string }) => Promise<ClaimedEvent>;
	markEventStatus: (eventId: string, status: "processed" | "failed", error?: string) => Promise<void>;
	findPaymentBySession: (sessionId: string) => Promise<PaymentRecord | null>;
	findPaymentByIntent: (paymentIntentId: string) => Promise<PaymentRecord | null>;
	findAuditByReference: (reference: string) => Promise<WebhookAudit | null>;
	findFrozenConfig: (auditId: string) => Promise<{ id: string; configHash: string; status: string } | null>;
	completePayment: (input: {
		paymentId: string;
		eventId: string;
		paymentIntentId: string | null;
		outcome: "paid" | "no_payment_required";
	}) => Promise<CompletionResult>;
	failPayment: (input: { paymentId: string; eventId: string; failureCode: string }) => Promise<FailureResult | null>;
};

export function createPaymentWebhookStore(db: AuditDb): PaymentWebhookStore {
	return {
		async claimEvent(input) {
			const [inserted] = await db
				.insert(auditWebhookEvents)
				.values({
					provider: PROVIDER,
					eventId: input.eventId,
					eventType: input.eventType,
					payloadHash: input.payloadHash,
					status: "received",
					attemptCount: 1,
				})
				.onConflictDoNothing()
				.returning({ id: auditWebhookEvents.id });

			if (inserted) {
				return { ...inserted, duplicate: false, payloadHash: input.payloadHash };
			}

			const [existing] = await db
				.select()
				.from(auditWebhookEvents)
				.where(and(eq(auditWebhookEvents.provider, PROVIDER), eq(auditWebhookEvents.eventId, input.eventId)))
				.limit(1);
			if (!existing || existing.payloadHash !== input.payloadHash) {
				throw new PaymentConflictError("The webhook event ID was reused with different content.");
			}
			if (existing.status === "processed") {
				return { id: existing.id, duplicate: true, payloadHash: existing.payloadHash };
			}

			await db
				.update(auditWebhookEvents)
				.set({
					status: "received",
					attemptCount: existing.attemptCount + 1,
					lastError: null,
				})
				.where(eq(auditWebhookEvents.id, existing.id));
			return { id: existing.id, duplicate: false, payloadHash: existing.payloadHash };
		},
		async markEventStatus(eventId, status, error) {
			await db
				.update(auditWebhookEvents)
				.set({
					status,
					lastError: error ?? null,
					processedAt: status === "processed" ? new Date() : null,
				})
				.where(eq(auditWebhookEvents.id, eventId));
		},
		async findPaymentBySession(sessionId) {
			const [payment] = await db
				.select()
				.from(auditPayments)
				.where(eq(auditPayments.checkoutSessionId, sessionId))
				.limit(1);
			return payment ?? null;
		},
		async findPaymentByIntent(paymentIntentId) {
			const [payment] = await db
				.select()
				.from(auditPayments)
				.where(eq(auditPayments.paymentIntentId, paymentIntentId))
				.limit(1);
			return payment ?? null;
		},
		async findAuditByReference(reference) {
			const [audit] = await db
				.select({
					id: audits.id,
					reference: audits.publicId,
					status: audits.status,
					configHash: audits.configHash,
				})
				.from(audits)
				.where(eq(audits.publicId, reference))
				.limit(1);
			return audit ?? null;
		},
		async findFrozenConfig(auditId) {
			const [config] = await db
				.select({
					id: auditExecutionConfigs.id,
					configHash: auditExecutionConfigs.configHash,
					status: auditExecutionConfigs.status,
				})
				.from(auditExecutionConfigs)
				.where(and(eq(auditExecutionConfigs.auditId, auditId), eq(auditExecutionConfigs.status, "frozen")))
				.limit(1);
			return config ?? null;
		},
		async completePayment(input) {
			return db.transaction(async (tx) => {
				const loadCompletion = async () => {
					const [payment] = await tx
						.select()
						.from(auditPayments)
						.where(eq(auditPayments.id, input.paymentId))
						.limit(1)
						.for("update");
					if (!payment) throw new PaymentValidationError("The checkout payment was not found.");

					const [audit] = await tx.select().from(audits).where(eq(audits.id, payment.auditId)).limit(1).for("update");
					if (!audit) throw new PaymentValidationError("The audit for this checkout was not found.");
					if (!["pending_payment", "paid", "queued", "processing", "completed"].includes(audit.status)) {
						throw new PaymentConflictError("The audit cannot be completed from its current status.");
					}
					return { payment, audit };
				};

				const markPaymentPaid = async (paymentId: string) => {
					await tx
						.update(auditPayments)
						.set({
							status: "paid",
							paidAt: new Date(),
							paymentIntentId: input.paymentIntentId,
							failureCode: null,
						})
						.where(eq(auditPayments.id, paymentId));
				};

				const ensureVerifiedEvent = async (auditId: string, paymentId: string) => {
					const [authorization] = await tx
						.select({ id: auditEvents.id })
						.from(auditEvents)
						.where(and(eq(auditEvents.auditId, auditId), eq(auditEvents.eventType, "payment_verified")))
						.limit(1);
					if (authorization) return;
					await tx.insert(auditEvents).values({
						auditId,
						eventType: "payment_verified",
						actorType: "webhook",
						actorId: input.eventId,
						payloadJson: {
							provider: PROVIDER,
							payment_id: paymentId,
							outcome: input.outcome,
						},
					});
				};

				const { payment, audit } = await loadCompletion();
				const alreadyCompleted = payment.status === "paid";
				if (!alreadyCompleted) await markPaymentPaid(payment.id);

				if (audit.status === "pending_payment") {
					await transitionAuditInTx(tx, {
						auditId: audit.id,
						to: "paid",
						actorType: "webhook",
						actorId: input.eventId,
						paymentVerified: true,
						note: `Stripe checkout ${input.outcome}`,
					});
				}

				await ensureVerifiedEvent(audit.id, payment.id);
				const [current] = await tx
					.select({ status: audits.status })
					.from(audits)
					.where(eq(audits.id, audit.id))
					.limit(1);
				return {
					auditId: audit.id,
					auditStatus: current?.status ?? audit.status,
					alreadyCompleted,
				};
			});
		},
		async failPayment(input) {
			return db.transaction(async (tx) => {
				const [payment] = await tx
					.select()
					.from(auditPayments)
					.where(eq(auditPayments.id, input.paymentId))
					.limit(1)
					.for("update");
				if (!payment) return null;

				const [audit] = await tx.select().from(audits).where(eq(audits.id, payment.auditId)).limit(1).for("update");
				if (!audit) throw new PaymentValidationError("The audit for this checkout was not found.");

				if (payment.status === "paid" || payment.status === "refunded" || audit.status !== "pending_payment") {
					return { auditId: audit.id, auditStatus: audit.status, changed: false };
				}

				await tx
					.update(auditPayments)
					.set({ status: "failed", failedAt: new Date(), failureCode: input.failureCode })
					.where(eq(auditPayments.id, payment.id));
				await transitionAuditInTx(tx, {
					auditId: audit.id,
					to: "payment_failed",
					actorType: "webhook",
					actorId: input.eventId,
					note: `Stripe checkout ${input.failureCode}`,
				});
				return { auditId: audit.id, auditStatus: "payment_failed", changed: true };
			});
		},
	};
}

export type ProcessWebhookResult = {
	status: "processed" | "duplicate" | "ignored";
	eventType: string;
	auditId?: string;
	jobId?: string;
	paymentStatus?: string;
	executionDeferred?: boolean;
};

export type ProcessWebhookDependencies = {
	config?: StripePaymentConfig;
	verifier?: WebhookVerifier;
	store?: PaymentWebhookStore;
	startExecution?: (db: AuditDb, input: { auditId: string }) => Promise<{ jobId: string }>;
	markExecutionDeferred?: typeof markExecutionDeferred;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
	return typeof value === "string" && value ? value : null;
}

function readAmount(value: unknown): number | null {
	return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function readPaymentIntentId(value: unknown): string | null {
	if (typeof value === "string" && value) return value;
	if (isRecord(value)) return readString(value.id);
	return null;
}

function requirePaymentSessionId(session: Record<string, unknown>): string {
	const sessionId = readString(session.id);
	if (!sessionId || session.mode !== "payment") {
		throw new PaymentValidationError("The checkout session is not a payment session.");
	}
	return sessionId;
}

function assertSessionMetadata(session: Record<string, unknown>, payment: PaymentRecord): string {
	const metadata = isRecord(session.metadata) ? session.metadata : {};
	const reference = readString(metadata.audit_id);
	if (!reference || reference !== readString(session.client_reference_id)) {
		throw new PaymentValidationError("The checkout audit reference does not match the session.");
	}
	if (readString(metadata.payment_id) !== payment.id || readString(metadata.config_hash) !== payment.configHash) {
		throw new PaymentValidationError("The checkout metadata does not match the payment record.");
	}
	return reference;
}

async function assertAuditConfiguration(store: PaymentWebhookStore, reference: string, payment: PaymentRecord) {
	const audit = await store.findAuditByReference(reference);
	if (!audit || audit.id !== payment.auditId || audit.configHash !== payment.configHash) {
		throw new PaymentValidationError("The audit configuration does not match the payment record.");
	}
	const frozenConfig = await store.findFrozenConfig(audit.id);
	if (frozenConfig?.status !== "frozen" || frozenConfig.configHash !== payment.configHash) {
		throw new PaymentValidationError("The frozen configuration does not match the payment record.");
	}
}

function assertAmountAndCurrency(
	session: Record<string, unknown>,
	payment: PaymentRecord,
	config: StripePaymentConfig,
) {
	const amount = readAmount(session.amount_total);
	const currency = readString(session.currency)?.toLowerCase();
	if (
		amount === null ||
		amount !== payment.amountMinorUnits ||
		amount !== config.amountMinorUnits ||
		!currency ||
		currency !== payment.currency ||
		currency !== config.currency
	) {
		throw new PaymentValidationError("The checkout amount or currency does not match the configured audit price.");
	}
}

function assertFreeCheckout(payment: PaymentRecord, config: StripePaymentConfig) {
	if (
		!config.freeCheckout ||
		!payment.freeCheckout ||
		config.amountMinorUnits !== 0 ||
		payment.amountMinorUnits !== 0 ||
		config.currency !== payment.currency
	) {
		throw new PaymentValidationError("The checkout is not configured as a zero-value free checkout.");
	}
}

async function readCompletionOutcome(
	session: Record<string, unknown>,
	payment: PaymentRecord,
	config: StripePaymentConfig,
	store: PaymentWebhookStore,
	eventId: string,
): Promise<"paid" | "no_payment_required" | null> {
	const paymentStatus = readString(session.payment_status);
	if (paymentStatus === "unpaid") {
		await store.failPayment({ paymentId: payment.id, eventId, failureCode: "payment_unpaid" });
		return null;
	}
	if (paymentStatus === "paid") {
		if (payment.freeCheckout) {
			assertFreeCheckout(payment, config);
			return "no_payment_required";
		}
		if (config.freeCheckout || config.amountMinorUnits === 0) {
			throw new PaymentValidationError("A paid checkout cannot complete as a free checkout.");
		}
		return "paid";
	}
	if (paymentStatus === "no_payment_required") {
		assertFreeCheckout(payment, config);
		return "no_payment_required";
	}
	throw new PaymentValidationError("The checkout payment status is not supported.");
}

async function handleCompletedSession(
	db: AuditDb,
	event: { id: string; object: Record<string, unknown> },
	store: PaymentWebhookStore,
	config: StripePaymentConfig,
	dependencies: ProcessWebhookDependencies,
): Promise<ProcessWebhookResult> {
	const sessionId = requirePaymentSessionId(event.object);
	const payment = await store.findPaymentBySession(sessionId);
	if (!payment) throw new PaymentValidationError("The checkout session ID is not recognized.");

	const reference = assertSessionMetadata(event.object, payment);
	await assertAuditConfiguration(store, reference, payment);
	assertAmountAndCurrency(event.object, payment, config);

	const outcome = await readCompletionOutcome(event.object, payment, config, store, event.id);
	if (!outcome) return { status: "processed", eventType: "checkout.session.completed", paymentStatus: "unpaid" };

	const completion = await store.completePayment({
		paymentId: payment.id,
		eventId: event.id,
		paymentIntentId: readPaymentIntentId(event.object.payment_intent),
		outcome,
	});

	let jobId: string | undefined;
	let executionDeferred = false;
	if (completion.auditStatus === "paid") {
		try {
			const start = await (dependencies.startExecution ?? startPaidExecution)(db, { auditId: completion.auditId });
			jobId = start.jobId;
		} catch (error) {
			if (!isExecutionUnavailable(error)) throw error;
			await (dependencies.markExecutionDeferred ?? markExecutionDeferred)(db, {
				auditId: completion.auditId,
				paymentId: payment.id,
				eventId: event.id,
				reason: executionUnavailableReason(error),
			});
			executionDeferred = true;
		}
	}

	return {
		status: "processed",
		eventType: "checkout.session.completed",
		auditId: completion.auditId,
		jobId,
		paymentStatus: outcome,
		executionDeferred,
	};
}

async function handleFailedSession(
	event: { id: string; type: string; object: Record<string, unknown> },
	store: PaymentWebhookStore,
): Promise<ProcessWebhookResult> {
	const sessionId = readString(event.object.id);
	const payment = sessionId ? await store.findPaymentBySession(sessionId) : null;
	if (!payment) return { status: "ignored", eventType: event.type };

	const result = await store.failPayment({
		paymentId: payment.id,
		eventId: event.id,
		failureCode: event.type,
	});
	return {
		status: "processed",
		eventType: event.type,
		auditId: result?.auditId,
		paymentStatus: result?.changed ? "failed" : payment.status,
	};
}

async function handleFailedIntent(
	event: { id: string; type: string; object: Record<string, unknown> },
	store: PaymentWebhookStore,
): Promise<ProcessWebhookResult> {
	const paymentIntentId = readPaymentIntentId(event.object.id);
	const payment = paymentIntentId ? await store.findPaymentByIntent(paymentIntentId) : null;
	if (!payment) return { status: "ignored", eventType: event.type };

	const result = await store.failPayment({
		paymentId: payment.id,
		eventId: event.id,
		failureCode: "payment_intent.payment_failed",
	});
	return {
		status: "processed",
		eventType: event.type,
		auditId: result?.auditId,
		paymentStatus: result?.changed ? "failed" : payment.status,
	};
}

export async function processStripeWebhook(
	db: AuditDb,
	input: { rawBody: string; signature: string },
	dependencies: ProcessWebhookDependencies = {},
): Promise<ProcessWebhookResult> {
	if (!input.signature) throw new InvalidPaymentSignatureError();

	const config = dependencies.config ?? getStripePaymentConfig();
	const verify = dependencies.verifier?.verify ?? createStripeGateway(config).verify;
	const event = verify(input.rawBody, input.signature);
	const payloadHash = sha256Hex(input.rawBody);
	const store = dependencies.store ?? createPaymentWebhookStore(db);
	const claim = await store.claimEvent({
		eventId: event.id,
		eventType: event.type,
		payloadHash,
	});
	if (claim.duplicate) return { status: "duplicate", eventType: event.type };

	try {
		let result: ProcessWebhookResult;
		if (event.type === "checkout.session.completed") {
			result = await handleCompletedSession(db, event, store, config, dependencies);
		} else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
			result = await handleFailedSession(event, store);
		} else if (event.type === "payment_intent.payment_failed") {
			result = await handleFailedIntent(event, store);
		} else {
			result = { status: "ignored", eventType: event.type };
		}

		await store.markEventStatus(claim.id, "processed");
		return result;
	} catch (error) {
		const code = error instanceof AuditDomainError ? error.code : "webhook_processing_failed";
		await store.markEventStatus(claim.id, "failed", code.slice(0, 120));
		throw error;
	}
}
