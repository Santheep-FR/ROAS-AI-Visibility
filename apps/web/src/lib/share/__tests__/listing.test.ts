import { beforeEach, describe, expect, it } from "vitest";
import { createShareService } from "../service";
import { createMemoryStore } from "./memory-store";

const DAY_MS = 24 * 60 * 60 * 1000;
const ORG = "org-a";
const OTHER_ORG = "org-b";

let clock: Date;
let memory: ReturnType<typeof createMemoryStore>;
let service: ReturnType<typeof createShareService>;

beforeEach(() => {
	clock = new Date("2026-11-09T12:00:00.000Z");
	memory = createMemoryStore(
		{ "brand-1": ORG, "brand-2": ORG, "foreign-brand": OTHER_ORG },
		{ "brand-1": "Zeta", "brand-2": "Alpha", "foreign-brand": "Foreign" },
	);
	service = createShareService(memory.store, () => clock);
});

function issue(name: string, overrides: Partial<Parameters<typeof service.createLink>[0]> = {}) {
	return service.createLink({ organizationId: ORG, name, brandIds: ["brand-1"], ...overrides });
}

describe("listing an organization's clients", () => {
	it("lists only that organization's clients", async () => {
		await issue("Acme");
		await service.createLink({ organizationId: OTHER_ORG, name: "Elsewhere", brandIds: ["foreign-brand"] });

		expect((await service.listLinks(ORG)).map((link) => link.name)).toEqual(["Acme"]);
		expect((await service.listLinks(OTHER_ORG)).map((link) => link.name)).toEqual(["Elsewhere"]);
	});

	it("puts the newest first", async () => {
		await issue("First");
		clock = new Date(clock.getTime() + DAY_MS);
		await issue("Second");

		expect((await service.listLinks(ORG)).map((link) => link.name)).toEqual(["Second", "First"]);
	});

	it("reports each link as active, expired or revoked as of now", async () => {
		await issue("Live", { expiry: { kind: "never" } });
		await issue("Short", { expiry: { kind: "days", days: 7 } });
		const gone = await issue("Gone", { expiry: { kind: "never" } });
		await service.revokeLink({ organizationId: ORG, clientId: gone.clientId });
		clock = new Date(clock.getTime() + 8 * DAY_MS);

		const statuses = Object.fromEntries((await service.listLinks(ORG)).map((link) => [link.name, link.status]));

		expect(statuses).toEqual({ Live: "active", Short: "expired", Gone: "revoked" });
	});

	it("keeps a link that is expired and revoked reading as revoked", async () => {
		const link = await issue("Both", { expiry: { kind: "days", days: 7 } });
		await service.revokeLink({ organizationId: ORG, clientId: link.clientId });
		clock = new Date(clock.getTime() + 8 * DAY_MS);

		expect((await service.listLinks(ORG))[0]?.status).toBe("revoked");
	});

	it("shows the assigned brands, expiry and last use", async () => {
		const link = await issue("Acme", { brandIds: ["brand-1", "brand-2"], expiry: { kind: "days", days: 15 } });
		await service.resolveAccess(link.token);

		const [listed] = await service.listLinks(ORG);

		expect(listed?.brandIds.sort()).toEqual(["brand-1", "brand-2"]);
		expect(listed?.expiresAt).toEqual(new Date(clock.getTime() + 15 * DAY_MS));
		expect(listed?.lastUsedAt).toEqual(clock);
	});

	it("never carries a secret or its hash", async () => {
		const link = await issue("Acme");

		const serialized = JSON.stringify(await service.listLinks(ORG));

		expect(serialized).not.toContain(link.token);
		expect(serialized).not.toMatch(/token/i);
	});

	it("ignores an assignment to another organization's brand", async () => {
		const link = await issue("Acme");
		memory.forceAssignment(link.clientId, "foreign-brand");

		expect((await service.listLinks(ORG))[0]?.brandIds).toEqual(["brand-1"]);
	});

	it("is empty for an organization with no clients", async () => {
		expect(await service.listLinks(ORG)).toEqual([]);
	});
});

describe("offering brands to share", () => {
	it("offers only the organization's own brands, by name", async () => {
		expect(await service.listShareableBrands(ORG)).toEqual([
			{ id: "brand-2", name: "Alpha" },
			{ id: "brand-1", name: "Zeta" },
		]);
		expect(await service.listShareableBrands(OTHER_ORG)).toEqual([{ id: "foreign-brand", name: "Foreign" }]);
	});
});
