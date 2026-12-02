import { describe, expect, it, vi } from "vitest";
import type { StripePaymentConfig } from "../config/payment";
import type { AuditDb } from "../db/client";
import type { ScopedAuditDetail } from "./access";
import { type CheckoutStore, createAuditCheckout } from "./checkout";
import { CheckoutUnavailableError, PaymentProviderError } from "./errors";

const db = {} as AuditDb;
const config: StripePaymentConfig = {
	secretKey: "sk_test_123",
	webhookSecret: "whsec_123",
	appBaseUrl: "https://audit.example.com",
	currency: "inr",
	amountMinorUnits: 49900,
	freeCheckout: false,
	webhookToleranceSeconds: 300,
	checkoutTtlMs: 1_800_000,
};

const audit = {
	id: "audit-1",
	reference: "reference-1",
	status: "pending_payment",
	configHash: "config-hash-1",
};
const frozenConfig = { id: "config-1", status: "frozen", configHash: "config-hash-1" };

function store(overrides: Partial<CheckoutStore> = {}): CheckoutStore {
	return {
		findAudit: vi.fn(async () => audit),
		findFrozenConfig: vi.fn(async () => frozenConfig),
		findActivePayment: vi.fn(async () => null),
		createPayment: vi.fn(async () => ({ id: "payment-1", idempotencyKey: "idempotency-1" })),
		attachSession: vi.fn(async () => {}),
		failPayment: vi.fn(async () => {}),
		...overrides,
	};
}

function redeem(): (db: AuditDb, token: string) => Promise<ScopedAuditDetail> {
	return vi.fn(async () => ({ reference: "reference-1" }) as ScopedAuditDetail);
}

describe("createAuditCheckout", () => {
	it("creates a server-priced Stripe session with audit metadata", async () => {
		const gateway = {
			createSession: vi.fn(async () => ({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" })),
		};
		const data = store();
		const result = await createAuditCheckout(
			db,
			{ accessToken: "token-1" },
			{
				config,
				gateway,
				store: data,
				redeemAccessToken: redeem(),
			},
		);

		expect(result).toEqual({
			url: "https://checkout.stripe.com/c/pay/cs_test_1",
			checkoutSessionId: "cs_test_1",
			paymentId: "payment-1",
			reused: false,
		});
		expect(gateway.createSession).toHaveBeenCalledOnce();
		expect(gateway.createSession).toHaveBeenCalledWith(
			expect.objectContaining({
				reference: "reference-1",
				paymentId: "payment-1",
				configHash: "config-hash-1",
				amountMinorUnits: 49900,
				currency: "inr",
				appBaseUrl: "https://audit.example.com",
			}),
			"idempotency-1",
		);
		expect(data.attachSession).toHaveBeenCalledWith({
			paymentId: "payment-1",
			sessionId: "cs_test_1",
			url: "https://checkout.stripe.com/c/pay/cs_test_1",
			expiresAt: expect.any(Date),
		});
	});

	it("reuses an active checkout instead of calling Stripe again", async () => {
		const gateway = {
			createSession: vi.fn(async () => ({ id: "cs_test_2", url: "https://checkout.stripe.com/c/pay/cs_test_2" })),
		};
		const data = store({
			findActivePayment: vi.fn(async () => ({
				id: "payment-1",
				status: "checkout",
				checkoutSessionId: "cs_test_1",
				checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_1",
				expiresAt: new Date(Date.now() + 60_000),
			})),
		});

		const result = await createAuditCheckout(
			db,
			{ accessToken: "token-1" },
			{
				config,
				gateway,
				store: data,
				redeemAccessToken: redeem(),
			},
		);

		expect(result.reused).toBe(true);
		expect(result.checkoutSessionId).toBe("cs_test_1");
		expect(gateway.createSession).not.toHaveBeenCalled();
	});

	it("refuses checkout for an audit that is already paid", async () => {
		const data = store({ findAudit: vi.fn(async () => ({ ...audit, status: "paid" })) });
		await expect(
			createAuditCheckout(
				db,
				{ accessToken: "token-1" },
				{
					config,
					store: data,
					redeemAccessToken: redeem(),
				},
			),
		).rejects.toBeInstanceOf(CheckoutUnavailableError);
	});

	it("marks the payment failed when Stripe cannot create the session", async () => {
		const data = store();
		await expect(
			createAuditCheckout(
				db,
				{ accessToken: "token-1" },
				{
					config,
					gateway: {
						createSession: vi.fn(async () => {
							throw new PaymentProviderError();
						}),
					},
					store: data,
					redeemAccessToken: redeem(),
				},
			),
		).rejects.toBeInstanceOf(PaymentProviderError);
		expect(data.failPayment).toHaveBeenCalledWith("payment-1");
	});
});
