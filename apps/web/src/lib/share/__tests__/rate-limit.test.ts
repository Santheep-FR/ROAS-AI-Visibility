import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAttemptLimiter } from "../rate-limit";
import { createMemoryAttemptStore } from "./memory-attempt-store";

const WINDOW_MS = 60_000;
let clock: number;
let memory: ReturnType<typeof createMemoryAttemptStore>;
let limiter: ReturnType<typeof createAttemptLimiter>;

beforeEach(() => {
	clock = 1_800_000_000_000;
	memory = createMemoryAttemptStore();
	limiter = createAttemptLimiter(memory.store, { limit: 3, windowMs: WINDOW_MS }, () => clock);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("limiting attempts", () => {
	it("allows the limit and refuses what follows, saying when to return", async () => {
		for (let i = 0; i < 3; i++) await expect(limiter.attempt("a")).resolves.toEqual({ allowed: true });

		clock += 20_000;
		const refused = await limiter.attempt("a");

		expect(refused).toEqual({ allowed: false, retryAfterSeconds: 40 });
	});

	it("keeps each caller's count to itself", async () => {
		for (let i = 0; i < 4; i++) await limiter.attempt("a");

		await expect(limiter.attempt("b")).resolves.toEqual({ allowed: true });
	});

	it("starts afresh once the window has passed", async () => {
		for (let i = 0; i < 4; i++) await limiter.attempt("a");

		clock += WINDOW_MS;

		await expect(limiter.attempt("a")).resolves.toEqual({ allowed: true });
	});

	it("does not stretch the block by refusing more attempts", async () => {
		for (let i = 0; i < 4; i++) await limiter.attempt("a");
		clock += 59_000;
		await limiter.attempt("a");
		await limiter.attempt("a");

		clock += 1_000;

		await expect(limiter.attempt("a")).resolves.toEqual({ allowed: true });
	});

	it("gives back an attempt that turned out to be legitimate", async () => {
		for (let i = 0; i < 10; i++) {
			await expect(limiter.attempt("a")).resolves.toEqual({ allowed: true });
			await limiter.release("a");
		}

		await expect(limiter.attempt("a")).resolves.toEqual({ allowed: true });
	});

	it("refuses a caller it already knows is blocked without asking the store again", async () => {
		for (let i = 0; i < 4; i++) await limiter.attempt("a");
		const hitsWhenBlocked = memory.hits();

		await limiter.attempt("a");
		await limiter.attempt("a");

		expect(memory.hits()).toBe(hitsWhenBlocked);
	});

	it("lets an attempt through, rather than lock everyone out, when the store fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		memory.fail();

		for (let i = 0; i < 10; i++) await expect(limiter.attempt("a")).resolves.toEqual({ allowed: true });
	});
});
