import { createHash, randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { brands, clientBrands, clients, rateLimit } from "@workspace/lib/db/schema";
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ShareInputError, ShareNotFoundError } from "@/lib/share/errors";
import { createAttemptLimiter } from "@/lib/share/rate-limit";
import { generateShareToken } from "@/lib/share/token";
import { drizzleAttemptStore } from "@/server/share-rate-limit.server";
import { shareService } from "@/server/share-service.server";
import { createBrand, deleteBrand } from "@/test/integration/stats-fixtures";

const DAY_MS = 24 * 60 * 60 * 1000;

let orgA: string;
let orgB: string;
let brandA1: string;
let brandA2: string;
let brandB: string;
const clientIds: string[] = [];
const extraBrandIds: string[] = [];
const limiterKeys: string[] = [];

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

async function issue(overrides: Partial<Parameters<typeof shareService.createLink>[0]> = {}) {
	const link = await shareService.createLink({ organizationId: orgA, name: "Acme", brandIds: [brandA1], ...overrides });
	clientIds.push(link.clientId);
	return link;
}

const rowOf = async (clientId: string) => {
	const [row] = await db.select().from(clients).where(eq(clients.id, clientId));
	return row;
};

function limiterKey() {
	const key = `share:test-${randomUUID()}`;
	limiterKeys.push(key);
	return key;
}

beforeAll(async () => {
	brandA1 = await createBrand({ name: "Alpha One" });
	orgA = brandA1;
	brandB = await createBrand({ name: "Beta" });
	orgB = brandB;
	brandA2 = `brand-${randomUUID()}`;
	await db.insert(brands).values({
		id: brandA2,
		organizationId: orgA,
		name: "Alpha Two",
		website: "https://alpha-two.example",
		additionalDomains: [],
		onboarded: true,
	});
	extraBrandIds.push(brandA2);
});

afterAll(async () => {
	if (clientIds.length > 0) await db.delete(clients).where(inArray(clients.id, clientIds));
	if (limiterKeys.length > 0) await db.delete(rateLimit).where(inArray(rateLimit.key, limiterKeys));
	for (const id of extraBrandIds) await db.delete(brands).where(eq(brands.id, id));
	await deleteBrand(brandA1);
	await deleteBrand(brandB);
});

describe("a share link in the database", () => {
	it("stores the hash of the secret and nothing that could be used as one", async () => {
		const link = await issue({ brandIds: [brandA1, brandA2] });

		const row = await rowOf(link.clientId);

		expect(row.tokenHash).toBe(sha256(link.token));
		expect(JSON.stringify(row)).not.toContain(link.token);
		expect(row.organizationId).toBe(orgA);
		expect(row.revokedAt).toBeNull();
		const assigned = await db.select().from(clientBrands).where(eq(clientBrands.clientId, link.clientId));
		expect(assigned.map((a) => a.brandId).sort()).toEqual([brandA1, brandA2].sort());
	});

	it("admits the token to the assigned brands, and records that it was used", async () => {
		const link = await issue({ brandIds: [brandA1, brandA2] });

		const access = await shareService.resolveAccess(link.token);

		expect(access?.organizationId).toBe(orgA);
		expect(access?.brandIds.slice().sort()).toEqual([brandA1, brandA2].sort());
		expect((await rowOf(link.clientId)).lastUsedAt).toBeInstanceOf(Date);
	});

	it("does not rewrite the last-used time on every request", async () => {
		const link = await issue();
		await shareService.resolveAccess(link.token);
		const first = (await rowOf(link.clientId)).lastUsedAt;

		await shareService.resolveAccess(link.token);

		expect((await rowOf(link.clientId)).lastUsedAt).toEqual(first);
	});

	it("keeps an exact instant for a custom expiry and refuses the link after it", async () => {
		const instant = new Date(Date.now() + 2500);
		const link = await issue({ expiry: { kind: "date", date: instant.toISOString() } });

		expect(link.expiresAt).toEqual(instant);
		expect((await rowOf(link.clientId)).expiresAt).toEqual(instant);
		expect(await shareService.resolveAccess(link.token)).not.toBeNull();

		await new Promise((resolve) => setTimeout(resolve, 2600));

		expect(await shareService.resolveAccess(link.token)).toBeNull();
	});

	it("stores no expiry at all for a link that never expires, and defaults to thirty days", async () => {
		const forever = await issue({ expiry: { kind: "never" } });
		const standard = await issue();

		expect((await rowOf(forever.clientId)).expiresAt).toBeNull();
		const stored = (await rowOf(standard.clientId)).expiresAt;
		expect(Math.abs((stored?.getTime() ?? 0) - (Date.now() + 30 * DAY_MS))).toBeLessThan(10_000);
		expect(await shareService.resolveAccess(forever.token)).not.toBeNull();
	});

	it("stops admitting a revoked token, keeps the first revocation time, and revives only under a new secret", async () => {
		const link = await issue();

		await shareService.revokeLink({ organizationId: orgA, clientId: link.clientId });
		const revokedAt = (await rowOf(link.clientId)).revokedAt;
		await shareService.revokeLink({ organizationId: orgA, clientId: link.clientId });

		expect(revokedAt).toBeInstanceOf(Date);
		expect((await rowOf(link.clientId)).revokedAt).toEqual(revokedAt);
		expect(await shareService.resolveAccess(link.token)).toBeNull();

		const replacement = await shareService.regenerateLink({ organizationId: orgA, clientId: link.clientId });
		expect(await shareService.resolveAccess(link.token)).toBeNull();
		expect(await shareService.resolveAccess(replacement.token)).not.toBeNull();
		expect((await rowOf(link.clientId)).revokedAt).toBeNull();
	});

	it("invalidates the old secret the moment it is regenerated", async () => {
		const link = await issue();
		const replacement = await shareService.regenerateLink({ organizationId: orgA, clientId: link.clientId });

		expect(replacement.token).not.toBe(link.token);
		expect(await shareService.resolveAccess(link.token)).toBeNull();
		expect(await shareService.resolveAccess(replacement.token)).not.toBeNull();
		expect((await rowOf(link.clientId)).tokenHash).toBe(sha256(replacement.token));
	});

	it("will not extend a revoked link, but will extend a live one", async () => {
		const live = await issue({ expiry: { kind: "days", days: 7 } });
		const dead = await issue();
		await shareService.revokeLink({ organizationId: orgA, clientId: dead.clientId });

		const { expiresAt } = await shareService.updateExpiry({
			organizationId: orgA,
			clientId: live.clientId,
			expiry: { kind: "days", days: 90 },
		});

		expect(expiresAt && expiresAt.getTime() - Date.now()).toBeGreaterThan(89 * DAY_MS);
		await expect(
			shareService.updateExpiry({ organizationId: orgA, clientId: dead.clientId, expiry: { kind: "never" } }),
		).rejects.toBeInstanceOf(ShareInputError);
	});
});

describe("organization boundaries in the database", () => {
	it("refuses another organization's brand and leaves no half-made client behind", async () => {
		const before = await db.select().from(clients).where(eq(clients.organizationId, orgA));

		await expect(
			shareService.createLink({ organizationId: orgA, name: "Nope", brandIds: [brandA1, brandB] }),
		).rejects.toBeInstanceOf(ShareInputError);

		expect(await db.select().from(clients).where(eq(clients.organizationId, orgA))).toHaveLength(before.length);
	});

	it("cannot be steered at another organization's client", async () => {
		const link = await issue();

		await expect(shareService.revokeLink({ organizationId: orgB, clientId: link.clientId })).rejects.toBeInstanceOf(
			ShareNotFoundError,
		);
		await expect(shareService.regenerateLink({ organizationId: orgB, clientId: link.clientId })).rejects.toBeInstanceOf(
			ShareNotFoundError,
		);
		await expect(
			shareService.setBrands({ organizationId: orgB, clientId: link.clientId, brandIds: [brandB] }),
		).rejects.toBeInstanceOf(ShareNotFoundError);
		expect(await shareService.resolveAccess(link.token)).not.toBeNull();
	});

	it("ignores an assignment to another organization's brand, which the table itself would allow", async () => {
		const link = await issue({ brandIds: [brandA1] });
		await db.insert(clientBrands).values({ clientId: link.clientId, brandId: brandB });

		const access = await shareService.resolveAccess(link.token);

		expect(access?.brandIds).toEqual([brandA1]);
	});

	it("admits nothing to a client whose only brand belongs to someone else", async () => {
		const link = await issue({ brandIds: [brandA1] });
		await db.delete(clientBrands).where(eq(clientBrands.clientId, link.clientId));
		await db.insert(clientBrands).values({ clientId: link.clientId, brandId: brandB });

		expect(await shareService.resolveAccess(link.token)).toBeNull();
	});

	it("replaces the brands in one step, and keeps the old ones when the new set is refused", async () => {
		const link = await issue({ brandIds: [brandA1] });

		await expect(
			shareService.setBrands({ organizationId: orgA, clientId: link.clientId, brandIds: [brandA2, brandB] }),
		).rejects.toBeInstanceOf(ShareInputError);
		expect((await shareService.resolveAccess(link.token))?.brandIds).toEqual([brandA1]);

		await shareService.setBrands({ organizationId: orgA, clientId: link.clientId, brandIds: [brandA2] });
		expect((await shareService.resolveAccess(link.token))?.brandIds).toEqual([brandA2]);
	});

	it("stops admitting a client once its only brand is deleted", async () => {
		const brandId = `brand-${randomUUID()}`;
		await db.insert(brands).values({
			id: brandId,
			organizationId: orgA,
			name: "Short Lived",
			website: "https://short.example",
			additionalDomains: [],
			onboarded: true,
		});
		const link = await issue({ brandIds: [brandId] });
		expect(await shareService.resolveAccess(link.token)).not.toBeNull();

		await db.delete(brands).where(eq(brands.id, brandId));

		expect(await shareService.resolveAccess(link.token)).toBeNull();
		expect(await db.select().from(clientBrands).where(eq(clientBrands.clientId, link.clientId))).toHaveLength(0);
	});

	it("takes a client's assignments with it when the client is deleted", async () => {
		const link = await issue({ brandIds: [brandA1, brandA2] });

		await db.delete(clients).where(eq(clients.id, link.clientId));

		expect(await db.select().from(clientBrands).where(eq(clientBrands.clientId, link.clientId))).toHaveLength(0);
	});
});

describe("listing clients from the database", () => {
	it("lists an organization's clients with their brands, and never another's", async () => {
		const mine = await issue({ name: "Listed Mine", brandIds: [brandA1, brandA2] });
		const theirs = await shareService.createLink({ organizationId: orgB, name: "Listed Theirs", brandIds: [brandB] });
		clientIds.push(theirs.clientId);

		const listedA = await shareService.listLinks(orgA);
		const listedB = await shareService.listLinks(orgB);

		expect(listedA.find((link) => link.id === mine.clientId)?.brandIds.sort()).toEqual([brandA1, brandA2].sort());
		expect(listedA.some((link) => link.id === theirs.clientId)).toBe(false);
		expect(listedB.map((link) => link.id)).toContain(theirs.clientId);
		expect(listedB.some((link) => link.id === mine.clientId)).toBe(false);
	});

	it("does not list a stray assignment to another organization's brand", async () => {
		const link = await issue({ name: "Listed Stray", brandIds: [brandA1] });
		await db.insert(clientBrands).values({ clientId: link.clientId, brandId: brandB });

		expect((await shareService.listLinks(orgA)).find((row) => row.id === link.clientId)?.brandIds).toEqual([brandA1]);
	});

	it("reports status and the last use without exposing the secret", async () => {
		const live = await issue({ name: "Listed Live" });
		const gone = await issue({ name: "Listed Gone" });
		await shareService.revokeLink({ organizationId: orgA, clientId: gone.clientId });
		await shareService.resolveAccess(live.token);

		const listed = await shareService.listLinks(orgA);

		expect(listed.find((row) => row.id === live.clientId)).toMatchObject({
			status: "active",
			lastUsedAt: expect.any(Date),
		});
		expect(listed.find((row) => row.id === gone.clientId)).toMatchObject({ status: "revoked" });
		expect(JSON.stringify(listed)).not.toContain(live.token);
		expect(JSON.stringify(listed)).not.toMatch(/token/i);
	});

	it("offers only the organization's own brands for sharing", async () => {
		const offered = (await shareService.listShareableBrands(orgA)).map((brand) => brand.id);

		expect(offered).toEqual(expect.arrayContaining([brandA1, brandA2]));
		expect(offered).not.toContain(brandB);
	});

	it("keeps a client with no brands left in the list, so it can be fixed or revoked", async () => {
		const brandId = `brand-${randomUUID()}`;
		await db.insert(brands).values({
			id: brandId,
			organizationId: orgA,
			name: "Listed Short Lived",
			website: "https://listed-short.example",
			additionalDomains: [],
			onboarded: true,
		});
		const link = await issue({ name: "Listed Orphan", brandIds: [brandId] });
		await db.delete(brands).where(eq(brands.id, brandId));

		const listed = (await shareService.listLinks(orgA)).find((row) => row.id === link.clientId);

		expect(listed).toMatchObject({ brandIds: [], status: "active" });
	});
});

describe("what the tables themselves refuse", () => {
	const row = (tokenHash: string) => ({ organizationId: orgA, name: "Direct", tokenHash });

	it("rejects a stored value that is not a SHA-256 digest, so a raw token cannot be saved by mistake", async () => {
		await expect(db.insert(clients).values(row(generateShareToken()))).rejects.toThrow();
		await expect(db.insert(clients).values(row(sha256("x").toUpperCase()))).rejects.toThrow();
	});

	it("rejects two clients with the same hash", async () => {
		const hash = sha256(randomUUID());
		const [first] = await db.insert(clients).values(row(hash)).returning({ id: clients.id });
		clientIds.push(first.id);

		await expect(db.insert(clients).values(row(hash))).rejects.toThrow();
	});

	it("rejects a client for an organization that does not exist", async () => {
		await expect(
			db
				.insert(clients)
				.values({ organizationId: `missing-${randomUUID()}`, name: "Orphan", tokenHash: sha256(randomUUID()) }),
		).rejects.toThrow();
	});
});

describe("the attempt counter in the database", () => {
	const WINDOW = 15 * 60 * 1000;

	it("counts concurrent attempts without losing any", async () => {
		const key = limiterKey();
		const now = Date.now();

		const results = await Promise.all(Array.from({ length: 40 }, () => drizzleAttemptStore.hit(key, WINDOW, now)));

		expect(results.map((r) => r.count).sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
		expect(new Set(results.map((r) => r.windowStart))).toEqual(new Set([now]));
	});

	it("lets exactly the limit through when attempts arrive at once", async () => {
		const limiter = createAttemptLimiter(drizzleAttemptStore, { limit: 10, windowMs: WINDOW });
		const key = limiterKey();

		const outcomes = await Promise.all(Array.from({ length: 30 }, () => limiter.attempt(key)));

		expect(outcomes.filter((o) => o.allowed)).toHaveLength(10);
	});

	it("keeps the window's start while it runs, then opens a new one", async () => {
		const key = limiterKey();
		const start = Date.now() - 3 * WINDOW;

		await drizzleAttemptStore.hit(key, WINDOW, start);
		const within = await drizzleAttemptStore.hit(key, WINDOW, start + WINDOW - 1);
		const after = await drizzleAttemptStore.hit(key, WINDOW, start + WINDOW);

		expect(within).toEqual({ count: 2, windowStart: start });
		expect(after).toEqual({ count: 1, windowStart: start + WINDOW });
	});

	it("takes an attempt back, never below zero, and not from a finished window", async () => {
		const key = limiterKey();
		const now = Date.now();
		await drizzleAttemptStore.hit(key, WINDOW, now);
		await drizzleAttemptStore.hit(key, WINDOW, now);

		await drizzleAttemptStore.release(key, WINDOW, now);
		expect((await drizzleAttemptStore.hit(key, WINDOW, now)).count).toBe(2);

		for (let i = 0; i < 5; i++) await drizzleAttemptStore.release(key, WINDOW, now);
		expect((await drizzleAttemptStore.hit(key, WINDOW, now)).count).toBe(1);

		await drizzleAttemptStore.release(key, WINDOW, now + 2 * WINDOW);
		expect((await drizzleAttemptStore.hit(key, WINDOW, now)).count).toBe(2);
	});

	it("forgets old callers when a window opens, and leaves the rest of the table alone", async () => {
		const stale = limiterKey();
		const authKey = `auth-test-${randomUUID()}|/sign-in/email`;
		limiterKeys.push(authKey);
		const now = Date.now();
		await drizzleAttemptStore.hit(stale, WINDOW, now - 3 * WINDOW);
		await db.insert(rateLimit).values({ id: randomUUID(), key: authKey, count: 3, lastRequest: now - 3 * WINDOW });

		await drizzleAttemptStore.hit(limiterKey(), WINDOW, now);

		const keys = (await db.select({ key: rateLimit.key }).from(rateLimit).where(like(rateLimit.key, "%test-%"))).map(
			(r) => r.key,
		);
		expect(keys).not.toContain(stale);
		expect(keys).toContain(authKey);
	});
});
