/**
 * Who may read a brand's dashboard data, and what a client's share cookie can
 * never be used for.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	session: null as { user: { id: string } } | null,
	memberBrands: new Set<string>(),
	share: null as { clientId: string; brandIds: string[] } | null,
}));

vi.mock("@/lib/auth/helpers", () => ({
	getAuthSession: async () => state.session,
	requireBrandAccess: async (_userId: string, brandId: string) => {
		if (!state.memberBrands.has(brandId)) throw new Error("Forbidden: No access to this brand");
	},
}));

vi.mock("@/server/share-access.server", () => ({
	readShareAccess: async () => state.share,
}));

import { requireBrandReader } from "@/server/brand-reader.server";

beforeEach(() => {
	state.session = null;
	state.memberBrands = new Set();
	state.share = null;
});

describe("requireBrandReader", () => {
	it("admits a signed-in member of the brand's organization", async () => {
		state.session = { user: { id: "user-1" } };
		state.memberBrands = new Set(["brand-1"]);
		await expect(requireBrandReader("brand-1")).resolves.toEqual({ kind: "member", userId: "user-1" });
	});

	it("admits a client for a brand on their link", async () => {
		state.share = { clientId: "client-1", brandIds: ["brand-1", "brand-2"] };
		await expect(requireBrandReader("brand-2")).resolves.toEqual({ kind: "client", clientId: "client-1" });
	});

	it("refuses a client for a brand that is not on their link", async () => {
		state.share = { clientId: "client-1", brandIds: ["brand-1"] };
		await expect(requireBrandReader("brand-9")).rejects.toThrow("Forbidden: No access to this brand");
	});

	it("refuses a caller with neither a session nor a link", async () => {
		await expect(requireBrandReader("brand-1")).rejects.toThrow("Unauthorized: Authentication required");
	});

	it("stops admitting a client once their link is no longer valid", async () => {
		state.share = { clientId: "client-1", brandIds: ["brand-1"] };
		await expect(requireBrandReader("brand-1")).resolves.toMatchObject({ kind: "client" });

		state.share = null;
		await expect(requireBrandReader("brand-1")).rejects.toThrow("Unauthorized: Authentication required");
	});

	it("lets a member without access to a brand fall back to a valid link for it", async () => {
		state.session = { user: { id: "user-1" } };
		state.share = { clientId: "client-1", brandIds: ["brand-1"] };
		await expect(requireBrandReader("brand-1")).resolves.toMatchObject({ kind: "client" });
	});

	it("reports the member's refusal when neither identity covers the brand", async () => {
		state.session = { user: { id: "user-1" } };
		await expect(requireBrandReader("brand-1")).rejects.toThrow("Forbidden: No access to this brand");
	});
});

describe("what a client link may reach", () => {
	// Reader access means "a client may see this", so it must never gate a function that changes data.
	it("is only used by server functions that read", () => {
		const dir = join(__dirname, "..");
		const offenders: string[] = [];

		for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
			const source = readFileSync(join(dir, file), "utf8");
			const [, ...functions] = source.split("createServerFn({ method: ");
			for (const body of functions) {
				if (!body.includes("requireBrandReader(")) continue;
				if (!body.startsWith('"GET"')) offenders.push(file);
			}
		}

		expect(offenders).toEqual([]);
	});
});
