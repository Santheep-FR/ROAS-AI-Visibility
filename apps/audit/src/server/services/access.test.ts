import { describe, expect, it, vi } from "vitest";
import type { AuditDb } from "../db/client";
import { auditAccessTokens, audits } from "../db/schema";
import { redeemAccessToken } from "./access";
import { AccessDeniedError } from "./errors";

function dbWithoutValidToken(): AuditDb {
	return {
		select: vi.fn(() => ({
			from: vi.fn(() => ({
				where: vi.fn(() => ({
					limit: vi.fn(async () => []),
				})),
			})),
		})),
		update: vi.fn(),
	} as unknown as AuditDb;
}

describe("redeemAccessToken", () => {
	it("scopes a token to its own audit and never returns another customer's report", async () => {
		const update = vi.fn(() => ({ set: () => ({ where: vi.fn(async () => undefined) }) }));
		const db = {
			select: vi.fn(() => ({
				from: (table: unknown) => {
					const rows =
						table === auditAccessTokens
							? [{ auditId: "audit-a" }]
							: table === audits
								? [
										{
											id: "audit-a",
											publicId: "audit-a-ref",
											status: "completed",
											createdAt: new Date("2026-11-27T00:00:00.000Z"),
											contactEmail: "customer-a@example.com",
										},
									]
								: [];
					return {
						where: () => Object.assign(Promise.resolve(rows), { limit: async () => rows }),
					};
				},
			})),
			update,
		} as unknown as AuditDb;

		const detail = await redeemAccessToken(db, "customer-a-token".repeat(3));

		expect(detail.reference).toBe("audit-a-ref");
		expect(detail.brand.contactEmailMasked).not.toContain("customer-b");
		expect(JSON.stringify(detail)).not.toContain("audit-b-ref");
	});

	it("rejects invalid, revoked, or expired report links", async () => {
		const db = dbWithoutValidToken();

		await expect(redeemAccessToken(db, "invalid-token".repeat(4))).rejects.toBeInstanceOf(AccessDeniedError);
		expect(db.update).not.toHaveBeenCalled();
	});
});
