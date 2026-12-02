import { AuditConfigError, requireAuditAppBaseUrl } from "./env";

export type StripePaymentConfig = {
	secretKey: string;
	webhookSecret: string;
	appBaseUrl: string;
	currency: string;
	amountMinorUnits: number;
	freeCheckout: boolean;
	webhookToleranceSeconds: number;
	checkoutTtlMs: number;
};

function required(env: NodeJS.ProcessEnv, key: string): string {
	const value = env[key]?.trim();
	if (!value) throw new AuditConfigError(`${key} is required.`, key);
	return value;
}

function positiveInt(value: string | undefined, fallback: number, key: string): number {
	if (value === undefined || value.trim() === "") return fallback;
	const parsed = Number(value);
	if (!Number.isSafeInteger(parsed) || parsed <= 0) {
		throw new AuditConfigError(`${key} must be a positive integer.`, key);
	}
	return parsed;
}

function parseAmount(value: string): number {
	if (!/^\d+$/.test(value)) {
		throw new AuditConfigError(
			"AUDIT_STRIPE_AMOUNT_MINOR_UNITS must be a non-negative integer in the currency's minor unit.",
			"AUDIT_STRIPE_AMOUNT_MINOR_UNITS",
		);
	}
	const amount = Number(value);
	if (!Number.isSafeInteger(amount)) {
		throw new AuditConfigError("AUDIT_STRIPE_AMOUNT_MINOR_UNITS is too large.", "AUDIT_STRIPE_AMOUNT_MINOR_UNITS");
	}
	return amount;
}

export function getStripePaymentConfig(env: NodeJS.ProcessEnv = process.env): StripePaymentConfig {
	const secretKey = required(env, "STRIPE_SECRET_KEY");
	if (!(secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_"))) {
		throw new AuditConfigError("STRIPE_SECRET_KEY must be a Stripe test-mode key.", "STRIPE_SECRET_KEY");
	}

	const webhookSecret = required(env, "STRIPE_WEBHOOK_SECRET");
	if (!webhookSecret.startsWith("whsec_")) {
		throw new AuditConfigError(
			"STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret.",
			"STRIPE_WEBHOOK_SECRET",
		);
	}

	const currency = required(env, "AUDIT_STRIPE_CURRENCY").toLowerCase();
	if (!/^[a-z]{3}$/.test(currency)) {
		throw new AuditConfigError(
			"AUDIT_STRIPE_CURRENCY must be a three-letter ISO currency code.",
			"AUDIT_STRIPE_CURRENCY",
		);
	}

	const amountMinorUnits = parseAmount(required(env, "AUDIT_STRIPE_AMOUNT_MINOR_UNITS"));
	const freeCheckout = env.AUDIT_STRIPE_FREE_CHECKOUT?.trim() === "1";
	if (amountMinorUnits === 0 && !freeCheckout) {
		throw new AuditConfigError(
			"A zero-value checkout requires AUDIT_STRIPE_FREE_CHECKOUT=1.",
			"AUDIT_STRIPE_FREE_CHECKOUT",
		);
	}
	if (amountMinorUnits > 0 && freeCheckout) {
		throw new AuditConfigError(
			"AUDIT_STRIPE_FREE_CHECKOUT=1 requires AUDIT_STRIPE_AMOUNT_MINOR_UNITS=0.",
			"AUDIT_STRIPE_FREE_CHECKOUT",
		);
	}

	return {
		secretKey,
		webhookSecret,
		appBaseUrl: requireAuditAppBaseUrl(env),
		currency,
		amountMinorUnits,
		freeCheckout,
		webhookToleranceSeconds: positiveInt(
			env.AUDIT_STRIPE_WEBHOOK_TOLERANCE_SECONDS,
			300,
			"AUDIT_STRIPE_WEBHOOK_TOLERANCE_SECONDS",
		),
		checkoutTtlMs: positiveInt(env.AUDIT_STRIPE_CHECKOUT_TTL_MS, 1_800_000, "AUDIT_STRIPE_CHECKOUT_TTL_MS"),
	};
}
