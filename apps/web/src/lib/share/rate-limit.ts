/**
 * Caps how many tokens one caller may try. The secrets are 256 bits, so this is
 * not what keeps a link safe; it keeps a caller from turning the lookup into
 * free database load, and from sitting on the endpoint guessing.
 *
 * A fixed window per caller key. Counting happens before the lookup and is
 * taken back after a success, so concurrent guesses cannot all slip under the
 * limit and a legitimate visit never spends the budget.
 */

export interface AttemptStore {
	/** Counts one attempt in the window containing `now`, atomically, and returns the window's total. */
	hit(key: string, windowMs: number, now: number): Promise<{ count: number; windowStart: number }>;
	/** Takes back one attempt counted in the current window. */
	release(key: string, windowMs: number, now: number): Promise<void>;
}

export type AttemptResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export interface AttemptLimiterOptions {
	limit: number;
	windowMs: number;
}

/** Bounds the in-process memory of who is blocked; the store stays authoritative past it. */
const MAX_REMEMBERED_BLOCKS = 10_000;

export function createAttemptLimiter(
	store: AttemptStore,
	{ limit, windowMs }: AttemptLimiterOptions,
	now: () => number = () => Date.now(),
) {
	const blockedUntil = new Map<string, number>();

	function remainingBlock(key: string, at: number): number {
		const until = blockedUntil.get(key);
		if (until === undefined) return 0;
		if (until <= at) {
			blockedUntil.delete(key);
			return 0;
		}
		return until - at;
	}

	function remember(key: string, until: number, at: number) {
		if (blockedUntil.size >= MAX_REMEMBERED_BLOCKS) {
			for (const [other, expiry] of blockedUntil) if (expiry <= at) blockedUntil.delete(other);
			if (blockedUntil.size >= MAX_REMEMBERED_BLOCKS) return;
		}
		blockedUntil.set(key, until);
	}

	const retryAfter = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

	return {
		/**
		 * Counts an attempt, or refuses it. A caller already known to be blocked is
		 * refused from memory, without a query. A store that cannot be reached lets
		 * the attempt through, since the secret does the real work.
		 */
		async attempt(key: string): Promise<AttemptResult> {
			const at = now();
			const wait = remainingBlock(key, at);
			if (wait > 0) return { allowed: false, retryAfterSeconds: retryAfter(wait) };

			try {
				const { count, windowStart } = await store.hit(key, windowMs, at);
				if (count <= limit) return { allowed: true };
				const until = windowStart + windowMs;
				remember(key, until, at);
				return { allowed: false, retryAfterSeconds: retryAfter(until - at) };
			} catch (error) {
				console.error("Share link rate limiter unavailable", error instanceof Error ? error.message : error);
				return { allowed: true };
			}
		},

		/** For a caller who has just proved to be legitimate. */
		async release(key: string): Promise<void> {
			try {
				await store.release(key, windowMs, now());
			} catch {
				// An uncollected refund only makes the limit slightly stricter.
			}
		},
	};
}

export type AttemptLimiter = ReturnType<typeof createAttemptLimiter>;

/** Ten misses in a quarter of an hour is far past what a person following a link produces. */
export const SHARE_ATTEMPT_LIMIT: AttemptLimiterOptions = { limit: 10, windowMs: 15 * 60 * 1000 };
