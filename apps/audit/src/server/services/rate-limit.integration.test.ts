import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { auditRateLimits } from "../db/schema";
import { sha256Key } from "../lib/crypto";
import { deleteRateLimitKey, getIntegrationDb } from "../testing/database";
import { enforceRateLimit } from "./rate-limit";

const db = getIntegrationDb();
let scope = "";
let identifier = "";

afterEach(async () => {
	if (scope && identifier) await deleteRateLimitKey(db, scope, identifier);
	scope = "";
	identifier = "";
});

describe("database rate limiting", () => {
	it("allows requests inside the window and rejects the next one", async () => {
		scope = "integration:rate";
		identifier = randomUUID();
		const now = Date.now();
		const input = { scope, identifier, limit: 2, windowMs: 60_000, now };

		await expect(enforceRateLimit(db, input)).resolves.toBeUndefined();
		await expect(enforceRateLimit(db, input)).resolves.toBeUndefined();
		await expect(enforceRateLimit(db, input)).rejects.toMatchObject({
			code: "rate_limited",
			retryAfterSeconds: expect.any(Number),
		});

		const rows = await db
			.select()
			.from(auditRateLimits)
			.where(eq(auditRateLimits.keyHash, sha256Key(`${scope}:${identifier}`)));
		expect(rows).toHaveLength(1);
		expect(rows[0]?.count).toBe(3);
	});
});
