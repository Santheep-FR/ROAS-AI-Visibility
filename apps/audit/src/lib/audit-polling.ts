import type { AuditStatusResponse } from "./audit-api";

export const AUDIT_POLL_BASE_DELAY_MS = 3_000;
export const AUDIT_POLL_MAX_DELAY_MS = 60_000;
export const AUDIT_POLL_MAX_FAILURES = 4;
export const AUDIT_POLL_MAX_PAYMENT_CONFIRMATIONS = 4;

type PollableStatus = Pick<AuditStatusResponse, "status" | "email" | "report" | "job" | "payment" | "execution">;

export type AuditPollDecision = {
	status: PollableStatus | null;
	accessDenied: boolean;
	consecutiveFailures: number;
	retryAfterMs: number | null;
	paymentReturned: boolean;
	successfulPolls: number;
};

function backoff(step: number): number {
	return Math.min(AUDIT_POLL_BASE_DELAY_MS * 2 ** Math.max(0, Math.min(step, 6)), AUDIT_POLL_MAX_DELAY_MS);
}

function shouldPollStatus(status: PollableStatus, paymentReturned: boolean, successfulPolls: number): boolean {
	if (status.execution.deferred) return false;

	const jobStatus = status.job?.status ?? "";
	switch (status.status) {
		case "pending_payment":
			return paymentReturned && !status.payment.verified && successfulPolls < AUDIT_POLL_MAX_PAYMENT_CONFIRMATIONS;
		case "paid":
			return ["pending", "queued", "running", "processing"].includes(jobStatus);
		case "queued":
		case "processing":
			return true;
		case "completed":
			return !status.report.ready || ["queued", "sending"].includes(status.email.status);
		default:
			return false;
	}
}

export function nextAuditPollDelayMs(decision: AuditPollDecision): number | null {
	if (decision.accessDenied) return null;

	if (decision.consecutiveFailures > 0) {
		if (decision.consecutiveFailures >= AUDIT_POLL_MAX_FAILURES) return null;
		const backoffMs = backoff(decision.consecutiveFailures - 1);
		return decision.retryAfterMs === null ? backoffMs : Math.max(backoffMs, decision.retryAfterMs);
	}

	if (!decision.status) return null;
	if (!shouldPollStatus(decision.status, decision.paymentReturned, decision.successfulPolls)) return null;

	return backoff(decision.successfulPolls - 1);
}
