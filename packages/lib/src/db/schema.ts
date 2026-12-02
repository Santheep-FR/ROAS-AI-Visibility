import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigint,
	boolean,
	check,
	doublePrecision,
	index,
	integer,
	json,
	jsonb,
	numeric,
	pgEnum,
	pgTable,
	primaryKey,
	smallint,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import type {
	ExternalAuditCompetitor,
	ExternalAuditResult,
	ExternalAuditRun,
	ExternalAuditStatus,
} from "../external-audits";
import type { RunMentionAssessments } from "../mentions";
// `organization` is referenced by the brands FK below; the re-export makes it
// (and the rest of the auth schema) visible to `import * as schema` consumers.
import { organization } from "./schema-auth";

// Better-auth tables & relations — re-exported so `import * as schema` sees everything.
// Source file is auto-generated; run `pnpm run generate:auth-schema` to refresh.
export * from "./schema-auth";

// ============================================================================
// Application tables
// ============================================================================

export const reportStatusEnum = pgEnum("report_status", ["pending", "processing", "completed", "failed"]);

export const brands = pgTable(
	"brands",
	{
		id: text("id").primaryKey().notNull(),
		name: text("name").notNull(),
		slug: text("slug"),
		website: text("website").notNull(),
		additionalDomains: text("additional_domains").array().notNull().default([]),
		aliases: text("aliases").array().notNull().default([]),
		enabled: boolean("enabled").default(true).notNull(),
		scrapingEnabled: boolean("scraping_enabled").default(true).notNull(),
		onboarded: boolean("onboarded").default(false).notNull(),
		delayOverrideHours: integer("delay_override_hours"),
		enabledModels: text("enabled_models").array(),
		/**
		 * ISO 3166-1 alpha-2 codes this brand is tracked in. Empty keeps the
		 * historical single unscoped run rather than implying a default country.
		 */
		targetCountries: text("target_countries").array().notNull().default([]),
		/**
		 * Analysis name -> the stamp this brand's run history was last reprocessed to.
		 * Null for brands that predate stamping until the worker adopts today's stamps.
		 */
		analysisVersions: jsonb("analysis_versions").$type<Record<string, string>>().default({}),
		// Hard tenancy scope. Every brand belongs to exactly one better-auth
		// organization; org membership (the `member` table) is the access-control
		// mechanism. Brand and organization ids are independent, so billing and
		// entitlement joins must use this key.
		organizationId: text("organization_id")
			.references(() => organization.id)
			.notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		organizationIdIdx: index("brands_organization_id_idx").on(table.organizationId),
		// Postgres treats nulls as distinct here, which is what lets every
		// un-slugged brand in an organization coexist. NULLS NOT DISTINCT would
		// allow only one.
		organizationSlugIdx: uniqueIndex("brands_organization_id_slug_idx").on(table.organizationId, table.slug),
	}),
).enableRLS();

export const prompts = pgTable(
	"prompts",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		value: text("value").notNull(),
		enabled: boolean("enabled").default(true).notNull(),
		/**
		 * Premium models this prompt is tracked on, grounded: one org premium slot
		 * per entry (see PREMIUM_MODELS). Empty = standard tracking only.
		 */
		premiumModels: text("premium_models").array().notNull().default([]),
		tags: text("tags").array().notNull().default([]),
		systemTags: text("system_tags").array().notNull().default([]),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		brandIdIdx: index("prompts_brand_id_idx").on(table.brandId),
		brandIdEnabledIdx: index("prompts_brand_id_enabled_idx").on(table.brandId, table.enabled),
	}),
).enableRLS();

export const competitors = pgTable(
	"competitors",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		name: text("name").notNull(),
		domains: text("domains").array().notNull().default([]),
		aliases: text("aliases").array().notNull().default([]),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index("competitors_brand_id_idx").on(table.brandId)],
).enableRLS();

/**
 * Append-only: what was asked and what the provider returned, never rewritten (a
 * trigger rejects updates). Everything derived from it lives in `run_extractions`,
 * `run_mentions` and `citations`, which can be thrown away and re-derived.
 */
export const promptRuns = pgTable(
	"prompt_runs",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		promptId: uuid("prompt_id")
			.references(() => prompts.id)
			.notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		model: text("model").notNull(),
		provider: text("provider"),
		version: text("version").notNull(),
		webSearchEnabled: boolean("web_search_enabled").notNull(),
		rawOutput: json("raw_output").notNull(),
		/**
		 * The searches the provider reported running. Kept with the raw response
		 * because nothing can re-derive it from `raw_output` yet.
		 */
		webQueries: text("web_queries").array().notNull().default([]),
		/**
		 * Country the run was collected in. Null on runs from before country
		 * targeting, which must not be read as a particular country.
		 */
		country: text("country"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		promptIdCreatedAtIdx: index("prompt_runs_prompt_id_created_at_idx").on(table.promptId, table.createdAt),
		createdAtIdx: index("prompt_runs_created_at_idx").on(table.createdAt),
	}),
).enableRLS();

/**
 * What a run's answer says, derived from `raw_output` and replaced wholesale when
 * the extractor changes (with the run's `citations`). One row per run.
 */
export const runExtractions = pgTable("run_extractions", {
	runId: uuid("run_id")
		.primaryKey()
		.references(() => promptRuns.id, { onDelete: "cascade" }),
	/** Null when the answer had no text, or the run predates stored text. */
	textContent: text("text_content"),
	/** The `extraction` stamp it was derived with; null for runs that predate stamping. */
	stamp: text("stamp"),
}).enableRLS();

/** Which tracked brands a run's answer mentions, under the brand config in `stamp`. One row per run. */
export const runMentions = pgTable("run_mentions", {
	runId: uuid("run_id")
		.primaryKey()
		.references(() => promptRuns.id, { onDelete: "cascade" }),
	brandMentioned: boolean("brand_mentioned").notNull(),
	competitorsMentioned: text("competitors_mentioned").array().notNull().default([]),
	/** The mention judge's assessments behind the columns above; null for mentions matched by name, before the judge. */
	assessments: jsonb("assessments").$type<RunMentionAssessments>(),
	/** The `mentions` stamp it was derived with; null for runs that predate stamping. */
	stamp: text("stamp"),
}).enableRLS();

export const citations = pgTable(
	"citations",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		promptRunId: uuid("prompt_run_id")
			.references(() => promptRuns.id)
			.notNull(),
		promptId: uuid("prompt_id")
			.references(() => prompts.id)
			.notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		model: text("model").notNull(),
		url: text("url").notNull(),
		domain: text("domain").notNull(),
		title: text("title"),
		citationIndex: smallint("citation_index").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
		/** The normalized page this URL is; null only until a backfill resolves citations stored before pages were. */
		pageId: bigint("page_id", { mode: "number" }).references((): AnyPgColumn => citedPages.id),
	},
	(table) => ({
		promptCreatedIdx: index("citations_prompt_id_created_at_idx").on(table.promptId, table.createdAt),
		// Replay, run detail and rollup rebuilds all reach a run's citations by its id.
		runIdx: index("citations_prompt_run_id_idx").on(table.promptRunId),
	}),
).enableRLS();

export const reports = pgTable(
	"reports",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandName: text("brand_name").notNull(),
		// Other names the brand goes by; any of them counts as a brand mention.
		brandAliases: text("brand_aliases").array().notNull().default([]),
		brandWebsite: text("brand_website").notNull(),
		status: reportStatusEnum().notNull().default("pending"),
		progress: integer("progress").notNull().default(0),
		rawOutput: json("raw_output"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		createdAtIdx: index("reports_created_at_idx").on(table.createdAt),
	}),
).enableRLS();

export const externalAudits = pgTable(
	"external_audits",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		externalRef: text("external_ref").notNull(),
		idempotencyKey: text("idempotency_key").notNull(),
		configHash: text("config_hash").notNull(),
		paymentEventRef: text("payment_event_ref").notNull(),
		customerEmail: text("customer_email").notNull(),
		brandName: text("brand_name").notNull(),
		brandWebsite: text("brand_website").notNull(),
		targetCountry: text("target_country").notNull(),
		competitors: jsonb("competitors").$type<ExternalAuditCompetitor[]>().notNull().default([]),
		prompts: jsonb("prompts").$type<string[]>().notNull().default([]),
		platforms: jsonb("platforms").$type<string[]>().notNull().default([]),
		runsPerPrompt: integer("runs_per_prompt").notNull().default(1),
		status: text("status").$type<ExternalAuditStatus>().notNull().default("pending"),
		progress: integer("progress").notNull().default(0),
		resultJson: jsonb("result_json").$type<ExternalAuditResult>(),
		errorMessage: text("error_message"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
		completedAt: timestamp("completed_at", { withTimezone: true }),
	},
	(table) => ({
		externalRefIdx: uniqueIndex("external_audits_external_ref_idx").on(table.externalRef),
		idempotencyKeyIdx: uniqueIndex("external_audits_idempotency_key_idx").on(table.idempotencyKey),
		paymentEventRefIdx: uniqueIndex("external_audits_payment_event_ref_idx").on(table.paymentEventRef),
		createdAtIdx: index("external_audits_created_at_idx").on(table.createdAt),
	}),
).enableRLS();

// One row per collected response, written as soon as it settles so a restart
// resumes from the paid runs instead of paying for them again. The identity is
// (reference, prompt, platform, run number): re-running an audit updates the
// same row rather than adding a second result.
export const externalAuditRuns = pgTable(
	"external_audit_runs",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		reference: text("reference")
			.notNull()
			.references(() => externalAudits.externalRef, { onDelete: "cascade" }),
		prompt: text("prompt").notNull(),
		platformId: text("platform_id").notNull(),
		runNumber: integer("run_number").notNull(),
		status: text("status").$type<"succeeded" | "failed">().notNull(),
		runJson: jsonb("run_json").$type<ExternalAuditRun>(),
		error: text("error"),
		failureKind: text("failure_kind").$type<"timeout" | "rate_limit" | "invalid" | "permanent">(),
		attempts: integer("attempts").notNull().default(1),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		identityIdx: uniqueIndex("external_audit_runs_identity_idx").on(
			table.reference,
			table.prompt,
			table.platformId,
			table.runNumber,
		),
	}),
).enableRLS();

// One row per generated Opportunities report, per brand — append-only history
// (every generation is kept, not overwritten). The page reads the latest row and
// regenerates only when it's stale; see apps/web/src/server/opportunities.ts.
export const brandOpportunities = pgTable(
	"brand_opportunities",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		brandId: text("brand_id")
			.references(() => brands.id)
			.notNull(),
		/** The full enriched opportunities report the page renders (OpportunitiesReport JSON). */
		report: json("report").notNull(),
		/** Model/provider that generated it, when known. */
		model: text("model"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		brandCreatedIdx: index("brand_opportunities_brand_id_created_at_idx").on(table.brandId, table.createdAt),
	}),
).enableRLS();

export type BrandOpportunity = typeof brandOpportunities.$inferSelect;
export type NewBrandOpportunity = typeof brandOpportunities.$inferInsert;

export type Brand = typeof brands.$inferSelect;
export type NewBrand = typeof brands.$inferInsert;

export type Prompt = typeof prompts.$inferSelect;
export type NewPrompt = typeof prompts.$inferInsert;

export type Competitor = typeof competitors.$inferSelect;
export type NewCompetitor = typeof competitors.$inferInsert;

export type PromptRun = typeof promptRuns.$inferSelect;
export type NewPromptRun = typeof promptRuns.$inferInsert;

export type BrandWithPrompts = Brand & {
	prompts: Prompt[];
	competitors: Competitor[];
};

export type CitationRecord = typeof citations.$inferSelect;
export type NewCitationRecord = typeof citations.$inferInsert;

export type Report = typeof reports.$inferSelect;
export type NewReport = typeof reports.$inferInsert;

export const SYSTEM_TAGS = {
	BRANDED: "branded",
	UNBRANDED: "unbranded",
} as const;

export type SystemTag = (typeof SYSTEM_TAGS)[keyof typeof SYSTEM_TAGS];

/**
 * Cloud billing/entitlement state we own per organization (as opposed to the
 * better-auth-managed `subscription` table). One optional row per org:
 * - entitlementOverrides: sparse custom-plan overrides (see
 *   entitlementOverridesSchema in @workspace/config/entitlements) — the
 *   config-only lever for custom plans
 * - premiumAddonQuantity: purchased extra premium slots, synced from Stripe
 *   subscription items by the billing webhook
 * Absent row = no overrides, no add-on. Unused outside cloud.
 */
export const organizationSettings = pgTable("organization_settings", {
	organizationId: text("organization_id")
		.primaryKey()
		.notNull()
		.references(() => organization.id),
	entitlementOverrides: jsonb("entitlement_overrides"),
	premiumAddonQuantity: integer("premium_addon_quantity").notNull().default(0),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

export type OrganizationSettings = typeof organizationSettings.$inferSelect;

/**
 * Billing-grade usage attribution: one row per provider call the
 * worker makes, so every run is attributable to an org with an estimated
 * cost. Written in every mode (self-hosted operators get the same spend
 * visibility); estimated costs come from the tunable table in
 * src/usage/cost.ts and are validated against provider invoices, not treated
 * as ground truth.
 */
export const usageEvents = pgTable(
	"usage_events",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		organizationId: text("organization_id").notNull(),
		brandId: text("brand_id").notNull(),
		promptId: uuid("prompt_id"),
		eventType: text("event_type").notNull(),
		provider: text("provider"),
		model: text("model"),
		webSearchEnabled: boolean("web_search_enabled").notNull().default(false),
		units: integer("units").notNull().default(1),
		estimatedCostUsd: numeric("estimated_cost_usd", { precision: 12, scale: 6 }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		orgCreatedIdx: index("usage_events_org_created_idx").on(table.organizationId, table.createdAt),
	}),
).enableRLS();

export type UsageEvent = typeof usageEvents.$inferSelect;

// Encrypted overrides for credential environment variables, keyed by the env-var
// name they stand in for. Separate table, strictest access.
export const secrets = pgTable("secrets", {
	name: text("name").primaryKey().notNull(),
	encryptedValue: text("encrypted_value").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
}).enableRLS();

/**
 * A function so each table gets its own column builders. `provider` is '' rather
 * than null because null key parts never compare equal, which would let a bucket
 * rebuild insert duplicates. `country` stays null for an unscoped run; the unique
 * constraint is NULLS NOT DISTINCT so those rows stay one group. Deleting a prompt
 * cascades here, so no read has to guard against rows that outlived theirs.
 */
const rollupKeyColumns = () => ({
	brandId: text("brand_id").notNull(),
	bucket: timestamp("bucket", { withTimezone: true }).notNull(),
	promptId: uuid("prompt_id")
		.notNull()
		.references(() => prompts.id, { onDelete: "cascade" }),
	model: text("model").notNull(),
	provider: text("provider").notNull().default(""),
	webSearchEnabled: boolean("web_search_enabled").notNull(),
	country: text("country"),
});

export const rollupPromptRuns = pgTable(
	"rollup_prompt_runs",
	{
		...rollupKeyColumns(),
		runs: integer("runs").notNull(),
		brandMentionedRuns: integer("brand_mentioned_runs").notNull(),
		/** Runs mentioning at least one competitor. */
		competitorRuns: integer("competitor_runs").notNull(),
		/** Total competitor mentions across the bucket's runs. */
		competitorMentions: integer("competitor_mentions").notNull(),
		/** Runs mentioning neither the brand nor any competitor. */
		noMentionRuns: integer("no_mention_runs").notNull(),
		/**
		 * Runs mentioning the brand, by the judge's sentiment toward it.
		 * No default on these: a worker still on the previous release fails its rebuild, keeping the range marked
		 * for the new one, rather than writing zeros over it.
		 */
		positiveRuns: integer("positive_runs").notNull(),
		neutralRuns: integer("neutral_runs").notNull(),
		negativeRuns: integer("negative_runs").notNull(),
		mixedRuns: integer("mixed_runs").notNull(),
		/** The brand's position summed over the runs that rank it; divide by `positionedRuns` for the average. */
		positionSum: integer("position_sum").notNull(),
		positionedRuns: integer("positioned_runs").notNull(),
		/** Runs with at least one genuine fan-out query (see `isFanoutQuery`). */
		fanoutRuns: integer("fanout_runs").notNull(),
		/** Distinct genuine fan-out queries summed over runs. */
		fanoutQueries: integer("fanout_queries").notNull(),
		firstRunAt: timestamp("first_run_at", { withTimezone: true }).notNull(),
		lastRunAt: timestamp("last_run_at", { withTimezone: true }).notNull(),
	},
	(table) => [
		unique("rollup_prompt_runs_pk")
			.on(
				table.brandId,
				table.bucket,
				table.promptId,
				table.model,
				table.provider,
				table.webSearchEnabled,
				table.country,
			)
			.nullsNotDistinct(),
		index("rollup_prompt_runs_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

export const rollupCompetitorMentions = pgTable(
	"rollup_competitor_mentions",
	{
		...rollupKeyColumns(),
		/** Keyed by name, not competitor id: a bulk competitor save reinserts rows with new ids. */
		competitorName: text("competitor_name").notNull(),
		runs: integer("runs").notNull(),
		/** The same sentiment and position measures as `rollup_prompt_runs` has for the brand. */
		positiveRuns: integer("positive_runs").notNull(),
		neutralRuns: integer("neutral_runs").notNull(),
		negativeRuns: integer("negative_runs").notNull(),
		mixedRuns: integer("mixed_runs").notNull(),
		positionSum: integer("position_sum").notNull(),
		positionedRuns: integer("positioned_runs").notNull(),
	},
	(table) => [
		unique("rollup_competitor_mentions_pk")
			.on(
				table.brandId,
				table.bucket,
				table.promptId,
				table.model,
				table.provider,
				table.webSearchEnabled,
				table.country,
				table.competitorName,
			)
			.nullsNotDistinct(),
		index("rollup_competitor_mentions_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

/**
 * Shared by every tenant, so classification here is the tenant-independent half;
 * brand and competitor domains are applied at read time.
 */
export const citedPages = pgTable("cited_pages", {
	id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey().notNull(),
	url: text("url").notNull().unique(),
	domain: text("domain").notNull(),
	/** Most recently seen non-null title. */
	title: text("title"),
	pageType: text("page_type").notNull(),
	staticCategory: text("static_category").notNull(),
	classifierVersion: integer("classifier_version").notNull(),
	firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
}).enableRLS();

export const rollupCitationUrls = pgTable(
	"rollup_citation_urls",
	{
		...rollupKeyColumns(),
		pageId: bigint("page_id", { mode: "number" })
			.notNull()
			.references(() => citedPages.id),
		/** Denormalized from cited_pages so domain reads need no join. */
		domain: text("domain").notNull(),
		citations: integer("citations").notNull(),
		/** Over `citations`, so the mean position can be re-aggregated across buckets. */
		positionSum: integer("position_sum").notNull(),
	},
	(table) => [
		unique("rollup_citation_urls_pk")
			.on(
				table.brandId,
				table.bucket,
				table.promptId,
				table.model,
				table.provider,
				table.webSearchEnabled,
				table.country,
				table.pageId,
			)
			.nullsNotDistinct(),
		index("rollup_citation_urls_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

/**
 * The pages a brand has cited, copied from `cited_pages` so a brand's reads find
 * them together instead of one lookup apiece across every tenant's pages. A
 * rebuild refreshes the copies of the pages its range cites, so a page's change
 * reaches a brand when the brand next cites it; reclassification updates every
 * copy at once.
 */
export const rollupCitationPages = pgTable(
	"rollup_citation_pages",
	{
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
		pageId: bigint("page_id", { mode: "number" }).notNull(),
		url: text("url").notNull(),
		domain: text("domain").notNull(),
		title: text("title"),
		pageType: text("page_type").notNull(),
		staticCategory: text("static_category").notNull(),
	},
	(table) => [
		primaryKey({ name: "rollup_citation_pages_pk", columns: [table.brandId, table.pageId] }),
		index("rollup_citation_pages_page_id_idx").on(table.pageId),
	],
).enableRLS();

/** Genuine fan-out queries, each counted once per run that searched it. */
export const rollupWebQueries = pgTable(
	"rollup_web_queries",
	{
		...rollupKeyColumns(),
		/** Normalized; see `normalizedWebQuery`. */
		query: text("query").notNull(),
		runs: integer("runs").notNull(),
		brandMentionedRuns: integer("brand_mentioned_runs").notNull(),
	},
	(table) => [
		unique("rollup_web_queries_pk")
			.on(
				table.brandId,
				table.bucket,
				table.promptId,
				table.model,
				table.provider,
				table.webSearchEnabled,
				table.country,
				table.query,
			)
			.nullsNotDistinct(),
		index("rollup_web_queries_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

/**
 * For each sentiment, the run that best shows it: the one the judge is most
 * confident about, with a passage and answer text to quote from.
 */
export const rollupSentimentQuotes = pgTable(
	"rollup_sentiment_quotes",
	{
		...rollupKeyColumns(),
		sentiment: text("sentiment").notNull(),
		runId: uuid("run_id").notNull(),
		confidence: doublePrecision("confidence").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	},
	(table) => [
		unique("rollup_sentiment_quotes_pk")
			.on(
				table.brandId,
				table.bucket,
				table.promptId,
				table.model,
				table.provider,
				table.webSearchEnabled,
				table.country,
				table.sentiment,
			)
			.nullsNotDistinct(),
		index("rollup_sentiment_quotes_prompt_id_bucket_idx").on(table.promptId, table.bucket),
	],
).enableRLS();

/**
 * Invalidation outbox. Whoever changes raw data or interpretation marks the
 * affected buckets in the same transaction; the refresh job deletes marks in
 * the transaction that rebuilds them, so a rebuild that fails leaves its marks
 * behind and a write that lands mid-rebuild leaves a fresh one.
 */
export const rollupDirty = pgTable(
	"rollup_dirty",
	{
		brandId: text("brand_id").notNull(),
		bucket: timestamp("bucket", { withTimezone: true }).notNull(),
		firstMarkedAt: timestamp("first_marked_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		primaryKey({ name: "rollup_dirty_pk", columns: [table.brandId, table.bucket] }),
		index("rollup_dirty_bucket_idx").on(table.bucket),
	],
).enableRLS();

/**
 * Single row recording which `ROLLUP_VERSION` the stored rollups were built
 * with. The worker compares it on startup and marks everything for a rebuild
 * when the code has moved on.
 */
export const pipelineState = pgTable(
	"pipeline_state",
	{
		id: smallint("id").primaryKey().default(1),
		rollupVersion: integer("rollup_version").notNull().default(0),
	},
	() => [check("pipeline_state_singleton", sql`id = 1`)],
).enableRLS();

export type CitedPage = typeof citedPages.$inferSelect;

export type PipelineState = typeof pipelineState.$inferSelect;

/**
 * Data migrations that need application code, so they run in the worker rather
 * than as SQL migrations: one row per migration, with where it has got to so a
 * restart resumes it, and when it finished so later starts skip it.
 */
export const backgroundMigrations = pgTable("background_migrations", {
	name: text("name").primaryKey(),
	startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	finishedAt: timestamp("finished_at", { withTimezone: true }),
	/** The migration's own resume position. */
	progress: jsonb("progress"),
	rowsDone: bigint("rows_done", { mode: "number" }).notNull().default(0),
	lastError: text("last_error"),
}).enableRLS();

export type BackgroundMigration = typeof backgroundMigrations.$inferSelect;

/**
 * A recipient of a read-only dashboard share link. Not an account: there is no
 * login, and the link is the only credential.
 *
 * `token_hash` is the hex SHA-256 of the link's secret; the secret itself is
 * never stored, and the check constraint rejects anything that isn't a digest.
 * A null `expires_at` is a link that never expires. A link is live only while
 * `revoked_at` is null and `expires_at` is null or in the future, which the
 * reading side must check on every request. Regenerating a link replaces
 * `token_hash` on the same row.
 *
 * `organization_id` scopes who may manage the client. Every assigned brand must
 * belong to that organization; no database constraint can say so, because brands
 * are keyed by id alone, so the code that assigns brands has to.
 */
export const clients = pgTable(
	"client",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id),
		name: text("name").notNull(),
		tokenHash: text("token_hash").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
	},
	(table) => [
		uniqueIndex("client_token_hash_idx").on(table.tokenHash),
		index("client_organization_id_idx").on(table.organizationId),
		check("client_token_hash_is_sha256_hex", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
	],
).enableRLS();

/**
 * The brands a client's link shows. Deleting either side removes the
 * assignment, so a link can never reach a brand that no longer exists.
 */
export const clientBrands = pgTable(
	"client_brand",
	{
		clientId: uuid("client_id")
			.notNull()
			.references(() => clients.id, { onDelete: "cascade" }),
		brandId: text("brand_id")
			.notNull()
			.references(() => brands.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ name: "client_brand_pk", columns: [table.clientId, table.brandId] }),
		index("client_brand_brand_id_idx").on(table.brandId),
	],
).enableRLS();

export type Client = typeof clients.$inferSelect;
export type NewClient = typeof clients.$inferInsert;

export type ClientBrand = typeof clientBrands.$inferSelect;
export type NewClientBrand = typeof clientBrands.$inferInsert;
