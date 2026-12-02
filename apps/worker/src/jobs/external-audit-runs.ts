import { db } from "@workspace/lib/db/db";
import { externalAuditRuns } from "@workspace/lib/db/schema";
import type { ExternalAuditRun } from "@workspace/lib/external-audits";
import { eq, sql } from "drizzle-orm";

export type ExternalAuditFailureKind = "timeout" | "rate_limit" | "invalid" | "permanent";

export type StoredExternalAuditRun = {
	prompt: string;
	platformId: string;
	runNumber: number;
	attempts: number;
	status: "succeeded" | "failed";
	run: ExternalAuditRun | null;
	error: string | null;
	failureKind: ExternalAuditFailureKind | null;
};

export type ExternalAuditRunStore = {
	load(reference: string): Promise<StoredExternalAuditRun[]>;
	save(reference: string, record: StoredExternalAuditRun): Promise<void>;
};

const RATE_LIMIT = /rate.?limit|too many requests|retry-after|\b429\b/i;
const TIMEOUT = /timed out|timeout|etimedout|\babort/i;
const INVALID_RESPONSE =
	/no answer|error row|empty|login|blocked|captcha|access denied|unusual traffic|invalid|malformed|truncated|block page/i;

/** Four buckets, because only some failures are worth paying to repeat. Anything
 *  unrecognised is permanent: an unknown error is not evidence that a retry helps. */
export function failureKindFor(message: string | null | undefined): ExternalAuditFailureKind {
	if (!message) return "permanent";
	if (RATE_LIMIT.test(message)) return "rate_limit";
	if (TIMEOUT.test(message)) return "timeout";
	if (INVALID_RESPONSE.test(message)) return "invalid";
	return "permanent";
}

export function retryAfterMs(message: string | null | undefined): number | null {
	const match = /retry-after\s*[:=]?\s*(\d+(?:\.\d+)?)/i.exec(message ?? "");
	if (!match) return null;
	const seconds = Number(match[1]);
	return Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
}

const REPAIR_BASE_DELAY_MS: Record<Exclude<ExternalAuditFailureKind, "permanent">, number> = {
	rate_limit: 30_000,
	timeout: 5_000,
	invalid: 2_000,
};

const REPAIR_MAX_DELAY_MS = 40 * 60 * 1000;

/** One repair attempt only, so the delay is bounded even when a provider asks for
 *  longer: waiting longer than the queue's expiry would leave the audit no time
 *  to run the repair itself. */
export function repairDelayMs(
	kind: ExternalAuditFailureKind,
	message: string | null | undefined,
	attempt = 1,
): number | null {
	if (kind === "permanent") return null;
	const wait = Math.max(REPAIR_BASE_DELAY_MS[kind] * attempt, retryAfterMs(message) ?? 0);
	return Math.min(wait, REPAIR_MAX_DELAY_MS);
}

export function isRetryableFailure(kind: ExternalAuditFailureKind, attempts: number): boolean {
	return kind !== "permanent" && attempts < 2;
}

function toStoredRun(row: typeof externalAuditRuns.$inferSelect): StoredExternalAuditRun {
	const failureKind = row.status === "failed" ? (row.failureKind ?? failureKindFor(row.error)) : null;
	return {
		prompt: row.prompt,
		platformId: row.platformId,
		runNumber: row.runNumber,
		attempts: row.attempts,
		status: row.status,
		run: row.runJson ?? null,
		error: row.error,
		failureKind,
	};
}

export const databaseExternalAuditRunStore: ExternalAuditRunStore = {
	async load(reference) {
		const rows = await db.select().from(externalAuditRuns).where(eq(externalAuditRuns.reference, reference));
		return rows.map(toStoredRun);
	},

	async save(reference, record) {
		await db
			.insert(externalAuditRuns)
			.values({
				reference,
				prompt: record.prompt,
				platformId: record.platformId,
				runNumber: record.runNumber,
				status: record.status,
				runJson: record.run,
				error: record.error,
				failureKind: record.failureKind,
				attempts: record.attempts,
			})
			.onConflictDoUpdate({
				target: [
					externalAuditRuns.reference,
					externalAuditRuns.prompt,
					externalAuditRuns.platformId,
					externalAuditRuns.runNumber,
				],
				set: {
					status: record.status,
					runJson: record.run,
					error: record.error,
					failureKind: record.failureKind,
					attempts: record.attempts,
					updatedAt: new Date(),
				},
				// A stored success is never downgraded by a late failure write.
				setWhere: sql`${externalAuditRuns.status} <> 'succeeded'`,
			});
	},
};
