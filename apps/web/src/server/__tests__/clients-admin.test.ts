/**
 * Who may manage client links. The service rules are covered in
 * lib/share/__tests__; here it runs against an in-memory store behind the real
 * administrator checks, with only the session lookup stubbed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { createMemoryStore } from "@/lib/share/__tests__/memory-store";
import { ShareNotFoundError } from "@/lib/share/errors";
import { hashShareToken } from "@/lib/share/token";
import {
	createClientLink,
	loadClientsPage,
	regenerateClientLink,
	revokeClientLink,
	setClientBrands,
	updateClientLinkExpiry,
} from "@/server/clients.server";

const session = vi.hoisted(() => ({
	userId: null as string | null,
	memberships: {} as Record<string, Record<string, string>>,
}));
const deployment = vi.hoisted(() => ({ readOnly: false }));

/** The secret is only ever handed out inside the URL, as its last path segment. */
const tokenOf = (link: { shareUrl: string }) => new URL(link.shareUrl).pathname.split("/").pop() as string;

vi.mock("@workspace/deployment", () => ({
	getDeployment: () => ({ features: { readOnly: deployment.readOnly } }),
}));
const cookieJar = vi.hoisted(() => ({ values: new Map<string, string>(), reads: 0 }));

vi.mock("@/lib/auth/helpers", () => ({
	requireAuthSession: async () => {
		if (!session.userId) throw new Error("Unauthorized: Authentication required");
		return { user: { id: session.userId } };
	},
	requireOrganization: async (userId: string, organizationId: string) => {
		const role = session.memberships[userId]?.[organizationId];
		if (!role) throw new Error("Forbidden: No access to this organization");
		return { id: organizationId, slug: organizationId, name: organizationId, role };
	},
}));

vi.mock("@/server/share-rate-limit.server", async () => {
	const { createAttemptLimiter, SHARE_ATTEMPT_LIMIT } = await import("@/lib/share/rate-limit");
	const { createMemoryAttemptStore } = await import("@/lib/share/__tests__/memory-attempt-store");
	return {
		SHARE_KEY_PREFIX: "share:",
		shareAttemptLimiter: createAttemptLimiter(createMemoryAttemptStore().store, SHARE_ATTEMPT_LIMIT),
	};
});

vi.mock("@tanstack/react-start/server", () => ({
	getRequest: () => new Request("http://app.test/"),
	getRequestHeader: () => undefined,
	getRequestIP: () => "198.51.100.1",
	getCookie: (name: string) => {
		cookieJar.reads += 1;
		return cookieJar.values.get(name);
	},
	setCookie: (name: string, value: string) => cookieJar.values.set(name, value),
	deleteCookie: (name: string) => cookieJar.values.delete(name),
	setResponseHeader: () => {},
}));

vi.mock("@/server/share-service.server", async () => {
	const { createMemoryStore } = await import("@/lib/share/__tests__/memory-store");
	const { createShareService } = await import("@/lib/share/service");
	const memory = createMemoryStore(
		{ "brand-1": "org-a", "brand-2": "org-a", "brand-b": "org-b" },
		{ "brand-1": "Alpha", "brand-2": "Beta", "brand-b": "Other Org Brand" },
	);
	return { shareService: createShareService(memory.store), testMemory: memory };
});

async function memory() {
	const module = (await import("@/server/share-service.server")) as unknown as {
		testMemory: ReturnType<typeof createMemoryStore>;
	};
	return module.testMemory;
}

beforeEach(() => {
	session.userId = "admin-a";
	session.memberships = {
		"admin-a": { "org-a": "admin" },
		"owner-a": { "org-a": "owner" },
		"member-a": { "org-a": "member" },
		"admin-b": { "org-b": "admin" },
	};
	cookieJar.values.clear();
	cookieJar.reads = 0;
	deployment.readOnly = false;
});

describe("managing client links as an organization administrator", () => {
	it("lets an admin and an owner create, extend, regenerate, reassign and revoke", async () => {
		for (const userId of ["admin-a", "owner-a"]) {
			session.userId = userId;
			const link = await createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-1"] });
			const ids = { organizationId: "org-a", clientId: link.clientId };

			await expect(updateClientLinkExpiry({ ...ids, expiry: { kind: "days", days: 60 } })).resolves.toBeDefined();
			await expect(setClientBrands({ ...ids, brandIds: ["brand-2"] })).resolves.toEqual({ updated: true });
			await expect(regenerateClientLink(ids)).resolves.toMatchObject({ clientId: link.clientId });
			await expect(revokeClientLink(ids)).resolves.toEqual({ revoked: true });
		}
	});

	it("hands the administrator a link that carries the secret, and nothing else about the record", async () => {
		const link = await createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-1"] });

		expect(Object.keys(link).sort()).toEqual(["clientId", "expiresAt", "shareUrl"]);
		expect(link.shareUrl).toMatch(/\/client\/[A-Za-z0-9_-]{43}$/);
		expect(link.expiresAt).toEqual(expect.any(String));
	});

	it("issues a different link on regeneration and keeps the old one's secret out of the new", async () => {
		const first = await createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-1"] });
		const second = await regenerateClientLink({ organizationId: "org-a", clientId: first.clientId });

		expect(tokenOf(second)).not.toBe(tokenOf(first));
		expect(second.clientId).toBe(first.clientId);
	});
});

describe("listing clients for the page", () => {
	it("shows an administrator their organization's clients with brand ids, status and dates, never a token or hash", async () => {
		const link = await createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-2", "brand-1"] });
		const revoked = await createClientLink({ organizationId: "org-a", name: "Gone", brandIds: ["brand-1"] });
		await revokeClientLink({ organizationId: "org-a", clientId: revoked.clientId });
		const page = await loadClientsPage("org-a");

		expect(page.canManage).toBe(true);
		expect(page.brands).toEqual([
			{ id: "brand-1", name: "Alpha" },
			{ id: "brand-2", name: "Beta" },
		]);
		expect(page.clients.map((client) => [client.name, client.status])).toEqual(
			expect.arrayContaining([
				["Acme", "active"],
				["Gone", "revoked"],
			]),
		);
		const acme = page.clients.find((client) => client.id === link.clientId);
		expect(acme?.brandIds.sort()).toEqual(["brand-1", "brand-2"]);
		expect(acme?.expiresAt).toEqual(link.expiresAt);
		expect(acme?.lastUsedAt).toBeNull();

		const serialized = JSON.stringify(page);
		expect(serialized).not.toContain(tokenOf(link));
		expect(serialized).not.toContain(hashShareToken(tokenOf(link)));
		expect(serialized).not.toMatch(/tokenHash|token_hash/);
	});

	it("only ever lists the caller's own organization", async () => {
		await createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-1"] });
		session.userId = "admin-b";
		await createClientLink({ organizationId: "org-b", name: "Other", brandIds: ["brand-b"] });

		const page = await loadClientsPage("org-b");

		expect(page.clients.map((client) => client.name)).toEqual(["Other"]);
		expect(page.brands).toEqual([{ id: "brand-b", name: "Other Org Brand" }]);
		await expect(loadClientsPage("org-a")).rejects.toThrow("Forbidden");
	});

	it("tells a member who is not an administrator nothing about the clients", async () => {
		await createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-1"] });
		session.userId = "member-a";

		await expect(loadClientsPage("org-a")).resolves.toEqual({
			organization: { id: "org-a", name: "org-a" },
			canManage: false,
			clients: [],
			brands: [],
		});
	});

	it("refuses a request with no session", async () => {
		session.userId = null;

		await expect(loadClientsPage("org-a")).rejects.toThrow("Unauthorized");
	});
});

describe("in a read-only deployment", () => {
	it("refuses every change, even from an administrator", async () => {
		const link = await createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-1"] });
		const rows = (await memory()).rowCount();
		deployment.readOnly = true;
		const ids = { organizationId: "org-a", clientId: link.clientId };

		for (const run of [
			() => createClientLink({ organizationId: "org-a", name: "Demo", brandIds: ["brand-1"] }),
			() => regenerateClientLink(ids),
			() => revokeClientLink(ids),
			() => updateClientLinkExpiry({ ...ids, expiry: { kind: "never" } }),
			() => setClientBrands({ ...ids, brandIds: ["brand-2"] }),
		]) {
			await expect(run()).rejects.toThrow("cannot be changed in this deployment");
		}

		expect((await memory()).rowCount()).toBe(rows);
		await expect(loadClientsPage("org-a")).resolves.toMatchObject({ canManage: true });
	});
});

describe("refusing anyone who is not that administrator", () => {
	const operations = (clientId: string, organizationId = "org-a") => ({
		create: () => createClientLink({ organizationId, name: "Intruder", brandIds: ["brand-1"] }),
		regenerate: () => regenerateClientLink({ organizationId, clientId }),
		revoke: () => revokeClientLink({ organizationId, clientId }),
		expiry: () => updateClientLinkExpiry({ organizationId, clientId, expiry: { kind: "never" } }),
		brands: () => setClientBrands({ organizationId, clientId, brandIds: ["brand-2"] }),
	});

	async function existingClient() {
		const link = await createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-1"] });
		return { ...link, rows: (await memory()).rowCount() };
	}

	it("refuses every operation without a signed-in session", async () => {
		const { clientId, rows, ...link } = await existingClient();
		const token = tokenOf(link);
		session.userId = null;

		for (const run of Object.values(operations(clientId))) {
			await expect(run()).rejects.toThrow("Unauthorized");
		}

		const store = await memory();
		expect(store.rowCount()).toBe(rows);
		expect(store.client(clientId)?.revokedAt).toBeNull();
		expect(store.client(clientId)?.tokenHash).toBe(hashShareToken(token));
	});

	it("refuses a signed-in user who is not in the organization", async () => {
		const { clientId, rows } = await existingClient();
		session.userId = "admin-b";

		for (const run of Object.values(operations(clientId))) {
			await expect(run()).rejects.toThrow("Forbidden");
		}

		expect((await memory()).rowCount()).toBe(rows);
	});

	it("refuses a member who is not an administrator", async () => {
		const { clientId, rows } = await existingClient();
		session.userId = "member-a";

		for (const run of Object.values(operations(clientId))) {
			await expect(run()).rejects.toThrow("Only organization admins");
		}

		const store = await memory();
		expect(store.rowCount()).toBe(rows);
		expect(store.client(clientId)?.revokedAt).toBeNull();
	});

	it("keeps an administrator of one organization out of another's clients", async () => {
		const { clientId, ...link } = await existingClient();
		const token = tokenOf(link);
		session.userId = "admin-b";

		for (const run of [
			() => regenerateClientLink({ organizationId: "org-b", clientId }),
			() => revokeClientLink({ organizationId: "org-b", clientId }),
			() => updateClientLinkExpiry({ organizationId: "org-b", clientId, expiry: { kind: "never" } }),
			() => setClientBrands({ organizationId: "org-b", clientId, brandIds: ["brand-b"] }),
		]) {
			await expect(run()).rejects.toBeInstanceOf(ShareNotFoundError);
		}

		const store = await memory();
		expect(store.client(clientId)?.revokedAt).toBeNull();
		expect(store.client(clientId)?.expiresAt).not.toBeNull();
		expect(store.client(clientId)?.tokenHash).toBe(hashShareToken(token));
	});

	it("will not let an administrator assign another organization's brand", async () => {
		await expect(createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-b"] })).rejects.toThrow(
			"cannot be shared",
		);
	});

	it("names the organization from the session's membership, never the request alone", async () => {
		session.userId = "admin-a";

		await expect(createClientLink({ organizationId: "org-b", name: "Acme", brandIds: ["brand-b"] })).rejects.toThrow(
			"Forbidden",
		);
	});
});

describe("a client's share cookie", () => {
	it("authorizes none of the administrator operations", async () => {
		const link = await createClientLink({ organizationId: "org-a", name: "Acme", brandIds: ["brand-1"] });
		const { redeemShareToken } = await import("@/server/share-access.server");
		const token = tokenOf(link);
		await expect(redeemShareToken(token)).resolves.toEqual({ ok: true, redirectTo: "/client" });
		expect(cookieJar.values.get("share_access")).toBe(token);

		const rowsBefore = (await memory()).rowCount();
		session.userId = null;
		cookieJar.reads = 0;
		const ids = { organizationId: "org-a", clientId: link.clientId };
		for (const run of [
			() => createClientLink({ organizationId: "org-a", name: "Via Cookie", brandIds: ["brand-1"] }),
			() => regenerateClientLink(ids),
			() => revokeClientLink(ids),
			() => updateClientLinkExpiry({ ...ids, expiry: { kind: "never" } }),
			() => setClientBrands({ ...ids, brandIds: ["brand-2"] }),
		]) {
			await expect(run()).rejects.toThrow("Unauthorized");
		}

		expect(cookieJar.reads).toBe(0);
		const store = await memory();
		expect(store.rowCount()).toBe(rowsBefore);
		expect(store.client(link.clientId)?.revokedAt).toBeNull();
		expect(store.client(link.clientId)?.tokenHash).toBe(hashShareToken(token));
		expect(store.client(link.clientId)?.expiresAt?.toISOString()).toBe(link.expiresAt);
	});
});
