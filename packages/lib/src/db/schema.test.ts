import { readFileSync } from "node:fs";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
	type Brand,
	brands,
	clientBrands,
	clients,
	externalAuditRuns,
	externalAudits,
	type NewBrand,
	type NewPromptRun,
	type PromptRun,
	promptRuns,
	rollupCitationUrls,
	rollupCompetitorMentions,
	rollupPromptRuns,
	rollupSentimentQuotes,
	rollupWebQueries,
} from "./schema";

describe("country tracking columns", () => {
	it("stores each brand's target countries as a required list that defaults to empty", () => {
		const column = getTableColumns(brands).targetCountries;
		expect(column.name).toBe("target_countries");
		expect(column.getSQLType()).toBe("text[]");
		expect(column.notNull).toBe(true);
		expect(column.hasDefault).toBe(true);

		const existingInsert = {
			id: "brand",
			name: "Brand",
			website: "https://example.com",
			organizationId: "org",
		} satisfies NewBrand;
		expect(existingInsert).not.toHaveProperty("targetCountries");
		expectTypeOf<Brand["targetCountries"]>().toEqualTypeOf<string[]>();
	});

	it("leaves a prompt run's country unset until one is recorded", () => {
		const column = getTableColumns(promptRuns).country;
		expect(column.name).toBe("country");
		expect(column.getSQLType()).toBe("text");
		expect(column.notNull).toBe(false);
		expect(column.hasDefault).toBe(false);

		const existingInsert = {
			promptId: "00000000-0000-0000-0000-000000000001",
			brandId: "brand",
			model: "gemini",
			provider: null,
			version: "online",
			webSearchEnabled: true,
			rawOutput: {},
		} satisfies NewPromptRun;
		expect(existingInsert).not.toHaveProperty("country");
		expectTypeOf<PromptRun["country"]>().toEqualTypeOf<string | null>();
	});

	it("adds both columns without rewriting rows already stored", () => {
		const migration = readFileSync(new URL("./migrations/0033_brand_target_countries.sql", import.meta.url), "utf8");
		expect(migration).toContain(`ALTER TABLE "brands" ADD COLUMN "target_countries" text[] DEFAULT '{}' NOT NULL`);
		expect(migration).toContain(`ALTER TABLE "prompt_runs" ADD COLUMN "country" text`);
		expect(migration).not.toMatch(/UPDATE/i);
		expect(migration).not.toMatch(/"country" text NOT NULL/);
	});

	it("keeps rollup country nullable and part of each table's identity", () => {
		const tables = [
			rollupPromptRuns,
			rollupCompetitorMentions,
			rollupCitationUrls,
			rollupWebQueries,
			rollupSentimentQuotes,
		];
		for (const table of tables) {
			const column = getTableColumns(table).country;
			expect(column.name).toBe("country");
			expect(column.notNull).toBe(false);
			expect(column.hasDefault).toBe(false);
			const identity = getTableConfig(table).uniqueConstraints;
			expect(identity).toHaveLength(1);
			expect(identity[0]?.nullsNotDistinct).toBe(true);
			expect(identity[0]?.columns.map((column) => column.name)).toContain("country");
		}

		const migration = readFileSync(new URL("./migrations/0034_rollup_country.sql", import.meta.url), "utf8");
		expect(migration).not.toMatch(/UPDATE/i);
		expect(migration).not.toMatch(/"country" text NOT NULL/);
		expect(migration).toContain(`UNIQUE NULLS NOT DISTINCT`);
		for (const table of [
			"rollup_prompt_runs",
			"rollup_competitor_mentions",
			"rollup_citation_urls",
			"rollup_web_queries",
			"rollup_sentiment_quotes",
		]) {
			expect(migration).toContain(`ALTER TABLE "${table}" ADD COLUMN "country" text`);
		}
	});
});

describe("client share links", () => {
	it("stores only a digest of the link secret, and lets a link never expire or be revoked", () => {
		const columns = getTableColumns(clients);
		expect(columns.tokenHash.notNull).toBe(true);
		expect(columns.expiresAt.notNull).toBe(false);
		expect(columns.revokedAt.notNull).toBe(false);
		expect(columns.lastUsedAt.notNull).toBe(false);

		const migration = readFileSync(new URL("./migrations/0035_client_sharing.sql", import.meta.url), "utf8");
		expect(migration).toContain(`CHECK ("client"."token_hash" ~ '^[0-9a-f]{64}$')`);
		expect(migration).toContain(`CREATE UNIQUE INDEX "client_token_hash_idx"`);
	});

	it("assigns a brand to a client at most once, and drops the assignment with either side", () => {
		const { primaryKeys, foreignKeys } = getTableConfig(clientBrands);
		expect(primaryKeys[0]?.columns.map((column) => column.name)).toEqual(["client_id", "brand_id"]);
		expect(foreignKeys.map((key) => key.onDelete)).toEqual(["cascade", "cascade"]);
	});

	it("is purely additive, so the existing tables and their data are untouched", () => {
		const migration = readFileSync(new URL("./migrations/0035_client_sharing.sql", import.meta.url), "utf8");
		expect(migration).not.toMatch(/\bDROP\b|^\s*(UPDATE|DELETE|TRUNCATE)\b/im);
		const altered = [...migration.matchAll(/ALTER TABLE "(\w+)"/g)].map((match) => match[1]);
		expect(new Set(altered)).toEqual(new Set(["client", "client_brand"]));
	});
});

describe("external audits", () => {
	it("keeps paid audits separate from tracked brand data", () => {
		const config = getTableConfig(externalAudits);
		expect(config.name).toBe("external_audits");
		expect(config.foreignKeys).toEqual([]);
		expect(config.indexes.map((index) => index.config.name)).toEqual([
			"external_audits_external_ref_idx",
			"external_audits_idempotency_key_idx",
			"external_audits_payment_event_ref_idx",
			"external_audits_created_at_idx",
		]);
		expect(config.indexes.slice(0, 3).every((index) => index.config.unique)).toBe(true);
		expect(getTableColumns(externalAudits).resultJson.notNull).toBe(false);
	});

	it("adds a standalone table without altering existing rows", () => {
		const migration = readFileSync(new URL("./migrations/0037_external_audits.sql", import.meta.url), "utf8");
		expect(migration).toContain(`CREATE TABLE "external_audits"`);
		expect(migration).not.toMatch(/\bDROP\b|^\s*(UPDATE|DELETE|TRUNCATE)\b/im);
		expect(migration).not.toMatch(/ALTER TABLE "(?!external_audits)/);
	});
});

describe("external audit runs", () => {
	it("keys each settled response by audit, prompt, platform and run", () => {
		const config = getTableConfig(externalAuditRuns);
		expect(config.name).toBe("external_audit_runs");
		expect(config.indexes.map((index) => index.config.name)).toEqual(["external_audit_runs_identity_idx"]);
		expect(config.indexes[0]?.config.unique).toBe(true);
		expect(config.foreignKeys.map((foreignKey) => foreignKey.onDelete)).toEqual(["cascade"]);
		expect(getTableColumns(externalAuditRuns).runJson.notNull).toBe(false);
	});

	it("adds the table without altering existing rows", () => {
		const migration = readFileSync(new URL("./migrations/0039_external_audit_runs.sql", import.meta.url), "utf8");
		expect(migration).toContain(`CREATE TABLE "external_audit_runs"`);
		expect(migration).toContain(
			`CREATE UNIQUE INDEX "external_audit_runs_identity_idx" ON "external_audit_runs" USING btree ("reference","prompt","platform_id","run_number")`,
		);
		expect(migration).not.toMatch(/\bDROP\b|^\s*(UPDATE|DELETE|TRUNCATE)\b/im);
	});
});
