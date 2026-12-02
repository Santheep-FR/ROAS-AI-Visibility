import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	primaryKey,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

export const auditStatusEnum = pgEnum("audit_status", [
	"draft",
	"pending_payment",
	"payment_failed",
	"paid",
	"queued",
	"processing",
	"completed",
	"execution_failed",
	"report_generation_failed",
	"cancelled",
	"refunded",
]);

export const auditJobStatusEnum = pgEnum("audit_job_status", ["queued", "running", "completed", "failed", "cancelled"]);

export const auditOperationTypeEnum = pgEnum("audit_operation_type", ["answer", "research", "judge", "crawl"]);

export const auditCostKindEnum = pgEnum("audit_cost_kind", ["estimate", "actual"]);

export const auditPaymentStatusEnum = pgEnum("audit_payment_status", [
	"creating",
	"checkout",
	"paid",
	"failed",
	"expired",
	"refunded",
]);

export const auditWebhookEventStatusEnum = pgEnum("audit_webhook_event_status", ["received", "processed", "failed"]);

export const auditReservationStatusEnum = pgEnum("audit_reservation_status", [
	"reserved",
	"consumed",
	"released",
	"expired",
]);

export const audits = pgTable(
	"audits",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		publicId: text("public_id").notNull(),
		status: auditStatusEnum("status").default("draft").notNull(),
		contactEmail: text("contact_email").notNull(),
		contactEmailNormalized: text("contact_email_normalized").notNull(),
		submissionFingerprint: text("submission_fingerprint").notNull(),
		dedupeBucket: text("dedupe_bucket").notNull(),
		configHash: text("config_hash"),
		version: integer("version").default(1).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
		submittedAt: timestamp("submitted_at", { withTimezone: true }),
	},
	(table) => ({
		publicIdIdx: uniqueIndex("audits_public_id_idx").on(table.publicId),
		dedupeIdx: uniqueIndex("audits_dedupe_idx").on(
			table.contactEmailNormalized,
			table.submissionFingerprint,
			table.dedupeBucket,
		),
		statusCreatedIdx: index("audits_status_created_at_idx").on(table.status, table.createdAt),
		versionPositive: check("audits_version_positive", sql`${table.version} > 0`),
	}),
);

export const auditBrandDetails = pgTable(
	"audit_brand_details",
	{
		auditId: uuid("audit_id")
			.primaryKey()
			.notNull()
			.references(() => audits.id, { onDelete: "cascade" }),
		websiteUrl: text("website_url").notNull(),
		websiteUrlNormalized: text("website_url_normalized").notNull(),
		websiteHost: text("website_host").notNull(),
		brandName: text("brand_name").notNull(),
		category: text("category").notNull(),
		countryText: text("country_text").notNull(),
		countryCode: text("country_code"),
		description: text("description").notNull().default(""),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		websiteHostIdx: index("audit_brand_details_website_host_idx").on(table.websiteHost),
	}),
);

export const auditCompetitors = pgTable(
	"audit_competitors",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "cascade" }),
		position: smallint("position").notNull(),
		name: text("name").notNull().default(""),
		websiteUrl: text("website_url").notNull().default(""),
		websiteUrlNormalized: text("website_url_normalized").notNull().default(""),
		websiteHost: text("website_host").notNull().default(""),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		positionIdx: uniqueIndex("audit_competitors_audit_id_position_idx").on(table.auditId, table.position),
		nameIdx: uniqueIndex("audit_competitors_audit_id_name_idx").on(table.auditId, table.name),
		hostIdx: index("audit_competitors_audit_id_website_host_idx").on(table.auditId, table.websiteHost),
		positionPositive: check("audit_competitors_position_positive", sql`${table.position} > 0`),
		hasContent: check("audit_competitors_has_content", sql`${table.name} <> '' OR ${table.websiteUrl} <> ''`),
	}),
);

export const auditPrompts = pgTable(
	"audit_prompts",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "cascade" }),
		position: smallint("position").notNull(),
		promptText: text("prompt_text").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		positionIdx: uniqueIndex("audit_prompts_audit_id_position_idx").on(table.auditId, table.position),
		promptIdx: uniqueIndex("audit_prompts_audit_id_prompt_text_idx").on(table.auditId, table.promptText),
		positionPositive: check("audit_prompts_position_positive", sql`${table.position} > 0`),
	}),
);

export const auditExecutionConfigs = pgTable(
	"audit_execution_configs",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configVersion: integer("config_version").default(1).notNull(),
		configHash: text("config_hash").notNull(),
		status: text("status").default("frozen").notNull(),
		frozenAt: timestamp("frozen_at", { withTimezone: true }).notNull(),
		targetBrandName: text("target_brand_name").notNull(),
		targetWebsiteUrl: text("target_website_url").notNull(),
		targetCountryCode: text("target_country_code"),
		researchSettingsJson: jsonb("research_settings_json").notNull(),
		citationSettingsJson: jsonb("citation_settings_json").notNull(),
		runsPerPrompt: smallint("runs_per_prompt").notNull(),
		maxCompetitors: integer("max_competitors").default(5).notNull(),
		maxPrompts: integer("max_prompts").default(20).notNull(),
		maxConcurrency: smallint("max_concurrency").notNull(),
		maxExecutionAttempts: smallint("max_execution_attempts").notNull(),
		maxEstimatedCostCents: integer("max_estimated_cost_cents").notNull(),
		maxVendorRequests: integer("max_vendor_requests").notNull(),
		maxResearchRequests: integer("max_research_requests").notNull(),
		maxJudgeRequests: integer("max_judge_requests").notNull(),
		maxCrawlRequests: integer("max_crawl_requests").notNull(),
		executionTimeoutMs: integer("execution_timeout_ms").notNull(),
		costTableVersion: integer("cost_table_version").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		auditVersionIdx: uniqueIndex("audit_execution_configs_audit_id_version_idx").on(table.auditId, table.configVersion),
		configHashIdx: index("audit_execution_configs_config_hash_idx").on(table.configHash),
		auditIdIdx: uniqueIndex("audit_execution_configs_audit_id_idx").on(table.auditId),
		positiveLimits: check(
			"audit_execution_configs_positive_limits",
			sql`${table.runsPerPrompt} > 0 AND ${table.maxCompetitors} > 0 AND ${table.maxPrompts} > 0 AND ${table.maxConcurrency} > 0 AND ${table.maxExecutionAttempts} > 0 AND ${table.maxEstimatedCostCents} > 0 AND ${table.maxVendorRequests} > 0 AND ${table.maxResearchRequests} > 0 AND ${table.maxJudgeRequests} > 0 AND ${table.maxCrawlRequests} > 0 AND ${table.executionTimeoutMs} > 0 AND ${table.costTableVersion} > 0`,
		),
	}),
);

export const auditExecutionConfigPlatforms = pgTable(
	"audit_execution_config_platforms",
	{
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "cascade" }),
		platformId: text("platform_id").notNull(),
		model: text("model").notNull(),
		position: smallint("position").notNull(),
	},
	(table) => ({
		primary: primaryKey({ columns: [table.configId, table.platformId], name: "audit_config_platforms_pk" }),
		positionIdx: index("audit_config_platforms_position_idx").on(table.configId, table.position),
		positionPositive: check("audit_config_platforms_position_positive", sql`${table.position} > 0`),
	}),
);

export const auditExecutionConfigCompetitors = pgTable(
	"audit_execution_config_competitors",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "cascade" }),
		position: smallint("position").notNull(),
		name: text("name").notNull().default(""),
		websiteUrl: text("website_url").notNull().default(""),
		websiteHost: text("website_host").notNull().default(""),
	},
	(table) => ({
		positionIdx: uniqueIndex("audit_config_competitors_position_idx").on(table.configId, table.position),
		positionPositive: check("audit_config_competitors_position_positive", sql`${table.position} > 0`),
	}),
);

export const auditExecutionConfigPrompts = pgTable(
	"audit_execution_config_prompts",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "cascade" }),
		position: smallint("position").notNull(),
		promptText: text("prompt_text").notNull(),
	},
	(table) => ({
		positionIdx: uniqueIndex("audit_config_prompts_position_idx").on(table.configId, table.position),
		positionPositive: check("audit_config_prompts_position_positive", sql`${table.position} > 0`),
	}),
);

export const auditExecutionBudgets = pgTable(
	"audit_execution_budgets",
	{
		configId: uuid("config_id")
			.primaryKey()
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "cascade" }),
		remainingVendorRequests: integer("remaining_vendor_requests").notNull(),
		remainingResearchRequests: integer("remaining_research_requests").notNull(),
		remainingJudgeRequests: integer("remaining_judge_requests").notNull(),
		remainingCrawlRequests: integer("remaining_crawl_requests").notNull(),
		remainingEstimatedCostCents: integer("remaining_estimated_cost_cents").notNull(),
		reservedRequests: integer("reserved_requests").default(0).notNull(),
		reservedEstimatedCostCents: integer("reserved_estimated_cost_cents").default(0).notNull(),
		consumedRequests: integer("consumed_requests").default(0).notNull(),
		consumedEstimatedCostCents: integer("consumed_estimated_cost_cents").default(0).notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		nonNegative: check(
			"audit_execution_budgets_non_negative",
			sql`${table.remainingVendorRequests} >= 0 AND ${table.remainingResearchRequests} >= 0 AND ${table.remainingJudgeRequests} >= 0 AND ${table.remainingCrawlRequests} >= 0 AND ${table.remainingEstimatedCostCents} >= 0 AND ${table.reservedRequests} >= 0 AND ${table.reservedEstimatedCostCents} >= 0`,
		),
	}),
);

export const auditExecutionJobs = pgTable(
	"audit_execution_jobs",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		jobType: text("job_type").notNull(),
		stageKey: text("stage_key").notNull(),
		status: auditJobStatusEnum("status").default("queued").notNull(),
		attemptCount: integer("attempt_count").default(0).notNull(),
		payloadJson: jsonb("payload_json").notNull().default({}),
		leaseOwner: text("lease_owner"),
		leaseToken: text("lease_token"),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		startedAt: timestamp("started_at", { withTimezone: true }),
		heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
		cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
		cancellationReason: text("cancellation_reason"),
		lastError: text("last_error"),
		maxAttempts: integer("max_attempts").default(3).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
	},
	(table) => ({
		uniqueStage: uniqueIndex("audit_execution_jobs_audit_id_job_type_stage_key_idx").on(
			table.auditId,
			table.jobType,
			table.stageKey,
		),
		statusIdx: index("audit_execution_jobs_status_idx").on(table.status),
		leaseIdx: index("audit_execution_jobs_lease_idx").on(table.status, table.leaseExpiresAt),
		maxAttemptsPositive: check("audit_execution_jobs_max_attempts_positive", sql`${table.maxAttempts} > 0`),
	}),
);

export const auditBudgetReservations = pgTable(
	"audit_budget_reservations",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		jobId: uuid("job_id").references(() => auditExecutionJobs.id, { onDelete: "set null" }),
		logicalOperationKey: text("logical_operation_key").notNull(),
		httpAttemptNumber: integer("http_attempt_number").default(1).notNull(),
		operationType: auditOperationTypeEnum("operation_type").notNull(),
		provider: text("provider").notNull(),
		reservedRequests: integer("reserved_requests").notNull(),
		reservedEstimatedCostCents: integer("reserved_estimated_cost_cents").notNull(),
		status: auditReservationStatusEnum("status").default("reserved").notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
	},
	(table) => ({
		uniqueAttempt: uniqueIndex("audit_budget_reservations_operation_attempt_idx").on(
			table.auditId,
			table.logicalOperationKey,
			table.httpAttemptNumber,
		),
		expiresIdx: index("audit_budget_reservations_status_expires_at_idx").on(table.status, table.expiresAt),
		positiveRequests: check("audit_budget_reservations_positive_requests", sql`${table.reservedRequests} > 0`),
		nonNegativeCost: check(
			"audit_budget_reservations_non_negative_cost",
			sql`${table.reservedEstimatedCostCents} >= 0`,
		),
	}),
);

export const auditProviderUsage = pgTable(
	"audit_provider_usage",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		jobId: uuid("job_id").references(() => auditExecutionJobs.id, { onDelete: "set null" }),
		reservationId: uuid("reservation_id").references(() => auditBudgetReservations.id, { onDelete: "set null" }),
		logicalOperationKey: text("logical_operation_key").notNull(),
		httpAttemptNumber: integer("http_attempt_number").default(1).notNull(),
		provider: text("provider").notNull(),
		operationType: auditOperationTypeEnum("operation_type").notNull(),
		vendorRequestId: text("vendor_request_id"),
		requestCount: integer("request_count").default(1).notNull(),
		promptTokens: bigint("prompt_tokens", { mode: "number" }),
		completionTokens: bigint("completion_tokens", { mode: "number" }),
		totalTokens: bigint("total_tokens", { mode: "number" }),
		httpStatus: smallint("http_status"),
		success: boolean("success").notNull(),
		errorCode: text("error_code"),
		startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
	},
	(table) => ({
		uniqueAttempt: uniqueIndex("audit_provider_usage_operation_attempt_idx").on(
			table.auditId,
			table.logicalOperationKey,
			table.httpAttemptNumber,
		),
		providerOperationIdx: index("audit_provider_usage_provider_operation_idx").on(
			table.provider,
			table.operationType,
			table.startedAt,
		),
		requestCountPositive: check("audit_provider_usage_request_count_positive", sql`${table.requestCount} > 0`),
	}),
);

export const auditCostTables = pgTable(
	"audit_cost_tables",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		provider: text("provider").notNull(),
		operationType: auditOperationTypeEnum("operation_type").notNull(),
		version: integer("version").notNull(),
		unitRatesJson: jsonb("unit_rates_json").notNull().default({}),
		currency: text("currency").notNull().default("USD"),
		effectiveFrom: timestamp("effective_from", { withTimezone: true }).defaultNow().notNull(),
		effectiveTo: timestamp("effective_to", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		versionIdx: uniqueIndex("audit_cost_tables_provider_operation_version_idx").on(
			table.provider,
			table.operationType,
			table.version,
		),
		effectiveIdx: index("audit_cost_tables_effective_from_idx").on(
			table.provider,
			table.operationType,
			table.effectiveFrom,
		),
		versionPositive: check("audit_cost_tables_version_positive", sql`${table.version} > 0`),
	}),
);

export const auditCostRecords = pgTable(
	"audit_cost_records",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		usageId: uuid("usage_id").references(() => auditProviderUsage.id, { onDelete: "set null" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		kind: auditCostKindEnum("kind").notNull(),
		provider: text("provider").notNull(),
		operationType: auditOperationTypeEnum("operation_type").notNull(),
		costTableVersion: integer("cost_table_version").notNull(),
		unitsJson: jsonb("units_json").notNull(),
		estimatedCostCents: integer("estimated_cost_cents"),
		actualCostCents: integer("actual_cost_cents"),
		currency: text("currency").notNull().default("USD"),
		recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		usageKindIdx: uniqueIndex("audit_cost_records_usage_id_kind_idx").on(table.usageId, table.kind),
		auditKindIdx: index("audit_cost_records_audit_id_kind_idx").on(table.auditId, table.kind),
		nonNegativeEstimate: check("audit_cost_records_non_negative_estimate", sql`${table.estimatedCostCents} >= 0`),
		nonNegativeActual: check("audit_cost_records_non_negative_actual", sql`${table.actualCostCents} >= 0`),
	}),
);

export const auditEvents = pgTable(
	"audit_events",
	{
		id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey(),
		auditId: uuid("audit_id").references(() => audits.id, { onDelete: "set null" }),
		eventType: text("event_type").notNull(),
		actorType: text("actor_type").notNull(),
		actorId: text("actor_id"),
		fromStatus: text("from_status"),
		toStatus: text("to_status"),
		payloadJson: jsonb("payload_json").notNull().default({}),
		occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		auditOccurredIdx: index("audit_events_audit_id_occurred_at_idx").on(table.auditId, table.occurredAt),
		typeOccurredIdx: index("audit_events_event_type_occurred_at_idx").on(table.eventType, table.occurredAt),
	}),
);

export const auditStatusTransitions = pgTable(
	"audit_status_transitions",
	{
		fromStatus: text("from_status").notNull(),
		toStatus: text("to_status").notNull(),
		allowedActorTypes: text("allowed_actor_types").array().notNull(),
		requiresPayment: boolean("requires_payment").default(false).notNull(),
		requiresFrozenConfig: boolean("requires_frozen_config").default(false).notNull(),
	},
	(table) => ({
		primary: primaryKey({ columns: [table.fromStatus, table.toStatus], name: "audit_status_transitions_pk" }),
	}),
);

export const auditAccessTokens = pgTable(
	"audit_access_tokens",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "cascade" }),
		tokenHash: text("token_hash").notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		tokenHashIdx: uniqueIndex("audit_access_tokens_token_hash_idx").on(table.tokenHash),
		auditIdx: index("audit_access_tokens_audit_id_idx").on(table.auditId),
	}),
);

export const auditSubmissionIdempotency = pgTable(
	"audit_submission_idempotency",
	{
		idempotencyKey: text("idempotency_key").primaryKey().notNull(),
		requestHash: text("request_hash").notNull(),
		status: text("status").default("pending").notNull(),
		auditId: uuid("audit_id").references(() => audits.id, { onDelete: "restrict" }),
		responseJson: jsonb("response_json"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		completedAt: timestamp("completed_at", { withTimezone: true }),
	},
	(table) => ({
		statusIdx: index("audit_submission_idempotency_status_idx").on(table.status, table.createdAt),
		statusValid: check("audit_submission_idempotency_status_valid", sql`${table.status} IN ('pending', 'complete')`),
	}),
);

export const auditPayments = pgTable(
	"audit_payments",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		provider: text("provider").default("stripe").notNull(),
		checkoutSessionId: text("checkout_session_id"),
		paymentIntentId: text("payment_intent_id"),
		idempotencyKey: text("idempotency_key").notNull(),
		amountMinorUnits: integer("amount_minor_units").notNull(),
		currency: text("currency").notNull(),
		configHash: text("config_hash").notNull(),
		freeCheckout: boolean("free_checkout").default(false).notNull(),
		checkoutUrl: text("checkout_url"),
		status: auditPaymentStatusEnum("status").default("creating").notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		paidAt: timestamp("paid_at", { withTimezone: true }),
		failedAt: timestamp("failed_at", { withTimezone: true }),
		refundedAt: timestamp("refunded_at", { withTimezone: true }),
		failureCode: text("failure_code"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		checkoutSessionIdx: uniqueIndex("audit_payments_checkout_session_id_idx").on(table.checkoutSessionId),
		paymentIntentIdx: uniqueIndex("audit_payments_payment_intent_id_idx").on(table.paymentIntentId),
		idempotencyIdx: uniqueIndex("audit_payments_idempotency_key_idx").on(table.idempotencyKey),
		activeCheckoutIdx: uniqueIndex("audit_payments_one_active_checkout_idx")
			.on(table.auditId)
			.where(sql`${table.status} = 'checkout'`),
		auditCreatedIdx: index("audit_payments_audit_id_created_at_idx").on(table.auditId, table.createdAt),
		amountNonNegative: check("audit_payments_amount_non_negative", sql`${table.amountMinorUnits} >= 0`),
		currencyFormat: check(
			"audit_payments_currency_format",
			sql`length(${table.currency}) = 3 AND ${table.currency} = lower(${table.currency})`,
		),
	}),
);

export const auditWebhookEvents = pgTable(
	"audit_webhook_events",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		paymentId: uuid("payment_id").references(() => auditPayments.id, { onDelete: "set null" }),
		provider: text("provider").default("stripe").notNull(),
		eventId: text("event_id").notNull(),
		eventType: text("event_type").notNull(),
		payloadHash: text("payload_hash").notNull(),
		status: auditWebhookEventStatusEnum("status").default("received").notNull(),
		attemptCount: integer("attempt_count").default(1).notNull(),
		lastError: text("last_error"),
		receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
		processedAt: timestamp("processed_at", { withTimezone: true }),
	},
	(table) => ({
		providerEventIdx: uniqueIndex("audit_webhook_events_provider_event_id_idx").on(table.provider, table.eventId),
		statusReceivedIdx: index("audit_webhook_events_status_received_at_idx").on(table.status, table.receivedAt),
		typeReceivedIdx: index("audit_webhook_events_event_type_received_at_idx").on(table.eventType, table.receivedAt),
		attemptPositive: check("audit_webhook_events_attempt_count_positive", sql`${table.attemptCount} > 0`),
	}),
);

export const auditRateLimits = pgTable(
	"audit_rate_limits",
	{
		keyHash: text("key_hash").notNull(),
		windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
		count: integer("count").default(1).notNull(),
	},
	(table) => ({
		primary: primaryKey({ columns: [table.keyHash, table.windowStart], name: "audit_rate_limits_pk" }),
		positiveCount: check("audit_rate_limits_positive_count", sql`${table.count} > 0`),
	}),
);

export const auditExecutionPlanReservations = pgTable(
	"audit_execution_plan_reservations",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		jobId: uuid("job_id")
			.notNull()
			.references(() => auditExecutionJobs.id, { onDelete: "restrict" }),
		status: text("status").default("reserved").notNull(),
		estimatedRequests: integer("estimated_requests").notNull(),
		estimatedCostCents: integer("estimated_cost_cents").default(0).notNull(),
		requestBreakdownJson: jsonb("request_breakdown_json").notNull().default({}),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		reservedAt: timestamp("reserved_at", { withTimezone: true }).defaultNow().notNull(),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
	},
	(table) => ({
		jobIdx: uniqueIndex("audit_execution_plan_job_idx").on(table.jobId),
		statusIdx: index("audit_execution_plan_status_expires_idx").on(table.status, table.expiresAt),
		positiveRequests: check("audit_execution_plan_positive_requests", sql`${table.estimatedRequests} > 0`),
		nonNegativeCost: check("audit_execution_plan_non_negative_cost", sql`${table.estimatedCostCents} >= 0`),
		validStatus: check(
			"audit_execution_plan_valid_status",
			sql`${table.status} IN ('reserved', 'consumed', 'released')`,
		),
	}),
);

export const auditExecutionCheckpoints = pgTable(
	"audit_execution_checkpoints",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		jobId: uuid("job_id").references(() => auditExecutionJobs.id, { onDelete: "set null" }),
		checkpointKey: text("checkpoint_key").notNull(),
		stage: text("stage").notNull(),
		status: text("status").notNull(),
		attemptCount: integer("attempt_count").default(0).notNull(),
		payloadJson: jsonb("payload_json").notNull().default({}),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		operationIdx: uniqueIndex("audit_execution_checkpoints_operation_idx").on(table.auditId, table.checkpointKey),
		stageIdx: index("audit_execution_checkpoints_stage_idx").on(table.auditId, table.stage),
		validStatus: check(
			"audit_execution_checkpoints_valid_status",
			sql`${table.status} IN ('success', 'failure', 'skipped')`,
		),
	}),
);

export const auditProviderResults = pgTable(
	"audit_provider_results",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		jobId: uuid("job_id").references(() => auditExecutionJobs.id, { onDelete: "set null" }),
		checkpointId: uuid("checkpoint_id").references(() => auditExecutionCheckpoints.id, { onDelete: "set null" }),
		platformId: text("platform_id").notNull(),
		promptPosition: smallint("prompt_position").notNull(),
		promptText: text("prompt_text").notNull(),
		runNumber: smallint("run_number").notNull(),
		logicalOperationKey: text("logical_operation_key").notNull(),
		executionSource: text("execution_source").notNull(),
		model: text("model").notNull(),
		engine: text("engine"),
		responseTextRaw: text("response_text_raw"),
		citationUrls: jsonb("citation_urls").notNull().default([]),
		mentionedBrands: jsonb("mentioned_brands").notNull().default([]),
		providerMetadataJson: jsonb("provider_metadata_json").notNull().default({}),
		status: text("status").notNull(),
		retryCount: integer("retry_count").default(0).notNull(),
		vendorRequestId: text("vendor_request_id"),
		targetCountryCode: text("target_country_code"),
		errorCode: text("error_code"),
		startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
		completedAt: timestamp("completed_at", { withTimezone: true }).notNull(),
	},
	(table) => ({
		operationIdx: uniqueIndex("audit_provider_results_operation_idx").on(
			table.auditId,
			table.platformId,
			table.promptPosition,
			table.runNumber,
		),
		platformIdx: index("audit_provider_results_platform_idx").on(table.auditId, table.platformId, table.status),
		validStatus: check(
			"audit_provider_results_valid_status",
			sql`${table.status} IN ('succeeded', 'failed', 'skipped')`,
		),
		positivePositions: check(
			"audit_provider_results_positive_positions",
			sql`${table.promptPosition} > 0 AND ${table.runNumber} > 0`,
		),
	}),
);

export const auditProviderCitations = pgTable(
	"audit_provider_citations",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		resultId: uuid("result_id")
			.notNull()
			.references(() => auditProviderResults.id, { onDelete: "cascade" }),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		url: text("url").notNull(),
		domain: text("domain").notNull(),
		position: integer("position"),
		sourceType: text("source_type").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		resultUrlIdx: uniqueIndex("audit_provider_citations_result_url_idx").on(table.resultId, table.url),
		domainIdx: index("audit_provider_citations_domain_idx").on(table.auditId, table.domain),
	}),
);

export const auditResearchResults = pgTable(
	"audit_research_results",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		jobId: uuid("job_id").references(() => auditExecutionJobs.id, { onDelete: "set null" }),
		subjectType: text("subject_type").notNull(),
		subjectName: text("subject_name").notNull(),
		trustLevel: text("trust_level").notNull(),
		sourceUrl: text("source_url"),
		sourceHost: text("source_host"),
		title: text("title"),
		contentText: text("content_text").notNull(),
		extractedFactsJson: jsonb("extracted_facts_json").notNull().default({}),
		verified: boolean("verified").default(false).notNull(),
		executionSource: text("execution_source").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		subjectIdx: index("audit_research_results_subject_idx").on(table.auditId, table.subjectType, table.subjectName),
		trustIdx: index("audit_research_results_trust_idx").on(table.auditId, table.trustLevel),
		validTrust: check(
			"audit_research_results_valid_trust",
			sql`${table.trustLevel} IN ('customer_provided', 'website_derived', 'external_research', 'ai_interpretation')`,
		),
	}),
);

export const auditBrandAnalyses = pgTable(
	"audit_brand_analyses",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		resultId: uuid("result_id").references(() => auditProviderResults.id, { onDelete: "set null" }),
		subject: text("subject").notNull(),
		subjectType: text("subject_type").notNull(),
		mentioned: boolean("mentioned").notNull(),
		recommended: boolean("recommended").notNull(),
		prominenceJson: jsonb("prominence_json").notNull().default({}),
		sentiment: text("sentiment").notNull(),
		contextJson: jsonb("context_json").notNull().default([]),
		evidenceJson: jsonb("evidence_json").notNull().default([]),
		analyzedAt: timestamp("analyzed_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		resultSubjectIdx: uniqueIndex("audit_brand_analyses_result_subject_idx").on(
			table.auditId,
			table.resultId,
			table.subject,
		),
		subjectIdx: index("audit_brand_analyses_subject_idx").on(table.auditId, table.subject),
		validSubjectType: check(
			"audit_brand_analyses_valid_subject_type",
			sql`${table.subjectType} IN ('target', 'competitor')`,
		),
	}),
);

export const auditScoringResults = pgTable(
	"audit_scoring_results",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		scoringVersion: text("scoring_version").notNull(),
		metricsJson: jsonb("metrics_json").notNull(),
		scoresJson: jsonb("scores_json").notNull(),
		evidenceJson: jsonb("evidence_json").notNull(),
		calculatedAt: timestamp("calculated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		versionIdx: uniqueIndex("audit_scoring_results_version_idx").on(
			table.auditId,
			table.configId,
			table.scoringVersion,
		),
	}),
);

export const auditReservationRecoveryEvents = pgTable(
	"audit_reservation_recovery_events",
	{
		id: uuid("id").defaultRandom().primaryKey().notNull(),
		auditId: uuid("audit_id")
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		reservationId: uuid("reservation_id")
			.notNull()
			.references(() => auditBudgetReservations.id, { onDelete: "restrict" }),
		jobId: uuid("job_id").references(() => auditExecutionJobs.id, { onDelete: "set null" }),
		action: text("action").notNull(),
		reason: text("reason").notNull(),
		activeOperationJson: jsonb("active_operation_json").notNull().default({}),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => ({
		reservationIdx: index("audit_reservation_recovery_reservation_idx").on(table.reservationId, table.createdAt),
		validAction: check("audit_reservation_recovery_valid_action", sql`${table.action} IN ('released', 'retained')`),
	}),
);

export const auditExecutionProgress = pgTable(
	"audit_execution_progress",
	{
		auditId: uuid("audit_id")
			.primaryKey()
			.notNull()
			.references(() => audits.id, { onDelete: "restrict" }),
		configId: uuid("config_id")
			.notNull()
			.references(() => auditExecutionConfigs.id, { onDelete: "restrict" }),
		jobId: uuid("job_id").references(() => auditExecutionJobs.id, { onDelete: "set null" }),
		stage: text("stage").notNull(),
		totalPrompts: integer("total_prompts").default(0).notNull(),
		completedPrompts: integer("completed_prompts").default(0).notNull(),
		failedPrompts: integer("failed_prompts").default(0).notNull(),
		pendingPrompts: integer("pending_prompts").default(0).notNull(),
		platformProgressJson: jsonb("platform_progress_json").notNull().default({}),
		requestAttempts: integer("request_attempts").default(0).notNull(),
		researchProgressJson: jsonb("research_progress_json").notNull().default({}),
		budgetJson: jsonb("budget_json").notNull().default({}),
		lastCheckpointKey: text("last_checkpoint_key"),
		coverage: text("coverage").default("incomplete").notNull(),
		failureReason: text("failure_reason"),
		startedAt: timestamp("started_at", { withTimezone: true }),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => ({
		configIdx: index("audit_execution_progress_config_idx").on(table.configId),
		validCoverage: check(
			"audit_execution_progress_valid_coverage",
			sql`${table.coverage} IN ('complete', 'partial', 'incomplete')`,
		),
	}),
);
