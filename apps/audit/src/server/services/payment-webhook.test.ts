import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuditConfigError } from "../config/env";
import type { StripePaymentConfig } from "../config/payment";
import type { AuditDb } from "../db/client";
import type { VerifiedWebhookEvent } from "../payments/stripe";
import { InvalidPaymentSignatureError, PaymentValidationError } from "./errors";
import { type PaymentWebhookStore, processStripeWebhook } from "./payment-webhook";

const db = {} as AuditDb;
const paymentId = "payment-1";
const auditId = "audit-1";
const reference = "reference-1";
const configHash = "config-hash-1";
const sessionId = "cs_test_1";

const freeConfig: StripePaymentConfig = {
	secretKey: "sk_test_123",
	webhookSecret: "whsec_123",
	appBaseUrl: "https://audit.example.com",
	currency: "inr",
	amountMinorUnits: 0,
	freeCheckout: true,
	webhookToleranceSeconds: 300,
	checkoutTtlMs: 1_800_000,
};

function paidConfig(): StripePaymentConfig {
	return { ...freeConfig, amountMinorUnits: 49900, freeCheckout: false };
}

type State = {
	auditStatus: string;
	paymentStatus: string;
	eventStatuses: Map<string, string>;
	completedCalls: number;
	failedCalls: number;
};

function makeStore(state: State, checkoutConfig = freeConfig): PaymentWebhookStore {
	const payment = {
		id: paymentId,
		auditId,
		checkoutSessionId: sessionId,
		paymentIntentId: "pi_test_1" as string | null,
		amountMinorUnits: checkoutConfig.amountMinorUnits,
		currency: checkoutConfig.currency,
		configHash,
		freeCheckout: checkoutConfig.freeCheckout,
		status: "checkout",
	};

	return {
		claimEvent: vi.fn(async (input) => {
			const existing = state.eventStatuses.get(input.eventId);
			return { id: input.eventId, duplicate: existing === "processed", payloadHash: input.payloadHash };
		}),
		markEventStatus: vi.fn(async (eventId, status) => {
			state.eventStatuses.set(eventId, status);
		}),
		findPaymentBySession: vi.fn(async (id) => (id === sessionId ? payment : null)),
		findPaymentByIntent: vi.fn(async (id) => (payment.paymentIntentId === id ? payment : null)),
		findAuditByReference: vi.fn(async (value) =>
			value === reference ? { id: auditId, reference, status: state.auditStatus, configHash } : null,
		),
		findFrozenConfig: vi.fn(async (id) => (id === auditId ? { id: "config-1", configHash, status: "frozen" } : null)),
		completePayment: vi.fn(async () => {
			state.completedCalls += 1;
			payment.status = "paid";
			if (state.auditStatus === "pending_payment") state.auditStatus = "paid";
			return { auditId, auditStatus: state.auditStatus, alreadyCompleted: false };
		}),
		failPayment: vi.fn(async () => {
			state.failedCalls += 1;
			payment.status = "failed";
			if (state.auditStatus === "pending_payment") state.auditStatus = "payment_failed";
			return { auditId, auditStatus: state.auditStatus, changed: true };
		}),
	};
}

function state(): State {
	return {
		auditStatus: "pending_payment",
		paymentStatus: "checkout",
		eventStatuses: new Map(),
		completedCalls: 0,
		failedCalls: 0,
	};
}

function completedEvent(overrides: Record<string, unknown> = {}, id = "evt_completed_1"): VerifiedWebhookEvent {
	const { id: overriddenId, ...objectOverrides } = overrides as { id?: string } & Record<string, unknown>;
	return {
		id: overriddenId ?? id,
		type: "checkout.session.completed",
		object: {
			id: sessionId,
			object: "checkout.session",
			mode: "payment",
			payment_status: "no_payment_required",
			amount_total: 0,
			currency: "inr",
			client_reference_id: reference,
			metadata: { audit_id: reference, payment_id: paymentId, config_hash: configHash },
			payment_intent: null,
			...objectOverrides,
		},
	};
}

function deps(event: VerifiedWebhookEvent, store: PaymentWebhookStore, config = freeConfig) {
	const startExecution = vi.fn(async () => ({ jobId: "job-1" }));
	const markExecutionDeferred = vi.fn(async () => undefined);
	return {
		config,
		verifier: { verify: vi.fn(() => event) },
		store,
		startExecution,
		markExecutionDeferred,
	};
}

describe("processStripeWebhook", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("completes a signed zero-value checkout only through the explicit test-only switch", async () => {
		const current = state();
		const store = makeStore(current);
		const dependencies = deps(completedEvent(), store);

		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies);

		expect(result).toMatchObject({ status: "processed", paymentStatus: "no_payment_required", jobId: "job-1" });
		expect(current.auditStatus).toBe("paid");
		expect(dependencies.startExecution).toHaveBeenCalledOnce();
		expect(store.markEventStatus).toHaveBeenCalledWith("evt_completed_1", "processed");
	});

	it("accepts a zero-value checkout that Stripe reports as paid", async () => {
		const current = state();
		const store = makeStore(current);
		const dependencies = deps(completedEvent({ payment_status: "paid" }), store);

		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies);

		expect(result).toMatchObject({ status: "processed", paymentStatus: "no_payment_required", jobId: "job-1" });
		expect(current.auditStatus).toBe("paid");
		expect(store.completePayment).toHaveBeenCalledOnce();
		expect(store.markEventStatus).toHaveBeenCalledWith("evt_completed_1", "processed");
	});

	it("rejects a paid zero-value event with tampered metadata", async () => {
		const current = state();
		const store = makeStore(current);
		const dependencies = deps(
			completedEvent({
				payment_status: "paid",
				metadata: { audit_id: reference, payment_id: paymentId, config_hash: "tampered" },
			}),
			store,
		);

		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies)).rejects.toBeInstanceOf(
			PaymentValidationError,
		);
		expect(store.completePayment).not.toHaveBeenCalled();
		expect(current.auditStatus).toBe("pending_payment");
	});

	it("defers a zero-value checkout that Stripe reports as paid when Product A is not configured", async () => {
		const current = state();
		const store = makeStore(current);
		const dependencies = deps(completedEvent({ payment_status: "paid" }), store);
		dependencies.startExecution.mockRejectedValueOnce(
			new AuditConfigError("Product A delegation is not configured.", "AUDIT_PRODUCT_A_API_URL"),
		);

		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies);

		expect(result).toMatchObject({
			status: "processed",
			paymentStatus: "no_payment_required",
			executionDeferred: true,
		});
		expect(result.jobId).toBeUndefined();
		expect(dependencies.markExecutionDeferred).toHaveBeenCalledOnce();
	});

	it("records a zero-value payment and defers execution when Product A is not configured", async () => {
		const current = state();
		const store = makeStore(current);
		const dependencies = deps(completedEvent(), store);
		dependencies.startExecution.mockRejectedValueOnce(
			new AuditConfigError("Product A delegation is not configured.", "AUDIT_PRODUCT_A_API_URL"),
		);

		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies);

		expect(result).toMatchObject({
			status: "processed",
			paymentStatus: "no_payment_required",
			executionDeferred: true,
		});
		expect(result.jobId).toBeUndefined();
		expect(current.auditStatus).toBe("paid");
		expect(store.completePayment).toHaveBeenCalledOnce();
		expect(store.markEventStatus).toHaveBeenCalledWith("evt_completed_1", "processed");
		expect(dependencies.markExecutionDeferred).toHaveBeenCalledWith(db, {
			auditId,
			paymentId,
			eventId: "evt_completed_1",
			reason: "AUDIT_PRODUCT_A_API_URL",
		});
	});

	it("does not record payment again when a deferred webhook is redelivered", async () => {
		const current = state();
		const store = makeStore(current);
		const first = deps(completedEvent(), store);
		first.startExecution.mockRejectedValueOnce(
			new AuditConfigError("Product A delegation is not configured.", "AUDIT_PRODUCT_A_API_URL"),
		);

		await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, first);

		const second = deps(completedEvent(), store);
		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, second);

		expect(result.status).toBe("duplicate");
		expect(store.completePayment).toHaveBeenCalledOnce();
		expect(store.markEventStatus).toHaveBeenCalledOnce();
		expect(first.markExecutionDeferred).toHaveBeenCalledOnce();
		expect(second.markExecutionDeferred).not.toHaveBeenCalled();
		expect(second.startExecution).not.toHaveBeenCalled();
	});

	it("completes a non-zero paid checkout", async () => {
		const checkoutConfig = paidConfig();
		const current = state();
		const store = makeStore(current, checkoutConfig);
		const event = completedEvent({
			payment_status: "paid",
			amount_total: 49900,
			payment_intent: "pi_test_1",
		});
		const dependencies = deps(event, store, checkoutConfig);

		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies);

		expect(result).toMatchObject({ status: "processed", paymentStatus: "paid" });
		expect(current.auditStatus).toBe("paid");
	});

	it("rejects an invalid signature before recording or processing the event", async () => {
		const current = state();
		const store = makeStore(current);
		const dependencies = deps(completedEvent(), store);
		dependencies.verifier.verify.mockImplementation(() => {
			throw new InvalidPaymentSignatureError();
		});

		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "bad" }, dependencies)).rejects.toBeInstanceOf(
			InvalidPaymentSignatureError,
		);
		expect(store.claimEvent).not.toHaveBeenCalled();
		expect(current.auditStatus).toBe("pending_payment");
	});

	it("acknowledges a duplicate event without completing or queueing again", async () => {
		const current = state();
		current.eventStatuses.set("evt_completed_1", "processed");
		const store = makeStore(current);
		const dependencies = deps(completedEvent(), store);

		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies);

		expect(result.status).toBe("duplicate");
		expect(current.completedCalls).toBe(0);
		expect(dependencies.startExecution).not.toHaveBeenCalled();
	});

	it("rejects an incorrect amount or currency", async () => {
		const current = state();
		const store = makeStore(current);
		const dependencies = deps(completedEvent({ amount_total: 100 }), store);

		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies)).rejects.toBeInstanceOf(
			PaymentValidationError,
		);
		expect(current.auditStatus).toBe("pending_payment");
		expect(dependencies.startExecution).not.toHaveBeenCalled();
		expect(store.markEventStatus).toHaveBeenCalledWith("evt_completed_1", "failed", "payment_validation_failed");

		const currencyStore = makeStore(state());
		const currencyDeps = deps(completedEvent({ currency: "usd" }), currencyStore);
		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, currencyDeps)).rejects.toBeInstanceOf(
			PaymentValidationError,
		);
	});

	it("rejects zero-value completion when the free-checkout switch is disabled", async () => {
		const current = state();
		const store = makeStore(current);
		const dependencies = deps(completedEvent(), store, { ...freeConfig, freeCheckout: false });

		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies)).rejects.toBeInstanceOf(
			PaymentValidationError,
		);
		expect(current.auditStatus).toBe("pending_payment");
	});

	it("rejects a paid zero-value event when the free-checkout switch is disabled", async () => {
		const current = state();
		const store = makeStore(current);
		const dependencies = deps(completedEvent({ payment_status: "paid" }), store, {
			...freeConfig,
			freeCheckout: false,
		});

		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies)).rejects.toBeInstanceOf(
			PaymentValidationError,
		);
		expect(store.completePayment).not.toHaveBeenCalled();
	});

	it("rejects zero-value completion when the stored payment is not marked free", async () => {
		const current = state();
		const store = makeStore(current, { ...freeConfig, freeCheckout: false });
		const dependencies = deps(completedEvent(), store);

		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies)).rejects.toBeInstanceOf(
			PaymentValidationError,
		);
		expect(store.completePayment).not.toHaveBeenCalled();
	});

	it("rejects zero-value completion for a non-zero checkout", async () => {
		const checkoutConfig = paidConfig();
		const current = state();
		const store = makeStore(current, checkoutConfig);
		const dependencies = deps(completedEvent({ payment_status: "no_payment_required" }), store, checkoutConfig);

		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, dependencies)).rejects.toBeInstanceOf(
			PaymentValidationError,
		);
		expect(store.completePayment).not.toHaveBeenCalled();
	});

	it("marks an expired checkout as payment failed", async () => {
		const current = state();
		const store = makeStore(current);
		const event: VerifiedWebhookEvent = {
			id: "evt_expired_1",
			type: "checkout.session.expired",
			object: { id: sessionId },
		};

		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, deps(event, store));

		expect(result).toMatchObject({ status: "processed", paymentStatus: "failed" });
		expect(current.auditStatus).toBe("payment_failed");
		expect(store.failPayment).toHaveBeenCalledOnce();
	});

	it("marks a failed payment intent as payment failed", async () => {
		const current = state();
		const store = makeStore(current);
		const event: VerifiedWebhookEvent = {
			id: "evt_intent_failed_1",
			type: "payment_intent.payment_failed",
			object: { id: "pi_test_1" },
		};

		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, deps(event, store));

		expect(result).toMatchObject({ status: "processed", paymentStatus: "failed" });
		expect(current.auditStatus).toBe("payment_failed");
	});

	it("rejects mismatched checkout metadata or audit reference", async () => {
		const referenceStore = makeStore(state());
		const referenceDeps = deps(completedEvent({ client_reference_id: "another-reference" }), referenceStore);
		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, referenceDeps)).rejects.toBeInstanceOf(
			PaymentValidationError,
		);

		const metadataStore = makeStore(state());
		const metadataDeps = deps(
			completedEvent({ metadata: { audit_id: reference, payment_id: paymentId, config_hash: "tampered" } }),
			metadataStore,
		);
		await expect(processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, metadataDeps)).rejects.toBeInstanceOf(
			PaymentValidationError,
		);
	});

	it("does not queue a second execution when another event references the same paid checkout", async () => {
		const current = state();
		const store = makeStore(current);
		const first = deps(completedEvent(), store);

		await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, first);
		current.auditStatus = "queued";

		const secondEvent = completedEvent({}, "evt_completed_2");
		const second = deps(secondEvent, store);
		const result = await processStripeWebhook(db, { rawBody: "{}", signature: "valid" }, second);

		expect(result.status).toBe("processed");
		expect(first.startExecution).toHaveBeenCalledOnce();
		expect(second.startExecution).not.toHaveBeenCalled();
	});
});
