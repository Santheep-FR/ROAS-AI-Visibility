import {
	expectedFreeAuditAnswers,
	FREE_AUDIT_EXPECTED_ANSWERS,
	FREE_AUDIT_PLATFORM_IDS,
	FREE_AUDIT_PROMPT_COUNT,
	FREE_AUDIT_RUNS_PER_PROMPT,
} from "../../lib/free-audit";
import { AuditConfigError } from "./env";

function positiveInt(value: string | undefined, fallback: number, name: string): number {
	if (value === undefined || value.trim() === "") return fallback;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed <= 0) {
		throw new AuditConfigError(`${name} must be a positive integer.`, name);
	}
	return parsed;
}

function nonNegativeInt(value: string | undefined, fallback: number, name: string): number {
	if (value === undefined || value.trim() === "") return fallback;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 0) {
		throw new AuditConfigError(`${name} must be a non-negative integer.`, name);
	}
	return parsed;
}

function enumValue<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T, name: string): T {
	if (value === undefined || value.trim() === "") return fallback;
	const parsed = value.trim();
	if (!allowed.includes(parsed as T)) {
		throw new AuditConfigError(`${name} must be one of ${allowed.join(", ")}.`, name);
	}
	return parsed as T;
}

export type AuditLimits = {
	maxCompetitors: number;
	maxPrompts: number;
	runsPerPrompt: number;
	maxPlatforms: number;
	maxEstimatedCostCents: number;
	maxVendorRequests: number;
	maxResearchRequests: number;
	maxJudgeRequests: number;
	maxCrawlRequests: number;
	maxConcurrency: number;
	maxExecutionAttempts: number;
	executionTimeoutMs: number;
	brightDataPollIntervalMs: number;
	brightDataSnapshotTimeoutMs: number;
	brightDataResponseBytes: number;
	brightDataCancelTimeoutMs: number;
	reservationTtlMs: number;
	accessTokenTtlMs: number;
	costTableVersion: number;
	submissionRateLimit: number;
	submissionRateWindowMs: number;
	accessRateLimit: number;
	accessRateWindowMs: number;
	maxRequestBytes: number;
	crawlMaxDepth: number;
	crawlMaxPages: number;
	crawlMaxRedirects: number;
	crawlMaxResponseBytes: number;
	retryBaseDelayMs: number;
	retryMaxDelayMs: number;
	workerPollIntervalMs: number;
	workerLeaseMs: number;
	workerHeartbeatMs: number;
	workerShutdownGraceMs: number;
	jobMaxAttempts: number;
	completionPolicy: "require_all" | "allow_partial";
};

if (expectedFreeAuditAnswers() !== FREE_AUDIT_EXPECTED_ANSWERS) {
	throw new AuditConfigError("The free audit must produce exactly 15 answers.", "FREE_AUDIT");
}

// Provisional development values. They are configuration, not vendor prices,
// and must be reviewed before launch. Non-free-audit fields can be overridden by env.
export const AUDIT_LIMITS: AuditLimits = Object.freeze({
	maxCompetitors: positiveInt(process.env.AUDIT_MAX_COMPETITORS, 5, "AUDIT_MAX_COMPETITORS"),
	maxPrompts: FREE_AUDIT_PROMPT_COUNT,
	runsPerPrompt: FREE_AUDIT_RUNS_PER_PROMPT,
	maxPlatforms: FREE_AUDIT_PLATFORM_IDS.length,
	maxEstimatedCostCents: positiveInt(
		process.env.AUDIT_MAX_ESTIMATED_COST_CENTS,
		10_000,
		"AUDIT_MAX_ESTIMATED_COST_CENTS",
	),
	maxVendorRequests: positiveInt(process.env.AUDIT_MAX_VENDOR_REQUESTS, 200, "AUDIT_MAX_VENDOR_REQUESTS"),
	maxResearchRequests: positiveInt(process.env.AUDIT_MAX_RESEARCH_REQUESTS, 40, "AUDIT_MAX_RESEARCH_REQUESTS"),
	maxJudgeRequests: positiveInt(process.env.AUDIT_MAX_JUDGE_REQUESTS, 60, "AUDIT_MAX_JUDGE_REQUESTS"),
	maxCrawlRequests: positiveInt(process.env.AUDIT_MAX_CRAWL_REQUESTS, 60, "AUDIT_MAX_CRAWL_REQUESTS"),
	maxConcurrency: positiveInt(process.env.AUDIT_MAX_CONCURRENCY, 3, "AUDIT_MAX_CONCURRENCY"),
	maxExecutionAttempts: positiveInt(process.env.AUDIT_MAX_EXECUTION_ATTEMPTS, 2, "AUDIT_MAX_EXECUTION_ATTEMPTS"),
	executionTimeoutMs: positiveInt(process.env.AUDIT_EXECUTION_TIMEOUT_MS, 30_000, "AUDIT_EXECUTION_TIMEOUT_MS"),
	brightDataPollIntervalMs: positiveInt(
		process.env.AUDIT_BRIGHTDATA_POLL_INTERVAL_MS,
		5_000,
		"AUDIT_BRIGHTDATA_POLL_INTERVAL_MS",
	),
	brightDataSnapshotTimeoutMs: positiveInt(
		process.env.AUDIT_BRIGHTDATA_SNAPSHOT_TIMEOUT_MS,
		180_000,
		"AUDIT_BRIGHTDATA_SNAPSHOT_TIMEOUT_MS",
	),
	brightDataResponseBytes: positiveInt(
		process.env.AUDIT_BRIGHTDATA_RESPONSE_BYTES,
		5_000_000,
		"AUDIT_BRIGHTDATA_RESPONSE_BYTES",
	),
	brightDataCancelTimeoutMs: positiveInt(
		process.env.AUDIT_BRIGHTDATA_CANCEL_TIMEOUT_MS,
		10_000,
		"AUDIT_BRIGHTDATA_CANCEL_TIMEOUT_MS",
	),
	reservationTtlMs: positiveInt(process.env.AUDIT_RESERVATION_TTL_MS, 900_000, "AUDIT_RESERVATION_TTL_MS"),
	accessTokenTtlMs: positiveInt(process.env.AUDIT_ACCESS_TOKEN_TTL_MS, 604_800_000, "AUDIT_ACCESS_TOKEN_TTL_MS"),
	costTableVersion: positiveInt(process.env.AUDIT_COST_TABLE_VERSION, 1, "AUDIT_COST_TABLE_VERSION"),
	submissionRateLimit: positiveInt(process.env.AUDIT_SUBMISSION_RATE_LIMIT, 5, "AUDIT_SUBMISSION_RATE_LIMIT"),
	submissionRateWindowMs: positiveInt(
		process.env.AUDIT_SUBMISSION_RATE_WINDOW_MS,
		3_600_000,
		"AUDIT_SUBMISSION_RATE_WINDOW_MS",
	),
	accessRateLimit: positiveInt(process.env.AUDIT_ACCESS_RATE_LIMIT, 20, "AUDIT_ACCESS_RATE_LIMIT"),
	accessRateWindowMs: positiveInt(process.env.AUDIT_ACCESS_RATE_WINDOW_MS, 900_000, "AUDIT_ACCESS_RATE_WINDOW_MS"),
	maxRequestBytes: positiveInt(process.env.AUDIT_MAX_REQUEST_BYTES, 32_768, "AUDIT_MAX_REQUEST_BYTES"),
	crawlMaxDepth: positiveInt(process.env.AUDIT_CRAWL_MAX_DEPTH, 1, "AUDIT_CRAWL_MAX_DEPTH"),
	crawlMaxPages: positiveInt(process.env.AUDIT_CRAWL_MAX_PAGES, 3, "AUDIT_CRAWL_MAX_PAGES"),
	crawlMaxRedirects: nonNegativeInt(process.env.AUDIT_CRAWL_MAX_REDIRECTS, 3, "AUDIT_CRAWL_MAX_REDIRECTS"),
	crawlMaxResponseBytes: positiveInt(
		process.env.AUDIT_CRAWL_MAX_RESPONSE_BYTES,
		512_000,
		"AUDIT_CRAWL_MAX_RESPONSE_BYTES",
	),
	retryBaseDelayMs: positiveInt(process.env.AUDIT_RETRY_BASE_DELAY_MS, 500, "AUDIT_RETRY_BASE_DELAY_MS"),
	retryMaxDelayMs: positiveInt(process.env.AUDIT_RETRY_MAX_DELAY_MS, 8_000, "AUDIT_RETRY_MAX_DELAY_MS"),
	workerPollIntervalMs: positiveInt(process.env.AUDIT_WORKER_POLL_INTERVAL_MS, 1_000, "AUDIT_WORKER_POLL_INTERVAL_MS"),
	workerLeaseMs: positiveInt(process.env.AUDIT_WORKER_LEASE_MS, 60_000, "AUDIT_WORKER_LEASE_MS"),
	workerHeartbeatMs: positiveInt(process.env.AUDIT_WORKER_HEARTBEAT_MS, 15_000, "AUDIT_WORKER_HEARTBEAT_MS"),
	workerShutdownGraceMs: positiveInt(
		process.env.AUDIT_WORKER_SHUTDOWN_GRACE_MS,
		30_000,
		"AUDIT_WORKER_SHUTDOWN_GRACE_MS",
	),
	jobMaxAttempts: positiveInt(process.env.AUDIT_JOB_MAX_ATTEMPTS, 3, "AUDIT_JOB_MAX_ATTEMPTS"),
	completionPolicy: enumValue(
		process.env.AUDIT_COMPLETION_POLICY,
		["require_all", "allow_partial"] as const,
		"allow_partial",
		"AUDIT_COMPLETION_POLICY",
	),
});
