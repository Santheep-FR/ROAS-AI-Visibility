import { describe, expect, it } from "vitest";
import { ShareInputError } from "../errors";
import { DEFAULT_EXPIRY, expirySchema, resolveExpiry } from "../expiry";

const now = new Date("2026-11-09T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

describe("link expiry", () => {
	it("defaults to 30 days", () => {
		expect(DEFAULT_EXPIRY).toEqual({ kind: "days", days: 30 });
		expect(resolveExpiry(undefined, now)).toEqual(new Date(now.getTime() + 30 * DAY_MS));
	});

	it("offers 7, 15, 30, 60 and 90 days and nothing else", () => {
		for (const days of [7, 15, 30, 60, 90] as const) {
			expect(resolveExpiry({ kind: "days", days }, now)).toEqual(new Date(now.getTime() + days * DAY_MS));
		}
		expect(expirySchema.safeParse({ kind: "days", days: 45 }).success).toBe(false);
		expect(() => resolveExpiry({ kind: "days", days: 45 } as never, now)).toThrow(ShareInputError);
	});

	it("never expires as no date at all", () => {
		expect(resolveExpiry({ kind: "never" }, now)).toBeNull();
	});

	it("runs a custom date to the end of that UTC day", () => {
		expect(resolveExpiry({ kind: "date", date: "2026-12-05" }, now)).toEqual(new Date("2026-12-05T23:59:59.999Z"));
		expect(resolveExpiry({ kind: "date", date: "2026-11-09" }, now)).toEqual(new Date("2026-11-09T23:59:59.999Z"));
	});

	it("takes a custom instant only when it names its offset", () => {
		expect(resolveExpiry({ kind: "date", date: "2026-12-05T10:00:00+05:30" }, now)).toEqual(
			new Date("2026-12-05T04:30:00.000Z"),
		);
		expect(() => resolveExpiry({ kind: "date", date: "2026-12-05T10:00:00" }, now)).toThrow(ShareInputError);
	});

	it("rejects a custom date in the past, including earlier today", () => {
		expect(() => resolveExpiry({ kind: "date", date: "2026-11-08" }, now)).toThrow("must be in the future");
		expect(() => resolveExpiry({ kind: "date", date: "2026-11-09T11:59:59Z" }, now)).toThrow("must be in the future");
		expect(() => resolveExpiry({ kind: "date", date: "2026-11-09T12:00:00Z" }, now)).toThrow("must be in the future");
	});

	it("rejects text that is not a real date", () => {
		for (const date of ["", "tomorrow", "2026-13-01", "2026-02-31", "12/05/2026", "2026-12-05T25:00:00Z"]) {
			expect(() => resolveExpiry({ kind: "date", date }, now), date).toThrow(ShareInputError);
		}
	});
});
