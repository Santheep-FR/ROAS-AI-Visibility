import { describe, expect, it } from "vitest";
import { toEmailDeliverySnapshot, toExecutionDeferralSnapshot, toPaymentVerificationSnapshot } from "./audit-status";

describe("toEmailDeliverySnapshot", () => {
	it("reports queue, sending, sent, failed, and absent email states without provider details", () => {
		expect(toEmailDeliverySnapshot(null)).toEqual({ status: "not_queued", sentAt: null });
		expect(toEmailDeliverySnapshot({ status: "queued", finishedAt: null })).toEqual({
			status: "queued",
			sentAt: null,
		});
		expect(toEmailDeliverySnapshot({ status: "running", finishedAt: null })).toEqual({
			status: "sending",
			sentAt: null,
		});
		expect(toEmailDeliverySnapshot({ status: "failed", finishedAt: null })).toEqual({
			status: "failed",
			sentAt: null,
		});

		const sentAt = new Date("2026-11-25T12:00:00.000Z");
		expect(toEmailDeliverySnapshot({ status: "completed", finishedAt: sentAt })).toEqual({
			status: "sent",
			sentAt: "2026-11-25T12:00:00.000Z",
		});
	});
});

describe("toPaymentVerificationSnapshot", () => {
	it("reports verified free checkout without exposing payment credentials", () => {
		const verifiedAt = new Date("2026-11-26T10:00:00.000Z");
		expect(
			toPaymentVerificationSnapshot(
				{ status: "paid", paidAt: verifiedAt, failureCode: null },
				{
					eventType: "payment_verified",
					occurredAt: verifiedAt,
					payloadJson: { outcome: "no_payment_required", payment_id: "secret-id" },
				},
			),
		).toEqual({
			status: "paid",
			verified: true,
			outcome: "no_payment_required",
			verifiedAt: "2026-11-26T10:00:00.000Z",
			failureCode: null,
		});
	});

	it("does not claim verification from a paid row without a verification event", () => {
		expect(
			toPaymentVerificationSnapshot(
				{ status: "paid", paidAt: new Date("2026-11-26T10:00:00.000Z"), failureCode: null },
				undefined,
			),
		).toMatchObject({ status: "paid", verified: false, outcome: null });
	});
});

describe("toExecutionDeferralSnapshot", () => {
	const deferredAt = new Date("2026-11-26T11:00:00.000Z");
	const resumedAt = new Date("2026-11-26T12:00:00.000Z");

	it("reports an active deferral", () => {
		expect(
			toExecutionDeferralSnapshot([
				{
					eventType: "execution.deferred",
					occurredAt: deferredAt,
					payloadJson: { reason: "bright_data_disabled" },
				},
			]),
		).toEqual({
			deferred: true,
			reason: "bright_data_disabled",
			deferredAt: "2026-11-26T11:00:00.000Z",
			resumed: false,
			resumedAt: null,
		});
	});

	it("reports a resumed audit as no longer deferred", () => {
		expect(
			toExecutionDeferralSnapshot([
				{ eventType: "execution.resumed", occurredAt: resumedAt, payloadJson: {} },
				{
					eventType: "execution.deferred",
					occurredAt: deferredAt,
					payloadJson: { reason: "bright_data_disabled" },
				},
			]),
		).toMatchObject({ deferred: false, resumed: true, resumedAt: "2026-11-26T12:00:00.000Z" });
	});
});
