import { randomUUID } from "node:crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import { getStripePaymentConfig, type StripePaymentConfig } from "../config/payment";
import type { AuditDb } from "../db/client";
import { auditExecutionConfigs, auditPayments, audits } from "../db/schema";
import { type CheckoutGateway, createStripeGateway } from "../payments/stripe";
import { redeemAccessToken, type ScopedAuditDetail } from "./access";
import { CheckoutUnavailableError, PaymentConflictError } from "./errors";

export type CheckoutAudit = {
	id: string;
	reference: string;
	status: string;
	configHash: string | null;
};

export type FrozenCheckoutConfig = {
	id: string;
	status: string;
	configHash: string;
};

export type CheckoutPayment = {
	id: string;
	status: string;
	checkoutSessionId: string | null;
	checkoutUrl: string | null;
	expiresAt: Date | null;
};

export type CheckoutStore = {
	findAudit: (reference: string) => Promise<CheckoutAudit | null>;
	findFrozenConfig: (auditId: string) => Promise<FrozenCheckoutConfig | null>;
	findActivePayment: (auditId: string) => Promise<CheckoutPayment | null>;
	createPayment: (input: {
		auditId: string;
		idempotencyKey: string;
		amountMinorUnits: number;
		currency: string;
		configHash: string;
		freeCheckout: boolean;
		expiresAt: Date;
	}) => Promise<{ id: string; idempotencyKey: string }>;
	attachSession: (input: { paymentId: string; sessionId: string; url: string; expiresAt: Date }) => Promise<void>;
	failPayment: (paymentId: string) => Promise<void>;
};

export function createCheckoutStore(db: AuditDb, now: () => Date = () => new Date()): CheckoutStore {
	return {
		async findAudit(reference) {
			const [audit] = await db
				.select({ id: audits.id, reference: audits.publicId, status: audits.status, configHash: audits.configHash })
				.from(audits)
				.where(eq(audits.publicId, reference))
				.limit(1);
			return audit ?? null;
		},
		async findFrozenConfig(auditId) {
			const [config] = await db
				.select({
					id: auditExecutionConfigs.id,
					status: auditExecutionConfigs.status,
					configHash: auditExecutionConfigs.configHash,
				})
				.from(auditExecutionConfigs)
				.where(and(eq(auditExecutionConfigs.auditId, auditId), eq(auditExecutionConfigs.status, "frozen")))
				.limit(1);
			return config ?? null;
		},
		async findActivePayment(auditId) {
			const [payment] = await db
				.select()
				.from(auditPayments)
				.where(
					and(
						eq(auditPayments.auditId, auditId),
						eq(auditPayments.status, "checkout"),
						gt(auditPayments.expiresAt, now()),
					),
				)
				.orderBy(desc(auditPayments.createdAt))
				.limit(1);
			return payment ?? null;
		},
		async createPayment(input) {
			const [payment] = await db
				.insert(auditPayments)
				.values({
					auditId: input.auditId,
					idempotencyKey: input.idempotencyKey,
					amountMinorUnits: input.amountMinorUnits,
					currency: input.currency,
					configHash: input.configHash,
					freeCheckout: input.freeCheckout,
					status: "creating",
					expiresAt: input.expiresAt,
				})
				.returning({ id: auditPayments.id, idempotencyKey: auditPayments.idempotencyKey });
			if (!payment) throw new PaymentConflictError("The checkout record could not be created.");
			return payment;
		},
		async attachSession(input) {
			await db
				.update(auditPayments)
				.set({
					checkoutSessionId: input.sessionId,
					checkoutUrl: input.url,
					status: "checkout",
					expiresAt: input.expiresAt,
				})
				.where(eq(auditPayments.id, input.paymentId));
		},
		async failPayment(paymentId) {
			await db
				.update(auditPayments)
				.set({ status: "failed", failedAt: now(), failureCode: "checkout_create_failed" })
				.where(eq(auditPayments.id, paymentId));
		},
	};
}

export type CheckoutResult = {
	url: string;
	checkoutSessionId: string;
	paymentId: string;
	reused: boolean;
};

export type CreateAuditCheckoutDependencies = {
	config?: StripePaymentConfig;
	gateway?: CheckoutGateway;
	store?: CheckoutStore;
	redeemAccessToken?: (db: AuditDb, token: string) => Promise<ScopedAuditDetail>;
	now?: () => Date;
};

export async function createAuditCheckout(
	db: AuditDb,
	input: { accessToken: string },
	dependencies: CreateAuditCheckoutDependencies = {},
): Promise<CheckoutResult> {
	const now = dependencies.now ?? (() => new Date());
	const config = dependencies.config ?? getStripePaymentConfig();
	const store = dependencies.store ?? createCheckoutStore(db, now);
	const gateway = dependencies.gateway ?? createStripeGateway(config);
	const detail = await (dependencies.redeemAccessToken ?? redeemAccessToken)(db, input.accessToken);

	const audit = await store.findAudit(detail.reference);
	if (!audit || !["pending_payment", "payment_failed"].includes(audit.status)) {
		throw new CheckoutUnavailableError();
	}
	if (!audit.configHash) throw new CheckoutUnavailableError("The audit configuration is not frozen.");

	const frozenConfig = await store.findFrozenConfig(audit.id);
	if (frozenConfig?.status !== "frozen" || frozenConfig.configHash !== audit.configHash) {
		throw new CheckoutUnavailableError("The audit configuration does not match the frozen configuration.");
	}

	const active = await store.findActivePayment(audit.id);
	if (active?.checkoutUrl && active.checkoutSessionId) {
		return {
			url: active.checkoutUrl,
			checkoutSessionId: active.checkoutSessionId,
			paymentId: active.id,
			reused: true,
		};
	}
	if (active) throw new CheckoutUnavailableError("A checkout is still being created. Try again shortly.");

	const expiresAt = new Date(now().getTime() + config.checkoutTtlMs);
	const payment = await store.createPayment({
		auditId: audit.id,
		idempotencyKey: randomUUID(),
		amountMinorUnits: config.amountMinorUnits,
		currency: config.currency,
		configHash: frozenConfig.configHash,
		freeCheckout: config.freeCheckout,
		expiresAt,
	});

	try {
		const session = await gateway.createSession(
			{
				reference: audit.reference,
				paymentId: payment.id,
				configHash: frozenConfig.configHash,
				amountMinorUnits: config.amountMinorUnits,
				currency: config.currency,
				appBaseUrl: config.appBaseUrl,
			},
			payment.idempotencyKey,
		);
		await store.attachSession({
			paymentId: payment.id,
			sessionId: session.id,
			url: session.url,
			expiresAt,
		});
		return { url: session.url, checkoutSessionId: session.id, paymentId: payment.id, reused: false };
	} catch (error) {
		await store.failPayment(payment.id);
		throw error;
	}
}
