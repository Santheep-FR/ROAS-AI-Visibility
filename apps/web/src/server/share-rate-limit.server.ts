import { randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { rateLimit } from "@workspace/lib/db/schema";
import { and, eq, gt, like, lte, sql } from "drizzle-orm";
import { type AttemptStore, createAttemptLimiter, SHARE_ATTEMPT_LIMIT } from "@/lib/share/rate-limit";

export const SHARE_KEY_PREFIX = "share:";

/**
 * Reuses the table Better Auth keeps its own counters in, under a prefix of our
 * own, so there is nothing new to migrate. `last_request` holds the start of the
 * fixed window here, not the time of the latest request.
 */
export const drizzleAttemptStore: AttemptStore = {
	async hit(key, windowMs, now) {
		const expired = now - windowMs;
		const [row] = await db
			.insert(rateLimit)
			.values({ id: randomUUID(), key, count: 1, lastRequest: now })
			.onConflictDoUpdate({
				target: rateLimit.key,
				set: {
					count: sql`CASE WHEN ${rateLimit.lastRequest} <= ${expired} THEN 1 ELSE ${rateLimit.count} + 1 END`,
					lastRequest: sql`CASE WHEN ${rateLimit.lastRequest} <= ${expired} THEN ${now} ELSE ${rateLimit.lastRequest} END`,
				},
			})
			.returning({ count: rateLimit.count, windowStart: rateLimit.lastRequest });

		if (row.count === 1) {
			// A window just opened, which is when yesterday's callers are worth forgetting.
			await db
				.delete(rateLimit)
				.where(and(like(rateLimit.key, `${SHARE_KEY_PREFIX}%`), lte(rateLimit.lastRequest, expired)));
		}
		return row;
	},

	async release(key, windowMs, now) {
		await db
			.update(rateLimit)
			.set({ count: sql`GREATEST(${rateLimit.count} - 1, 0)` })
			.where(and(eq(rateLimit.key, key), gt(rateLimit.lastRequest, now - windowMs)));
	},
};

export const shareAttemptLimiter = createAttemptLimiter(drizzleAttemptStore, SHARE_ATTEMPT_LIMIT);
