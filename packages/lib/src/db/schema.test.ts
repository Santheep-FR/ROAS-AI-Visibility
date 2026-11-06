import { readFileSync } from "node:fs";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
	type Brand,
	brands,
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
