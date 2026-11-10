import type { AttemptStore } from "../rate-limit";

/** The same fixed-window counting the database store does, so the limiter's rules can be exercised without one. */
export function createMemoryAttemptStore() {
	const windows = new Map<string, { count: number; windowStart: number }>();
	let failing = false;
	let hits = 0;

	const store: AttemptStore = {
		async hit(key, windowMs, now) {
			hits += 1;
			if (failing) throw new Error("store unavailable");
			const current = windows.get(key);
			const next =
				current && current.windowStart > now - windowMs
					? { count: current.count + 1, windowStart: current.windowStart }
					: { count: 1, windowStart: now };
			windows.set(key, next);
			return next;
		},
		async release(key, windowMs, now) {
			const current = windows.get(key);
			if (current && current.windowStart > now - windowMs) {
				windows.set(key, { ...current, count: Math.max(0, current.count - 1) });
			}
		},
	};

	return {
		store,
		hits: () => hits,
		fail: () => {
			failing = true;
		},
	};
}
