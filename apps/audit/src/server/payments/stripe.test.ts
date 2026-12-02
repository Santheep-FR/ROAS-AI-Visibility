import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { InvalidPaymentSignatureError } from "../services/errors";
import { createStripeGateway } from "./stripe";

const config = {
	secretKey: "sk_test_123",
	webhookSecret: "whsec_test_secret",
	appBaseUrl: "https://audit.example.com",
	currency: "inr",
	amountMinorUnits: 0,
	freeCheckout: true,
	webhookToleranceSeconds: 300,
	checkoutTtlMs: 1_800_000,
};

const rawBody = JSON.stringify({
	id: "evt_123",
	object: "event",
	type: "checkout.session.completed",
	data: { object: { id: "cs_test_123", object: "checkout.session" } },
});

function signature(body: string, secret: string, timestamp = Math.floor(Date.now() / 1000)): string {
	const digest = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
	return `t=${timestamp},v1=${digest}`;
}

describe("createStripeGateway webhook verification", () => {
	it("accepts a correctly signed raw payload without calling Stripe", () => {
		const event = createStripeGateway(config).verify(rawBody, signature(rawBody, config.webhookSecret));

		expect(event).toMatchObject({
			id: "evt_123",
			type: "checkout.session.completed",
			object: { id: "cs_test_123" },
		});
	});

	it("rejects an invalid signature", () => {
		expect(() => createStripeGateway(config).verify(rawBody, "t=1,v1=deadbeef")).toThrowError(
			InvalidPaymentSignatureError,
		);
	});
});
