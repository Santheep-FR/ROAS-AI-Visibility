/**
 * What a client's browser is given and what it is admitted to afterwards:
 * redeeming the link for a cookie, and re-checking that cookie against current
 * state on each later request.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { createMemoryStore } from "@/lib/share/__tests__/memory-store";
import { ShareNotFoundError } from "@/lib/share/errors";
import { generateShareToken } from "@/lib/share/token";
import {
	clearShareCookie,
	readShareAccess,
	redeemShareToken,
	requireShareAccess,
	requireShareBrand,
} from "@/server/share-access.server";
import { shareService } from "@/server/share-service.server";

const DAY_MS = 24 * 60 * 60 * 1000;

const http = vi.hoisted(() => ({
	cookies: new Map<string, string>(),
	cookieOptions: new Map<string, Record<string, unknown>>(),
	headers: new Map<string, string>(),
	requestHeaders: new Map<string, string>(),
	ip: "198.51.100.1",
}));

vi.mock("@/server/share-rate-limit.server", async () => {
	const { createAttemptLimiter, SHARE_ATTEMPT_LIMIT } = await import("@/lib/share/rate-limit");
	const { createMemoryAttemptStore } = await import("@/lib/share/__tests__/memory-attempt-store");
	return {
		SHARE_KEY_PREFIX: "share:",
		shareAttemptLimiter: createAttemptLimiter(createMemoryAttemptStore().store, SHARE_ATTEMPT_LIMIT, () => Date.now()),
	};
});

vi.mock("@tanstack/react-start/server", () => ({
	getRequestHeader: (name: string) => http.requestHeaders.get(name.toLowerCase()),
	getRequestIP: () => http.ip,
	getCookie: (name: string) => http.cookies.get(name),
	setCookie: (name: string, value: string, options: Record<string, unknown>) => {
		http.cookies.set(name, value);
		http.cookieOptions.set(name, options);
	},
	deleteCookie: (name: string) => http.cookies.delete(name),
	setResponseHeader: (name: string, value: string) => http.headers.set(name, value),
}));

vi.mock("@/server/share-service.server", async () => {
	const { createMemoryStore } = await import("@/lib/share/__tests__/memory-store");
	const { createShareService } = await import("@/lib/share/service");
	const memory = createMemoryStore({ "brand-1": "org-a", "brand-2": "org-a", "brand-3": "org-a" });
	return { shareService: createShareService(memory.store), testMemory: memory };
});

async function memory() {
	const module = (await import("@/server/share-service.server")) as unknown as {
		testMemory: ReturnType<typeof createMemoryStore>;
	};
	return module.testMemory;
}

async function issue(options: Partial<Parameters<typeof shareService.createLink>[0]> = {}) {
	return shareService.createLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-1"], ...options });
}

let callers = 0;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-11-09T12:00:00.000Z"));
	http.cookies.clear();
	http.cookieOptions.clear();
	http.headers.clear();
	http.requestHeaders.clear();
	// The limiter outlives a test, so each one is a different caller.
	callers += 1;
	http.ip = `198.51.100.${callers}`;
	vi.stubEnv("APP_URL", "http://localhost:3000");
	vi.stubEnv("VITE_APP_URL", "");
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

describe("redeeming a link", () => {
	it("sets a cookie and sends the client to a URL without the secret", async () => {
		const link = await issue();

		const result = await redeemShareToken(link.token);

		expect(result).toEqual({ ok: true, redirectTo: "/client" });
		expect(result).not.toHaveProperty("token");
		expect(JSON.stringify(result)).not.toContain(link.token);
		expect(http.cookies.get("share_access")).toBe(link.token);
	});

	it("makes the cookie unreadable to scripts, lax, site-wide, and gone when the link is", async () => {
		const link = await issue({ expiry: { kind: "days", days: 7 } });

		await redeemShareToken(link.token);

		expect(http.cookieOptions.get("share_access")).toEqual({
			httpOnly: true,
			secure: false,
			sameSite: "lax",
			path: "/",
			expires: new Date(Date.now() + 7 * DAY_MS),
		});
	});

	it("marks the cookie secure when the app is served over https", async () => {
		vi.stubEnv("APP_URL", "https://dashboard.example.com");
		const link = await issue();

		await redeemShareToken(link.token);

		expect(http.cookieOptions.get("share_access")?.secure).toBe(true);
	});

	it("bounds the cookie of a link that never expires", async () => {
		const link = await issue({ expiry: { kind: "never" } });

		await redeemShareToken(link.token);

		expect(http.cookieOptions.get("share_access")?.expires).toEqual(new Date(Date.now() + 30 * DAY_MS));
	});

	it("keeps the secret out of referrers, caches and search indexes", async () => {
		const link = await issue();

		await redeemShareToken(link.token);

		expect(http.headers.get("Referrer-Policy")).toBe("no-referrer");
		expect(http.headers.get("Cache-Control")).toBe("no-store");
		expect(http.headers.get("X-Robots-Tag")).toContain("noindex");
	});

	it("gives an unknown, revoked and expired link the same plain refusal, and no cookie", async () => {
		const revoked = await issue();
		const expired = await issue({ expiry: { kind: "days", days: 7 } });
		await shareService.revokeLink({ organizationId: "org-a", clientId: revoked.clientId });
		vi.setSystemTime(new Date(Date.now() + 8 * DAY_MS));

		for (const token of [revoked.token, expired.token, generateShareToken(), "garbage", ""]) {
			http.headers.clear();
			await expect(redeemShareToken(token)).resolves.toEqual({ ok: false });
			expect(http.headers.get("Referrer-Policy")).toBe("no-referrer");
		}
		expect(http.cookies.has("share_access")).toBe(false);
	});
});

describe("a client returning with the cookie", () => {
	it("is admitted to the assigned brands", async () => {
		const link = await issue({ brandIds: ["brand-1", "brand-2"] });
		await redeemShareToken(link.token);

		const access = await readShareAccess();

		expect(access?.clientId).toBe(link.clientId);
		expect(access?.brandIds.slice().sort()).toEqual(["brand-1", "brand-2"]);
	});

	it("is not admitted without a cookie or with a forged one", async () => {
		await issue();

		expect(await readShareAccess()).toBeNull();
		http.cookies.set("share_access", generateShareToken());
		expect(await readShareAccess()).toBeNull();
		http.cookies.set("share_access", "not-a-token");
		expect(await readShareAccess()).toBeNull();
		await expect(requireShareAccess()).rejects.toBeInstanceOf(ShareNotFoundError);
	});

	it("is turned away on the next request once the link is revoked", async () => {
		const link = await issue();
		await redeemShareToken(link.token);
		expect(await readShareAccess()).not.toBeNull();

		await shareService.revokeLink({ organizationId: "org-a", clientId: link.clientId });

		expect(await readShareAccess()).toBeNull();
		await expect(requireShareAccess()).rejects.toBeInstanceOf(ShareNotFoundError);
	});

	it("is turned away once the link expires, however long the browser keeps the cookie", async () => {
		const link = await issue({ expiry: { kind: "days", days: 7 } });
		await redeemShareToken(link.token);

		vi.setSystemTime(new Date(Date.now() + 7 * DAY_MS - 1));
		expect(await readShareAccess()).not.toBeNull();

		vi.setSystemTime(new Date(Date.now() + 1));
		expect(await readShareAccess()).toBeNull();
	});

	it("is turned away once the link is regenerated, while the new secret works", async () => {
		const link = await issue();
		await redeemShareToken(link.token);

		const replacement = await shareService.regenerateLink({ organizationId: "org-a", clientId: link.clientId });

		expect(await readShareAccess()).toBeNull();
		await redeemShareToken(replacement.token);
		expect(await readShareAccess()).not.toBeNull();
	});

	it("follows a change of assigned brands at once", async () => {
		const link = await issue({ brandIds: ["brand-1"] });
		await redeemShareToken(link.token);

		await shareService.setBrands({ organizationId: "org-a", clientId: link.clientId, brandIds: ["brand-3"] });

		expect((await readShareAccess())?.brandIds).toEqual(["brand-3"]);
		await expect(requireShareBrand("brand-1")).rejects.toBeInstanceOf(ShareNotFoundError);
		await expect(requireShareBrand("brand-3")).resolves.toBeDefined();
	});

	it("can ask for an assigned brand, and for no other", async () => {
		const link = await issue({ brandIds: ["brand-1"] });
		await redeemShareToken(link.token);

		await expect(requireShareBrand("brand-1")).resolves.toMatchObject({ clientId: link.clientId });
		await expect(requireShareBrand("brand-2")).rejects.toBeInstanceOf(ShareNotFoundError);
		await expect(requireShareBrand("no-such-brand")).rejects.toBeInstanceOf(ShareNotFoundError);
	});

	it("is signed out by clearing the cookie, with the link itself left alone", async () => {
		const link = await issue();
		await redeemShareToken(link.token);

		clearShareCookie();

		expect(await readShareAccess()).toBeNull();
		expect((await memory()).client(link.clientId)?.revokedAt).toBeNull();
	});
});

describe("repeated misses on a link", () => {
	const forged = () => generateShareToken();

	async function missTimes(count: number) {
		for (let i = 0; i < count; i++) await redeemShareToken(forged());
	}

	it("lock the caller out after ten, even for a link that would have worked", async () => {
		const link = await issue();
		await missTimes(10);

		const result = await redeemShareToken(link.token);

		expect(result).toMatchObject({ ok: false, rateLimited: true });
		expect(http.cookies.has("share_access")).toBe(false);
		expect(Number(http.headers.get("Retry-After"))).toBeGreaterThan(0);
	});

	it("refuse a link that would have worked just as they refuse one that would not", async () => {
		const link = await issue();
		await missTimes(10);

		const valid = await redeemShareToken(link.token);
		const invalid = await redeemShareToken(forged());

		expect(valid).toEqual(invalid);
	});

	it("leave a different caller alone", async () => {
		const link = await issue();
		await missTimes(11);

		http.ip = "203.0.113.77";

		await expect(redeemShareToken(link.token)).resolves.toMatchObject({ ok: true });
	});

	it("let the caller back in once the quarter hour is over", async () => {
		const link = await issue();
		await missTimes(11);

		vi.setSystemTime(new Date(Date.now() + 15 * 60 * 1000));

		await expect(redeemShareToken(link.token)).resolves.toMatchObject({ ok: true });
	});

	it("are not offset by visits that worked", async () => {
		const link = await issue();
		await missTimes(9);
		for (let i = 0; i < 25; i++) await expect(redeemShareToken(link.token)).resolves.toMatchObject({ ok: true });

		await redeemShareToken(forged());

		await expect(redeemShareToken(link.token)).resolves.toMatchObject({ rateLimited: true });
	});

	it("are not spent by a visitor who only ever succeeds", async () => {
		const link = await issue();

		for (let i = 0; i < 40; i++) await expect(redeemShareToken(link.token)).resolves.toMatchObject({ ok: true });
	});

	it("are not counted when the text could never be a token", async () => {
		const link = await issue();
		for (let i = 0; i < 50; i++) await redeemShareToken(`not-a-token-${i}`);

		await expect(redeemShareToken(link.token)).resolves.toMatchObject({ ok: true });
	});

	it("cannot be spread across invented addresses", async () => {
		const link = await issue();
		for (let i = 0; i < 10; i++) {
			http.requestHeaders.set("x-forwarded-for", `192.0.2.${i}, 203.0.113.50`);
			await redeemShareToken(forged());
		}

		http.requestHeaders.set("x-forwarded-for", "192.0.2.200, 203.0.113.50");

		await expect(redeemShareToken(link.token)).resolves.toMatchObject({ rateLimited: true });
	});

	it("never take the dashboard from a client whose cookie still works", async () => {
		const link = await issue();
		await redeemShareToken(link.token);
		await missTimes(15);
		await expect(redeemShareToken(forged())).resolves.toMatchObject({ rateLimited: true });

		expect(http.cookies.get("share_access")).toBe(link.token);
		expect(await readShareAccess()).toMatchObject({ clientId: link.clientId });
	});

	it("are not added to by forged cookies, which are only dropped", async () => {
		const link = await issue();
		for (let i = 0; i < 30; i++) {
			http.cookies.set("share_access", forged());
			expect(await readShareAccess()).toBeNull();
			expect(http.cookies.has("share_access")).toBe(false);
		}

		await expect(redeemShareToken(link.token)).resolves.toMatchObject({ ok: true });
	});

	it("are cleared away with a cookie that is not even shaped like a token", async () => {
		http.cookies.set("share_access", "garbage");

		expect(await readShareAccess()).toBeNull();
		expect(http.cookies.has("share_access")).toBe(false);
	});
});
