import Stripe from "stripe";
import type { StripePaymentConfig } from "../config/payment";
import { InvalidPaymentSignatureError, PaymentProviderError, PaymentValidationError } from "../services/errors";

export type CheckoutSessionInput = {
	reference: string;
	paymentId: string;
	configHash: string;
	amountMinorUnits: number;
	currency: string;
	appBaseUrl: string;
};

export type CreatedCheckoutSession = {
	id: string;
	url: string;
};

export type CheckoutGateway = {
	createSession: (input: CheckoutSessionInput, idempotencyKey: string) => Promise<CreatedCheckoutSession>;
};

export type VerifiedWebhookEvent = {
	id: string;
	type: string;
	object: Record<string, unknown>;
};

export type WebhookVerifier = {
	verify: (rawBody: string, signature: string) => VerifiedWebhookEvent;
};

export type PaymentGateway = CheckoutGateway & WebhookVerifier;

export function createStripeGateway(config: StripePaymentConfig): PaymentGateway {
	const client = new Stripe(config.secretKey);

	return {
		async createSession(input, idempotencyKey) {
			let session: Stripe.Checkout.Session;
			try {
				session = await client.checkout.sessions.create(
					{
						client_reference_id: input.reference,
						line_items: [
							{
								price_data: {
									currency: input.currency,
									product_data: { name: "AI Visibility Audit" },
									unit_amount: input.amountMinorUnits,
								},
								quantity: 1,
							},
						],
						metadata: {
							audit_id: input.reference,
							config_hash: input.configHash,
							payment_id: input.paymentId,
						},
						mode: "payment",
						success_url: `${input.appBaseUrl}/review#payment=success`,
						cancel_url: `${input.appBaseUrl}/review#payment=cancelled`,
					},
					{ idempotencyKey },
				);
			} catch {
				throw new PaymentProviderError();
			}

			if (!session.url) throw new PaymentProviderError();
			return { id: session.id, url: session.url };
		},
		verify(rawBody, signature) {
			let event: Stripe.Event;
			try {
				event = client.webhooks.constructEvent(
					rawBody,
					signature,
					config.webhookSecret,
					config.webhookToleranceSeconds,
				);
			} catch {
				throw new InvalidPaymentSignatureError();
			}

			const object = event.data?.object;
			if (!event.id || !event.type || !object || typeof object !== "object" || Array.isArray(object)) {
				throw new PaymentValidationError("The payment event payload is malformed.");
			}
			return { id: event.id, type: event.type, object: object as unknown as Record<string, unknown> };
		},
	};
}
