import { AuditApiError, type AuditStatusResponse, fetchAuditStatus } from "./audit-api";
import { nextAuditPollDelayMs } from "./audit-polling";

export type AuditStatusPollResult = {
	status: AuditStatusResponse | null;
	failed: boolean;
	accessDenied: boolean;
	retryAfterMs: number | null;
};

export type AuditPollCounters = {
	consecutiveFailures: number;
	successfulPolls: number;
};

export type AuditPollApplication = AuditPollCounters & {
	status: AuditStatusResponse | null | undefined;
	statusUnavailable: boolean;
	delay: number | null;
};

export async function readAuditStatus(
	accessToken: string,
	signal: AbortSignal,
	isStopped: () => boolean,
): Promise<AuditStatusPollResult | null> {
	try {
		const status = await fetchAuditStatus(accessToken, signal);
		return isStopped() ? null : { status, failed: false, accessDenied: false, retryAfterMs: null };
	} catch (error) {
		if (isStopped()) return null;
		if (error instanceof AuditApiError && error.code === "access_denied") {
			return { status: null, failed: false, accessDenied: true, retryAfterMs: null };
		}
		const retryAfterMs =
			error instanceof AuditApiError && error.retryAfterSeconds !== null ? error.retryAfterSeconds * 1_000 : null;
		return { status: null, failed: true, accessDenied: false, retryAfterMs };
	}
}

export function applyAuditStatusPollResult(
	result: AuditStatusPollResult,
	counters: AuditPollCounters,
	paymentReturned: boolean,
): AuditPollApplication {
	if (result.failed) {
		const consecutiveFailures = counters.consecutiveFailures + 1;
		return {
			consecutiveFailures,
			successfulPolls: counters.successfulPolls,
			status: undefined,
			statusUnavailable: true,
			delay: nextAuditPollDelayMs({
				status: null,
				accessDenied: false,
				consecutiveFailures,
				retryAfterMs: result.retryAfterMs,
				paymentReturned,
				successfulPolls: counters.successfulPolls,
			}),
		};
	}

	const successfulPolls = counters.successfulPolls + 1;
	return {
		consecutiveFailures: 0,
		successfulPolls,
		status: result.status,
		statusUnavailable: false,
		delay: nextAuditPollDelayMs({
			status: result.status,
			accessDenied: false,
			consecutiveFailures: 0,
			retryAfterMs: null,
			paymentReturned,
			successfulPolls,
		}),
	};
}
