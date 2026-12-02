import { sql } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import { sha256Key } from "../lib/crypto";
import { RateLimitError } from "./errors";

export type RateLimitInput = {
	scope: string;
	identifier: string;
	limit: number;
	windowMs: number;
	now?: number;
};

export async function enforceRateLimit(db: AuditDb, input: RateLimitInput): Promise<void> {
	const now = input.now ?? Date.now();
	const windowStart = new Date(Math.floor(now / input.windowMs) * input.windowMs);
	const keyHash = sha256Key(`${input.scope}:${input.identifier}`);

	const count = await db.transaction(async (tx) => {
		const result = await tx.execute(sql`
			INSERT INTO audit_rate_limits (key_hash, window_start, count)
			VALUES (${keyHash}, ${windowStart}, 1)
			ON CONFLICT (key_hash, window_start) DO UPDATE SET count = audit_rate_limits.count + 1
			RETURNING count
		`);

		const nextCount = Number(result.rows[0]?.count ?? 0);

		if (nextCount === 1) {
			await tx.execute(sql`
				DELETE FROM audit_rate_limits
				WHERE key_hash = ${keyHash} AND window_start < ${new Date(now - 2 * input.windowMs)}
			`);
		}

		return nextCount;
	});

	if (count > input.limit) {
		const retryAfter = Math.max(1, Math.ceil((windowStart.getTime() + input.windowMs - now) / 1000));
		throw new RateLimitError(retryAfter);
	}
}
