import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { ShareInputError, ShareNotFoundError } from "../errors";
import { createShareService, requireAssignedBrand } from "../service";
import { generateShareToken, hashShareToken } from "../token";
import { createMemoryStore } from "./memory-store";

const DAY_MS = 24 * 60 * 60 * 1000;
const ORG = "org-a";
const OTHER_ORG = "org-b";

let clock: Date;
let memory: ReturnType<typeof createMemoryStore>;
let service: ReturnType<typeof createShareService>;

function advance(ms: number) {
	clock = new Date(clock.getTime() + ms);
}

beforeEach(() => {
	clock = new Date("2026-11-09T12:00:00.000Z");
	memory = createMemoryStore({ "brand-1": ORG, "brand-2": ORG, "brand-3": ORG, "foreign-brand": OTHER_ORG });
	service = createShareService(memory.store, () => clock);
});

async function issue(overrides: Partial<Parameters<typeof service.createLink>[0]> = {}) {
	return service.createLink({ organizationId: ORG, name: "Acme", brandIds: ["brand-1"], ...overrides });
}

describe("issuing a link", () => {
	it("stores only the hash of the secret it returns", async () => {
		const link = await issue();

		const row = memory.client(link.clientId);
		expect(row?.tokenHash).toBe(hashShareToken(link.token));
		expect(JSON.stringify(row)).not.toContain(link.token);
	});

	it("expires in 30 days unless told otherwise", async () => {
		const link = await issue();

		expect(link.expiresAt).toEqual(new Date(clock.getTime() + 30 * DAY_MS));
		expect(memory.client(link.clientId)?.expiresAt).toEqual(link.expiresAt);
	});

	it("honours a preset, a custom date and no expiry", async () => {
		expect((await issue({ expiry: { kind: "days", days: 7 } })).expiresAt).toEqual(
			new Date(clock.getTime() + 7 * DAY_MS),
		);
		expect((await issue({ expiry: { kind: "date", date: "2026-12-31" } })).expiresAt).toEqual(
			new Date("2026-12-31T23:59:59.999Z"),
		);
		const forever = await issue({ expiry: { kind: "never" } });
		expect(forever.expiresAt).toBeNull();
		expect(memory.client(forever.clientId)?.expiresAt).toBeNull();
	});

	it("refuses a past or invalid custom date without creating anything", async () => {
		await expect(issue({ expiry: { kind: "date", date: "2026-11-01" } })).rejects.toThrow(ShareInputError);
		await expect(issue({ expiry: { kind: "date", date: "soon" } })).rejects.toThrow(ShareInputError);
		expect(memory.rowCount()).toBe(0);
	});

	it("gives every link its own secret", async () => {
		const first = await issue();
		const second = await issue();

		expect(first.token).not.toBe(second.token);
		expect(first.clientId).not.toBe(second.clientId);
	});

	it("needs a name and at least one brand", async () => {
		await expect(issue({ name: "   " })).rejects.toThrow(ShareInputError);
		await expect(issue({ name: "x".repeat(101) })).rejects.toThrow(ShareInputError);
		await expect(issue({ brandIds: [] })).rejects.toThrow(ShareInputError);
		expect(memory.rowCount()).toBe(0);
	});

	it("will not assign a brand from another organization, nor one that does not exist", async () => {
		await expect(issue({ brandIds: ["brand-1", "foreign-brand"] })).rejects.toThrow(ShareInputError);
		await expect(issue({ brandIds: ["no-such-brand"] })).rejects.toThrow(ShareInputError);
		expect(memory.rowCount()).toBe(0);
	});

	it("gives the same refusal for a foreign brand as for a missing one", async () => {
		const foreign = await issue({ brandIds: ["foreign-brand"] }).catch((error: Error) => error.message);
		const missing = await issue({ brandIds: ["no-such-brand"] }).catch((error: Error) => error.message);

		expect(foreign).toBe(missing);
	});
});

describe("admitting a token", () => {
	it("admits a valid token to exactly the assigned brands", async () => {
		const link = await issue({ brandIds: ["brand-1", "brand-2", "brand-1"] });

		const access = await service.resolveAccess(link.token);

		expect(access).toMatchObject({ clientId: link.clientId, clientName: "Acme", organizationId: ORG });
		expect(access?.brandIds.slice().sort()).toEqual(["brand-1", "brand-2"]);
		expect(access?.expiresAt).toEqual(link.expiresAt);
	});

	it("turns away anything that is not an issued token", async () => {
		await issue();

		expect(await service.resolveAccess(generateShareToken())).toBeNull();
		expect(await service.resolveAccess("not-a-token")).toBeNull();
		expect(await service.resolveAccess("")).toBeNull();
		expect(await service.resolveAccess(undefined)).toBeNull();
	});

	it("does not accept the stored hash in place of the token", async () => {
		const link = await issue();

		expect(await service.resolveAccess(hashShareToken(link.token))).toBeNull();
	});

	it("admits until the very moment of expiry, then stops", async () => {
		const link = await issue({ expiry: { kind: "days", days: 7 } });

		advance(7 * DAY_MS - 1);
		expect(await service.resolveAccess(link.token)).not.toBeNull();

		advance(1);
		expect(await service.resolveAccess(link.token)).toBeNull();
	});

	it("never stops admitting a link without an expiry", async () => {
		const link = await issue({ expiry: { kind: "never" } });

		advance(10 * 365 * DAY_MS);

		expect(await service.resolveAccess(link.token)).not.toBeNull();
	});

	it("stops admitting a revoked link on the very next check", async () => {
		const link = await issue();
		expect(await service.resolveAccess(link.token)).not.toBeNull();

		await service.revokeLink({ organizationId: ORG, clientId: link.clientId });

		expect(await service.resolveAccess(link.token)).toBeNull();
	});

	it("answers a revoked, expired and unknown token alike", async () => {
		const revoked = await issue();
		const expired = await issue({ expiry: { kind: "days", days: 7 } });
		await service.revokeLink({ organizationId: ORG, clientId: revoked.clientId });
		advance(8 * DAY_MS);

		const results = await Promise.all([
			service.resolveAccess(revoked.token),
			service.resolveAccess(expired.token),
			service.resolveAccess(generateShareToken()),
		]);

		expect(results).toEqual([null, null, null]);
	});

	it("only admits within the organization it is asked about", async () => {
		const link = await issue();

		expect(await service.resolveAccess(link.token, { organizationId: ORG })).not.toBeNull();
		expect(await service.resolveAccess(link.token, { organizationId: OTHER_ORG })).toBeNull();
	});

	it("ignores a stray assignment to another organization's brand", async () => {
		const link = await issue({ brandIds: ["brand-1"] });
		memory.forceAssignment(link.clientId, "foreign-brand");

		const access = await service.resolveAccess(link.token);

		expect(access?.brandIds).toEqual(["brand-1"]);
	});

	it("refuses a client whose only assignment is another organization's brand", async () => {
		const link = await issue({ brandIds: ["brand-1"] });
		await memory.store.replaceBrands(link.clientId, ["foreign-brand"]);

		expect(await service.resolveAccess(link.token)).toBeNull();
	});

	it("records use, but at most every few minutes", async () => {
		const link = await issue();

		await service.resolveAccess(link.token);
		const firstUse = memory.client(link.clientId)?.lastUsedAt;
		expect(firstUse).toEqual(clock);

		advance(60 * 1000);
		await service.resolveAccess(link.token);
		expect(memory.client(link.clientId)?.lastUsedAt).toEqual(firstUse);

		advance(10 * 60 * 1000);
		await service.resolveAccess(link.token);
		expect(memory.client(link.clientId)?.lastUsedAt).toEqual(clock);
	});

	it("still admits when recording use fails", async () => {
		const link = await issue();
		memory.failLastUsedWrites();

		expect(await service.resolveAccess(link.token)).not.toBeNull();
	});
});

describe("regenerating a link", () => {
	it("stops the old token at once and admits the new one", async () => {
		const original = await issue();

		const replacement = await service.regenerateLink({ organizationId: ORG, clientId: original.clientId });

		expect(replacement.clientId).toBe(original.clientId);
		expect(replacement.token).not.toBe(original.token);
		expect(await service.resolveAccess(original.token)).toBeNull();
		expect(await service.resolveAccess(replacement.token)).not.toBeNull();
		expect(memory.client(original.clientId)?.tokenHash).toBe(hashShareToken(replacement.token));
	});

	it("revives a revoked link under the new secret only", async () => {
		const original = await issue();
		await service.revokeLink({ organizationId: ORG, clientId: original.clientId });

		const replacement = await service.regenerateLink({ organizationId: ORG, clientId: original.clientId });

		expect(await service.resolveAccess(original.token)).toBeNull();
		expect(await service.resolveAccess(replacement.token)).not.toBeNull();
		expect(memory.client(original.clientId)?.revokedAt).toBeNull();
	});

	it("starts a fresh expiry, 30 days by default", async () => {
		const original = await issue({ expiry: { kind: "days", days: 7 } });
		advance(8 * DAY_MS);
		expect(await service.resolveAccess(original.token)).toBeNull();

		const replacement = await service.regenerateLink({ organizationId: ORG, clientId: original.clientId });

		expect(replacement.expiresAt).toEqual(new Date(clock.getTime() + 30 * DAY_MS));
		expect(await service.resolveAccess(replacement.token)).not.toBeNull();
	});

	it("keeps the old secret working if the new expiry is invalid", async () => {
		const original = await issue();

		await expect(
			service.regenerateLink({
				organizationId: ORG,
				clientId: original.clientId,
				expiry: { kind: "date", date: "2020-01-01" },
			}),
		).rejects.toThrow(ShareInputError);

		expect(await service.resolveAccess(original.token)).not.toBeNull();
	});

	it("cannot reach a client of another organization", async () => {
		const original = await issue();

		await expect(service.regenerateLink({ organizationId: OTHER_ORG, clientId: original.clientId })).rejects.toThrow(
			ShareNotFoundError,
		);

		expect(await service.resolveAccess(original.token)).not.toBeNull();
	});

	it("will not issue a secret for a client with no brands", async () => {
		const original = await issue();
		await memory.store.replaceBrands(original.clientId, []);

		await expect(service.regenerateLink({ organizationId: ORG, clientId: original.clientId })).rejects.toThrow(
			ShareInputError,
		);
	});
});

describe("revoking a link", () => {
	it("keeps the first revocation time when repeated", async () => {
		const link = await issue();
		await service.revokeLink({ organizationId: ORG, clientId: link.clientId });
		const revokedAt = memory.client(link.clientId)?.revokedAt;
		expect(revokedAt).toEqual(clock);

		advance(DAY_MS);
		await service.revokeLink({ organizationId: ORG, clientId: link.clientId });

		expect(memory.client(link.clientId)?.revokedAt).toEqual(revokedAt);
	});

	it("cannot reach a client of another organization", async () => {
		const link = await issue();

		await expect(service.revokeLink({ organizationId: OTHER_ORG, clientId: link.clientId })).rejects.toThrow(
			ShareNotFoundError,
		);

		expect(await service.resolveAccess(link.token)).not.toBeNull();
	});

	it("reports a client that does not exist the same way", async () => {
		await expect(service.revokeLink({ organizationId: ORG, clientId: randomUUID() })).rejects.toThrow(
			ShareNotFoundError,
		);
	});
});

describe("changing the expiry of a live link", () => {
	it("extends it under the same secret", async () => {
		const link = await issue({ expiry: { kind: "days", days: 7 } });
		advance(6 * DAY_MS);

		const { expiresAt } = await service.updateExpiry({
			organizationId: ORG,
			clientId: link.clientId,
			expiry: { kind: "days", days: 60 },
		});

		expect(expiresAt).toEqual(new Date(clock.getTime() + 60 * DAY_MS));
		advance(10 * DAY_MS);
		expect(await service.resolveAccess(link.token)).not.toBeNull();
	});

	it("can end a link early or make it permanent", async () => {
		const link = await issue();

		await service.updateExpiry({ organizationId: ORG, clientId: link.clientId, expiry: { kind: "never" } });
		expect(memory.client(link.clientId)?.expiresAt).toBeNull();

		await service.updateExpiry({
			organizationId: ORG,
			clientId: link.clientId,
			expiry: { kind: "date", date: "2026-11-10" },
		});
		advance(2 * DAY_MS);
		expect(await service.resolveAccess(link.token)).toBeNull();
	});

	it("will not bring a revoked link back", async () => {
		const link = await issue();
		await service.revokeLink({ organizationId: ORG, clientId: link.clientId });

		await expect(
			service.updateExpiry({ organizationId: ORG, clientId: link.clientId, expiry: { kind: "days", days: 90 } }),
		).rejects.toThrow(ShareInputError);

		expect(await service.resolveAccess(link.token)).toBeNull();
	});

	it("will not bring an expired link back", async () => {
		const link = await issue({ expiry: { kind: "days", days: 7 } });
		advance(8 * DAY_MS);

		await expect(
			service.updateExpiry({ organizationId: ORG, clientId: link.clientId, expiry: { kind: "days", days: 90 } }),
		).rejects.toThrow(ShareInputError);

		expect(await service.resolveAccess(link.token)).toBeNull();
	});

	it("rejects a past date and leaves the expiry as it was", async () => {
		const link = await issue();
		const before = memory.client(link.clientId)?.expiresAt;

		await expect(
			service.updateExpiry({
				organizationId: ORG,
				clientId: link.clientId,
				expiry: { kind: "date", date: "2026-01-01" },
			}),
		).rejects.toThrow(ShareInputError);

		expect(memory.client(link.clientId)?.expiresAt).toEqual(before);
	});

	it("cannot reach a client of another organization", async () => {
		const link = await issue();

		await expect(
			service.updateExpiry({ organizationId: OTHER_ORG, clientId: link.clientId, expiry: { kind: "never" } }),
		).rejects.toThrow(ShareNotFoundError);
	});
});

describe("changing a client's brands", () => {
	it("replaces the set, and access follows at once", async () => {
		const link = await issue({ brandIds: ["brand-1"] });

		await service.setBrands({ organizationId: ORG, clientId: link.clientId, brandIds: ["brand-2", "brand-3"] });

		const access = await service.resolveAccess(link.token);
		expect(access?.brandIds.slice().sort()).toEqual(["brand-2", "brand-3"]);
	});

	it("rejects another organization's brand and keeps what was assigned", async () => {
		const link = await issue({ brandIds: ["brand-1"] });

		await expect(
			service.setBrands({ organizationId: ORG, clientId: link.clientId, brandIds: ["brand-2", "foreign-brand"] }),
		).rejects.toThrow(ShareInputError);
		await expect(service.setBrands({ organizationId: ORG, clientId: link.clientId, brandIds: [] })).rejects.toThrow(
			ShareInputError,
		);

		expect((await service.resolveAccess(link.token))?.brandIds).toEqual(["brand-1"]);
	});

	it("cannot reach a client of another organization", async () => {
		const link = await issue();

		await expect(
			service.setBrands({ organizationId: OTHER_ORG, clientId: link.clientId, brandIds: ["foreign-brand"] }),
		).rejects.toThrow(ShareNotFoundError);
	});
});

describe("checking a brand against the client's access", () => {
	it("passes an assigned brand and treats any other as not found", async () => {
		const link = await issue({ brandIds: ["brand-1"] });
		const access = await service.resolveAccess(link.token);
		if (!access) throw new Error("expected access");

		expect(() => requireAssignedBrand(access, "brand-1")).not.toThrow();
		expect(() => requireAssignedBrand(access, "brand-2")).toThrow(ShareNotFoundError);
		expect(() => requireAssignedBrand(access, "foreign-brand")).toThrow(ShareNotFoundError);
	});
});
