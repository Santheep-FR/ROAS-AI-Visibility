import type { AuditStatusResponse, EmailDeliveryStatus, SubmitAuditResponse } from "./audit-api";
import { isValidReportAccessToken } from "./audit-api";

export const SUBMISSION_STORAGE_KEY = "audit.submission";

const CHECKOUT_REDIRECT_PREFIX = "audit.checkoutRedirect";
const AUTOMATIC_DOWNLOAD_PREFIX = "audit.automaticDownload";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function scopedKey(prefix: string, accessToken: string): string {
	return `${prefix}:${accessToken}`;
}

export function checkoutRedirectKey(accessToken: string): string {
	return scopedKey(CHECKOUT_REDIRECT_PREFIX, accessToken);
}

export function hasCheckoutRedirect(storage: StorageLike, accessToken: string): boolean {
	return storage.getItem(checkoutRedirectKey(accessToken)) === "1";
}

export function markCheckoutRedirect(storage: StorageLike, accessToken: string): void {
	storage.setItem(checkoutRedirectKey(accessToken), "1");
}

export function clearCheckoutRedirect(storage: StorageLike, accessToken: string): void {
	storage.removeItem(checkoutRedirectKey(accessToken));
}

export function canStartCheckout(currentStatus: AuditStatusResponse | null, submissionStatus: string): boolean {
	const status = currentStatus?.status ?? submissionStatus;
	return status === "pending_payment" || status === "payment_failed";
}

export function isReportReady(status: AuditStatusResponse | null): boolean {
	return status !== null && status.status === "completed" && status.report.ready && !status.execution.deferred;
}

export function automaticDownloadKey(accessToken: string): string {
	return scopedKey(AUTOMATIC_DOWNLOAD_PREFIX, accessToken);
}

export function shouldAttemptAutomaticDownload(storage: StorageLike, accessToken: string): boolean {
	return storage.getItem(automaticDownloadKey(accessToken)) !== "1";
}

export function markAutomaticDownload(storage: StorageLike, accessToken: string): void {
	storage.setItem(automaticDownloadKey(accessToken), "1");
}

export function storeSubmission(storage: StorageLike, submission: SubmitAuditResponse): void {
	storage.setItem(SUBMISSION_STORAGE_KEY, JSON.stringify(submission));
}

export function readStoredSubmission(storage: StorageLike): SubmitAuditResponse | null {
	const raw = storage.getItem(SUBMISSION_STORAGE_KEY);
	if (!raw) return null;

	try {
		const parsed = JSON.parse(raw) as SubmitAuditResponse;
		if (typeof parsed.accessToken !== "string" || !isValidReportAccessToken(parsed.accessToken)) return null;
		return parsed;
	} catch {
		return null;
	}
}

export function storeReportTokenSubmission(storage: StorageLike, accessToken: string): SubmitAuditResponse {
	const existing = readStoredSubmission(storage);
	if (existing?.accessToken === accessToken) return existing;

	const next: SubmitAuditResponse = {
		reference: "",
		status: "completed",
		accessToken,
		expiresAt: "",
	};
	storeSubmission(storage, next);
	return next;
}

export function formatStatusLabel(value: string): string {
	return value.replace(/[_-]+/g, " ").replace(/\b[a-z]/g, (character) => character.toUpperCase());
}

export function emailDeliveryStatusLabel(status: EmailDeliveryStatus): string {
	switch (status) {
		case "sent":
			return "Email Accepted";
		case "sending":
			return "Sending";
		case "queued":
			return "Pending";
		case "failed":
			return "Delivery Failed";
		default:
			return "Not Queued";
	}
}

export function emailDeliveryMessage(status: EmailDeliveryStatus, sentAt: string | null = null): string {
	switch (status) {
		case "sent":
			return sentAt
				? `The PDF was accepted by the email provider at ${new Date(sentAt).toLocaleString()}.`
				: "The PDF was accepted by the email provider.";
		case "sending":
			return "The report email is being delivered.";
		case "queued":
			return "The report email is queued for delivery.";
		case "failed":
			return "Email delivery failed. You can still download the PDF below.";
		default:
			return "Email delivery will begin when the report is ready.";
	}
}
