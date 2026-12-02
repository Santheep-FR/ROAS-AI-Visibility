import { describe, expect, it } from "vitest";
import type { AuditStatusResponse } from "./audit-api";
import { type AuditPollDecision, nextAuditPollDelayMs } from "./audit-polling";

function status(overrides: Partial<AuditStatusResponse> = {}): AuditStatusResponse {
	return {
		status: "queued",
		email: { status: "not_queued", sentAt: null },
		report: { ready: false, reasons: [] },
		job: null,
		payment: { status: "checkout", verified: false, outcome: null, verifiedAt: null, failureCode: null },
		execution: { deferred: false, reason: null, deferredAt: null, resumed: false, resumedAt: null },
		...overrides,
	} as AuditStatusResponse;
}

function decision(overrides: Partial<AuditPollDecision> = {}): AuditPollDecision {
	return {
		status: status(),
		accessDenied: false,
		consecutiveFailures: 0,
		retryAfterMs: null,
		paymentReturned: false,
		successfulPolls: 1,
		...overrides,
	};
}

describe("nextAuditPollDelayMs", () => {
	it("backs off exponentially with a bounded delay for active execution", () => {
		expect(nextAuditPollDelayMs(decision({ successfulPolls: 1 }))).toBe(3_000);
		expect(nextAuditPollDelayMs(decision({ successfulPolls: 4 }))).toBe(24_000);
		expect(nextAuditPollDelayMs(decision({ successfulPolls: 12 }))).toBe(60_000);
	});

	it("stops for deferred and other stable states", () => {
		expect(
			nextAuditPollDelayMs(
				decision({
					status: status({
						status: "paid",
						execution: {
							deferred: true,
							reason: "bright_data_disabled",
							deferredAt: null,
							resumed: false,
							resumedAt: null,
						},
					}),
				}),
			),
		).toBeNull();
		expect(nextAuditPollDelayMs(decision({ status: status({ status: "pending_payment" }) }))).toBeNull();
		expect(nextAuditPollDelayMs(decision({ status: status({ status: "paid", job: null }) }))).toBeNull();
		expect(
			nextAuditPollDelayMs(
				decision({
					status: status({
						status: "completed",
						report: { ready: true, reasons: [] },
						email: { status: "sent", sentAt: null },
					}),
				}),
			),
		).toBeNull();
	});

	it("keeps polling a completed audit until report data is ready", () => {
		expect(
			nextAuditPollDelayMs(
				decision({
					status: status({
						status: "completed",
						report: { ready: false, reasons: ["analysis_pending"] },
						email: { status: "sent", sentAt: null },
					}),
					successfulPolls: 3,
				}),
			),
		).toBe(12_000);
	});

	it("polls pending payment only briefly after a payment return", () => {
		const pending = status({ status: "pending_payment" });
		expect(nextAuditPollDelayMs(decision({ status: pending, paymentReturned: true, successfulPolls: 2 }))).toBe(6_000);
		expect(nextAuditPollDelayMs(decision({ status: pending, paymentReturned: true, successfulPolls: 4 }))).toBeNull();
	});

	it("honors Retry-After and stops after bounded consecutive failures", () => {
		expect(nextAuditPollDelayMs(decision({ status: null, consecutiveFailures: 1, retryAfterMs: 45_000 }))).toBe(45_000);
		expect(nextAuditPollDelayMs(decision({ status: null, consecutiveFailures: 2 }))).toBe(6_000);
		expect(nextAuditPollDelayMs(decision({ status: null, consecutiveFailures: 4 }))).toBeNull();
	});

	it("stops when the access token is rejected", () => {
		expect(nextAuditPollDelayMs(decision({ accessDenied: true }))).toBeNull();
	});
});
