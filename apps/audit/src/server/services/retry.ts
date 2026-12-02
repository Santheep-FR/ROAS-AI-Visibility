import { AUDIT_LIMITS } from "../config/limits";

export type RetryPolicy = {
	maxAttempts: number;
	baseDelayMs: number;
	maxDelayMs: number;
	retryableCodes: ReadonlySet<string>;
};

export const DEFAULT_RETRY_POLICY: RetryPolicy = Object.freeze({
	maxAttempts: AUDIT_LIMITS.maxExecutionAttempts,
	baseDelayMs: AUDIT_LIMITS.retryBaseDelayMs,
	maxDelayMs: AUDIT_LIMITS.retryMaxDelayMs,
	retryableCodes: Object.freeze(new Set(["rate_limit", "provider_outage", "network", "timeout"])),
});

export function computeBackoffMs(attempt: number, policy: RetryPolicy, random = Math.random): number {
	const exponential = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** Math.max(0, attempt - 1));
	const jitter = exponential * 0.25 * random();
	return Math.min(policy.maxDelayMs, Math.round(exponential + jitter));
}

export function isRetryableErrorCode(code: string, policy: RetryPolicy = DEFAULT_RETRY_POLICY): boolean {
	return policy.retryableCodes.has(code);
}

export async function sleep(ms: number, sleepImpl: (delay: number) => Promise<void> = defaultSleep): Promise<void> {
	await sleepImpl(ms);
}

async function defaultSleep(ms: number): Promise<void> {
	await new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, ms);
		timer.unref?.();
	});
}
