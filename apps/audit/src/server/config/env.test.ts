import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditConfigError, requireAuditDatabaseUrl } from "./env";

describe("requireAuditDatabaseUrl", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("does not fall back to the Product A database URL", () => {
		vi.stubEnv("DATABASE_URL", "postgres://product-a:secret@127.0.0.1:5432/product_a");
		vi.stubEnv("AUDIT_DATABASE_URL", undefined);

		expect(() => requireAuditDatabaseUrl()).toThrowError(AuditConfigError);
		expect(() => requireAuditDatabaseUrl()).toThrow(/AUDIT_DATABASE_URL is required/);
	});

	it("rejects non-PostgreSQL URLs", () => {
		vi.stubEnv("AUDIT_DATABASE_URL", "https://example.com/audit");

		expect(() => requireAuditDatabaseUrl()).toThrow(/postgres or postgresql protocol/);
	});

	it("accepts a dedicated PostgreSQL URL", () => {
		const url = "postgresql://audit:secret@127.0.0.1:55432/audit";
		vi.stubEnv("AUDIT_DATABASE_URL", `  ${url}  `);

		expect(requireAuditDatabaseUrl()).toBe(url);
	});
});
