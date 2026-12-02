import { describe, expect, it } from "vitest";
import type { AuditStatusResponse } from "./audit-api";
import {
	canStartCheckout,
	clearCheckoutRedirect,
	emailDeliveryMessage,
	hasCheckoutRedirect,
	isReportReady,
	markAutomaticDownload,
	markCheckoutRedirect,
	readStoredSubmission,
	shouldAttemptAutomaticDownload,
	storeReportTokenSubmission,
	storeSubmission,
} from "./audit-journey";

function memoryStorage() {
	const values = new Map<string, string>();
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => {
			values.set(key, value);
		},
		removeItem: (key: string) => {
			values.delete(key);
		},
	};
}

function status(overrides: Partial<AuditStatusResponse> = {}): AuditStatusResponse {
	return {
		status: "pending_payment",
		report: { ready: false, reasons: [] },
		email: { status: "not_queued", sentAt: null },
		execution: { deferred: false, reason: null, deferredAt: null, resumed: false, resumedAt: null },
		...overrides,
	} as AuditStatusResponse;
}

describe("checkout journey", () => {
	it("allows checkout only before payment succeeds", () => {
		expect(canStartCheckout(null, "pending_payment")).toBe(true);
		expect(canStartCheckout(null, "payment_failed")).toBe(true);
		expect(canStartCheckout(null, "paid")).toBe(false);
		expect(canStartCheckout(null, "queued")).toBe(false);
		expect(canStartCheckout(status({ status: "queued" }), "queued")).toBe(false);
		expect(canStartCheckout(status({ status: "paid" }), "pending_payment")).toBe(false);
	});

	it("remembers one automatic checkout redirect per access token across refreshes", () => {
		const storage = memoryStorage();
		expect(hasCheckoutRedirect(storage, "token-a")).toBe(false);

		markCheckoutRedirect(storage, "token-a");
		expect(hasCheckoutRedirect(storage, "token-a")).toBe(true);
		expect(hasCheckoutRedirect(storage, "token-b")).toBe(false);

		clearCheckoutRedirect(storage, "token-a");
		expect(hasCheckoutRedirect(storage, "token-a")).toBe(false);
	});

	it("downloads automatically only once per access token", () => {
		const storage = memoryStorage();
		expect(shouldAttemptAutomaticDownload(storage, "token-a")).toBe(true);

		markAutomaticDownload(storage, "token-a");
		expect(shouldAttemptAutomaticDownload(storage, "token-a")).toBe(false);
		expect(shouldAttemptAutomaticDownload(storage, "token-b")).toBe(true);
	});
});

describe("report journey", () => {
	it("opens the report only after completion, readiness, and no deferral", () => {
		expect(isReportReady(null)).toBe(false);
		expect(isReportReady(status({ status: "completed" }))).toBe(false);
		expect(isReportReady(status({ status: "paid", report: { ready: true, reasons: [] } }))).toBe(false);
		expect(
			isReportReady(
				status({
					status: "completed",
					report: { ready: true, reasons: [] },
					execution: {
						deferred: true,
						reason: "bright_data_disabled",
						deferredAt: null,
						resumed: false,
						resumedAt: null,
					},
				}),
			),
		).toBe(false);
		expect(isReportReady(status({ status: "completed", report: { ready: true, reasons: [] } }))).toBe(true);
	});

	it("round-trips a valid stored submission and rejects an invalid access token", () => {
		const storage = memoryStorage();
		const submission = {
			reference: "audit-reference",
			status: "pending_payment",
			accessToken: "a".repeat(43),
			expiresAt: "2026-12-04T12:00:00.000Z",
		};

		storeSubmission(storage, submission);
		expect(readStoredSubmission(storage)).toEqual(submission);

		storeSubmission(storage, { ...submission, accessToken: "short" });
		expect(readStoredSubmission(storage)).toBeNull();
	});

	it("keeps an existing reference when an emailed report token is opened", () => {
		const storage = memoryStorage();
		const submission = {
			reference: "audit-reference",
			status: "completed",
			accessToken: "b".repeat(43),
			expiresAt: "2026-12-04T12:00:00.000Z",
		};
		storeSubmission(storage, submission);

		expect(storeReportTokenSubmission(storage, submission.accessToken)).toEqual(submission);
	});
});

describe("email delivery copy", () => {
	it("reports provider acceptance without claiming inbox delivery", () => {
		expect(emailDeliveryMessage("sent")).toBe("The PDF was accepted by the email provider.");
		expect(emailDeliveryMessage("sending")).toContain("being delivered");
		expect(emailDeliveryMessage("queued")).toContain("queued");
		expect(emailDeliveryMessage("failed")).toContain("download the PDF");
	});
});
