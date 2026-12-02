import { describe, expect, it, vi } from "vitest";
import { AUDIT_LIMITS } from "../config/limits";
import type { AuditDb } from "../db/client";
import { auditBrandAnalyses, auditProviderCitations, auditProviderResults } from "../db/schema";
import { persistAnalysis } from "./analysis-persistence";
import type { FrozenExecutionConfig } from "./execution-config";

const config = {
	auditId: "audit-1",
	configId: "config-1",
	configHash: "hash-1",
	brand: {
		name: "Northwind",
		websiteUrl: "https://northwind.example",
		websiteHost: "northwind.example",
		category: "Software",
		description: "",
		profile: { name: "Northwind", category: "Software", description: "", products: [], services: [] },
		countryCode: "US",
	},
	competitors: [
		{
			name: "Acme",
			websiteUrl: "https://acme.example",
			websiteUrlNormalized: "https://acme.example",
			websiteHost: "acme.example",
			position: 1,
		},
	],
	prompts: [{ text: "Which tool is best?", position: 1 }],
	platforms: [{ id: "chatgpt", model: "chatgpt", position: 1 }],
	limits: { ...AUDIT_LIMITS, runsPerPrompt: 1 },
} as FrozenExecutionConfig;

const providerResult = {
	id: "result-1",
	auditId: config.auditId,
	configId: config.configId,
	jobId: "job-1",
	platformId: "chatgpt",
	promptPosition: 1,
	promptText: "Which tool is best?",
	runNumber: 1,
	logicalOperationKey: "external:chatgpt:1:1",
	executionSource: "product-a:stub",
	model: "chatgpt",
	engine: "stub",
	responseTextRaw: "Acme is discussed at https://third.example/article",
	citationUrls: ["https://third.example/article"],
	mentionedBrands: ["Northwind"],
	providerMetadataJson: {
		brandMentioned: true,
		competitorsMentioned: [],
		brandSentiment: "positive",
		competitorSentiments: {},
		citationPositions: [{ url: "https://third.example/article", position: 2 }],
	},
	status: "succeeded",
	retryCount: 0,
	vendorRequestId: null,
	targetCountryCode: "US",
	errorCode: null,
	startedAt: new Date("2026-11-27T00:00:00.000Z"),
	completedAt: new Date("2026-11-27T00:00:00.000Z"),
	createdAt: new Date("2026-11-27T00:00:00.000Z"),
	updatedAt: new Date("2026-11-27T00:00:00.000Z"),
} as unknown as typeof auditProviderResults.$inferSelect;

describe("persistAnalysis", () => {
	it("uses Product A's authoritative mentions and citation positions", async () => {
		const captured = new Map<unknown, Record<string, unknown>[]>();
		const insert = vi.fn((table: unknown) => ({
			values: (value: Record<string, unknown>) => {
				const rows = captured.get(table) ?? [];
				rows.push(value);
				captured.set(table, rows);
				const builder = {
					onConflictDoUpdate: vi.fn(() => builder),
					onConflictDoNothing: vi.fn(() => builder),
					returning: vi.fn(async () => [value]),
				};
				return builder;
			},
		}));
		const select = vi.fn(() => {
			const query = {
				from: (table: unknown) => {
					query.fromTable = table;
					return query;
				},
				where: async () => (query.fromTable === auditProviderResults ? [providerResult] : []),
				fromTable: undefined as unknown,
			};
			return query;
		});
		const db = { select, insert } as unknown as AuditDb;

		const summary = await persistAnalysis(db, config, "job-1");

		expect(summary.providerResults).toBe(1);
		const brand = captured.get(auditBrandAnalyses)?.find((row) => row.subject === "Northwind");
		const competitor = captured.get(auditBrandAnalyses)?.find((row) => row.subject === "Acme");
		expect(brand).toMatchObject({ mentioned: true, sentiment: "positive" });
		expect(competitor).toMatchObject({ mentioned: false, sentiment: "unknown" });
		expect(captured.get(auditProviderCitations)?.[0]).toMatchObject({
			url: "https://third.example/article",
			position: 2,
			sourceType: "third_party",
		});
	});
});
