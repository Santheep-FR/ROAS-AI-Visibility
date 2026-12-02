import { describe, expect, it } from "vitest";
import { AuditConfigError } from "./env";
import { getStripePaymentConfig } from "./payment";

const base = {
	STRIPE_SECRET_KEY: "sk_test_123",
	STRIPE_WEBHOOK_SECRET: "whsec_123",
	AUDIT_APP_BASE_URL: "https://audit.example.com/review",
	AUDIT_STRIPE_CURRENCY: "INR",
	AUDIT_STRIPE_AMOUNT_MINOR_UNITS: "49900",
};

describe("getStripePaymentConfig", () => {
	it("accepts a test-mode paid checkout and normalizes currency", () => {
		expect(getStripePaymentConfig(base)).toMatchObject({
			currency: "inr",
			amountMinorUnits: 49900,
			freeCheckout: false,
			appBaseUrl: "https://audit.example.com",
		});
	});

	it("permits a zero-value checkout only with the explicit free-checkout switch", () => {
		const zero = { ...base, AUDIT_STRIPE_AMOUNT_MINOR_UNITS: "0", AUDIT_STRIPE_FREE_CHECKOUT: "1" };
		expect(getStripePaymentConfig(zero)).toMatchObject({ amountMinorUnits: 0, freeCheckout: true });
		expect(() => getStripePaymentConfig({ ...zero, AUDIT_STRIPE_FREE_CHECKOUT: undefined })).toThrowError(
			AuditConfigError,
		);
	});

	it("rejects live keys, invalid currencies, and conflicting free-checkout settings", () => {
		expect(() => getStripePaymentConfig({ ...base, STRIPE_SECRET_KEY: "sk_live_123" })).toThrowError(/test-mode/);
		expect(() => getStripePaymentConfig({ ...base, AUDIT_STRIPE_CURRENCY: "rupees" })).toThrowError(
			/three-letter ISO currency/,
		);
		expect(() => getStripePaymentConfig({ ...base, AUDIT_STRIPE_FREE_CHECKOUT: "1" })).toThrowError(
			/AUDIT_STRIPE_FREE_CHECKOUT=1 requires/,
		);
	});
});
