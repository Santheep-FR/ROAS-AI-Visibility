CREATE TYPE "public"."audit_cost_kind" AS ENUM('estimate', 'actual');--> statement-breakpoint
CREATE TYPE "public"."audit_job_status" AS ENUM('queued', 'running', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."audit_operation_type" AS ENUM('answer', 'research', 'judge', 'crawl');--> statement-breakpoint
CREATE TYPE "public"."audit_reservation_status" AS ENUM('reserved', 'consumed', 'released', 'expired');--> statement-breakpoint
CREATE TYPE "public"."audit_status" AS ENUM('draft', 'pending_payment', 'payment_failed', 'paid', 'queued', 'processing', 'completed', 'execution_failed', 'report_generation_failed', 'cancelled', 'refunded');--> statement-breakpoint
CREATE TABLE "audit_access_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_brand_details" (
	"audit_id" uuid PRIMARY KEY NOT NULL,
	"website_url" text NOT NULL,
	"website_url_normalized" text NOT NULL,
	"website_host" text NOT NULL,
	"brand_name" text NOT NULL,
	"category" text NOT NULL,
	"country_text" text NOT NULL,
	"country_code" text,
	"description" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_budget_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"job_id" uuid,
	"logical_operation_key" text NOT NULL,
	"http_attempt_number" integer DEFAULT 1 NOT NULL,
	"operation_type" "audit_operation_type" NOT NULL,
	"provider" text NOT NULL,
	"reserved_requests" integer NOT NULL,
	"reserved_estimated_cost_cents" integer NOT NULL,
	"status" "audit_reservation_status" DEFAULT 'reserved' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "audit_budget_reservations_positive_requests" CHECK ("audit_budget_reservations"."reserved_requests" > 0),
	CONSTRAINT "audit_budget_reservations_non_negative_cost" CHECK ("audit_budget_reservations"."reserved_estimated_cost_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "audit_competitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"website_url" text DEFAULT '' NOT NULL,
	"website_url_normalized" text DEFAULT '' NOT NULL,
	"website_host" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_competitors_position_positive" CHECK ("audit_competitors"."position" > 0),
	CONSTRAINT "audit_competitors_has_content" CHECK ("audit_competitors"."name" <> '' OR "audit_competitors"."website_url" <> '')
);
--> statement-breakpoint
CREATE TABLE "audit_cost_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"usage_id" uuid,
	"config_id" uuid NOT NULL,
	"kind" "audit_cost_kind" NOT NULL,
	"provider" text NOT NULL,
	"operation_type" "audit_operation_type" NOT NULL,
	"cost_table_version" integer NOT NULL,
	"units_json" jsonb NOT NULL,
	"estimated_cost_cents" integer,
	"actual_cost_cents" integer,
	"currency" text DEFAULT 'USD' NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_cost_records_non_negative_estimate" CHECK ("audit_cost_records"."estimated_cost_cents" >= 0),
	CONSTRAINT "audit_cost_records_non_negative_actual" CHECK ("audit_cost_records"."actual_cost_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "audit_cost_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"operation_type" "audit_operation_type" NOT NULL,
	"version" integer NOT NULL,
	"unit_rates_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_to" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_cost_tables_version_positive" CHECK ("audit_cost_tables"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"audit_id" uuid,
	"event_type" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"from_status" text,
	"to_status" text,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_execution_budgets" (
	"config_id" uuid PRIMARY KEY NOT NULL,
	"remaining_vendor_requests" integer NOT NULL,
	"remaining_research_requests" integer NOT NULL,
	"remaining_judge_requests" integer NOT NULL,
	"remaining_crawl_requests" integer NOT NULL,
	"remaining_estimated_cost_cents" integer NOT NULL,
	"reserved_requests" integer DEFAULT 0 NOT NULL,
	"reserved_estimated_cost_cents" integer DEFAULT 0 NOT NULL,
	"consumed_requests" integer DEFAULT 0 NOT NULL,
	"consumed_estimated_cost_cents" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_execution_budgets_non_negative" CHECK ("audit_execution_budgets"."remaining_vendor_requests" >= 0 AND "audit_execution_budgets"."remaining_research_requests" >= 0 AND "audit_execution_budgets"."remaining_judge_requests" >= 0 AND "audit_execution_budgets"."remaining_crawl_requests" >= 0 AND "audit_execution_budgets"."remaining_estimated_cost_cents" >= 0 AND "audit_execution_budgets"."reserved_requests" >= 0 AND "audit_execution_budgets"."reserved_estimated_cost_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "audit_execution_config_competitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"website_url" text DEFAULT '' NOT NULL,
	"website_host" text DEFAULT '' NOT NULL,
	CONSTRAINT "audit_config_competitors_position_positive" CHECK ("audit_execution_config_competitors"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_execution_config_platforms" (
	"config_id" uuid NOT NULL,
	"platform_id" text NOT NULL,
	"model" text NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "audit_config_platforms_pk" PRIMARY KEY("config_id","platform_id"),
	CONSTRAINT "audit_config_platforms_position_positive" CHECK ("audit_execution_config_platforms"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_execution_config_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"prompt_text" text NOT NULL,
	CONSTRAINT "audit_config_prompts_position_positive" CHECK ("audit_execution_config_prompts"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_execution_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_version" integer DEFAULT 1 NOT NULL,
	"config_hash" text NOT NULL,
	"status" text DEFAULT 'frozen' NOT NULL,
	"frozen_at" timestamp with time zone NOT NULL,
	"target_brand_name" text NOT NULL,
	"target_website_url" text NOT NULL,
	"target_country_code" text,
	"research_settings_json" jsonb NOT NULL,
	"citation_settings_json" jsonb NOT NULL,
	"runs_per_prompt" smallint NOT NULL,
	"max_concurrency" smallint NOT NULL,
	"max_execution_attempts" smallint NOT NULL,
	"max_estimated_cost_cents" integer NOT NULL,
	"max_vendor_requests" integer NOT NULL,
	"max_research_requests" integer NOT NULL,
	"max_judge_requests" integer NOT NULL,
	"max_crawl_requests" integer NOT NULL,
	"execution_timeout_ms" integer NOT NULL,
	"cost_table_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_execution_configs_positive_limits" CHECK ("audit_execution_configs"."runs_per_prompt" > 0 AND "audit_execution_configs"."max_concurrency" > 0 AND "audit_execution_configs"."max_execution_attempts" > 0 AND "audit_execution_configs"."max_estimated_cost_cents" > 0 AND "audit_execution_configs"."max_vendor_requests" > 0 AND "audit_execution_configs"."execution_timeout_ms" > 0 AND "audit_execution_configs"."cost_table_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_execution_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"job_type" text NOT NULL,
	"stage_key" text NOT NULL,
	"status" "audit_job_status" DEFAULT 'queued' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "audit_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"prompt_text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_prompts_position_positive" CHECK ("audit_prompts"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_provider_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"job_id" uuid,
	"reservation_id" uuid,
	"logical_operation_key" text NOT NULL,
	"http_attempt_number" integer DEFAULT 1 NOT NULL,
	"provider" text NOT NULL,
	"operation_type" "audit_operation_type" NOT NULL,
	"vendor_request_id" text,
	"request_count" integer DEFAULT 1 NOT NULL,
	"prompt_tokens" bigint,
	"completion_tokens" bigint,
	"total_tokens" bigint,
	"http_status" smallint,
	"success" boolean NOT NULL,
	"error_code" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "audit_provider_usage_request_count_positive" CHECK ("audit_provider_usage"."request_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_rate_limits" (
	"key_hash" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "audit_rate_limits_pk" PRIMARY KEY("key_hash","window_start"),
	CONSTRAINT "audit_rate_limits_positive_count" CHECK ("audit_rate_limits"."count" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_status_transitions" (
	"from_status" text NOT NULL,
	"to_status" text NOT NULL,
	"allowed_actor_types" text[] NOT NULL,
	"requires_payment" boolean DEFAULT false NOT NULL,
	"requires_frozen_config" boolean DEFAULT false NOT NULL,
	CONSTRAINT "audit_status_transitions_pk" PRIMARY KEY("from_status","to_status")
);
--> statement-breakpoint
CREATE TABLE "audit_submission_idempotency" (
	"idempotency_key" text PRIMARY KEY NOT NULL,
	"request_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"audit_id" uuid,
	"response_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "audit_submission_idempotency_status_valid" CHECK ("audit_submission_idempotency"."status" IN ('pending', 'complete'))
);
--> statement-breakpoint
CREATE TABLE "audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_id" text NOT NULL,
	"status" "audit_status" DEFAULT 'draft' NOT NULL,
	"contact_email" text NOT NULL,
	"contact_email_normalized" text NOT NULL,
	"submission_fingerprint" text NOT NULL,
	"dedupe_bucket" text NOT NULL,
	"config_hash" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	CONSTRAINT "audits_version_positive" CHECK ("audits"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "audit_access_tokens" ADD CONSTRAINT "audit_access_tokens_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_brand_details" ADD CONSTRAINT "audit_brand_details_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_budget_reservations" ADD CONSTRAINT "audit_budget_reservations_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_budget_reservations" ADD CONSTRAINT "audit_budget_reservations_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_budget_reservations" ADD CONSTRAINT "audit_budget_reservations_job_id_audit_execution_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."audit_execution_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_competitors" ADD CONSTRAINT "audit_competitors_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_cost_records" ADD CONSTRAINT "audit_cost_records_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_cost_records" ADD CONSTRAINT "audit_cost_records_usage_id_audit_provider_usage_id_fk" FOREIGN KEY ("usage_id") REFERENCES "public"."audit_provider_usage"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_cost_records" ADD CONSTRAINT "audit_cost_records_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_budgets" ADD CONSTRAINT "audit_execution_budgets_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_config_competitors" ADD CONSTRAINT "audit_execution_config_competitors_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_config_platforms" ADD CONSTRAINT "audit_execution_config_platforms_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_config_prompts" ADD CONSTRAINT "audit_execution_config_prompts_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_configs" ADD CONSTRAINT "audit_execution_configs_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD CONSTRAINT "audit_execution_jobs_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD CONSTRAINT "audit_execution_jobs_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_prompts" ADD CONSTRAINT "audit_prompts_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_usage" ADD CONSTRAINT "audit_provider_usage_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_usage" ADD CONSTRAINT "audit_provider_usage_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_usage" ADD CONSTRAINT "audit_provider_usage_job_id_audit_execution_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."audit_execution_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_usage" ADD CONSTRAINT "audit_provider_usage_reservation_id_audit_budget_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."audit_budget_reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_submission_idempotency" ADD CONSTRAINT "audit_submission_idempotency_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_access_tokens_token_hash_idx" ON "audit_access_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "audit_access_tokens_audit_id_idx" ON "audit_access_tokens" USING btree ("audit_id");--> statement-breakpoint
CREATE INDEX "audit_brand_details_website_host_idx" ON "audit_brand_details" USING btree ("website_host");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_budget_reservations_operation_attempt_idx" ON "audit_budget_reservations" USING btree ("audit_id","logical_operation_key","http_attempt_number");--> statement-breakpoint
CREATE INDEX "audit_budget_reservations_status_expires_at_idx" ON "audit_budget_reservations" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_competitors_audit_id_position_idx" ON "audit_competitors" USING btree ("audit_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_competitors_audit_id_name_idx" ON "audit_competitors" USING btree ("audit_id","name");--> statement-breakpoint
CREATE INDEX "audit_competitors_audit_id_website_host_idx" ON "audit_competitors" USING btree ("audit_id","website_host");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_cost_records_usage_id_kind_idx" ON "audit_cost_records" USING btree ("usage_id","kind");--> statement-breakpoint
CREATE INDEX "audit_cost_records_audit_id_kind_idx" ON "audit_cost_records" USING btree ("audit_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_cost_tables_provider_operation_version_idx" ON "audit_cost_tables" USING btree ("provider","operation_type","version");--> statement-breakpoint
CREATE INDEX "audit_cost_tables_effective_from_idx" ON "audit_cost_tables" USING btree ("provider","operation_type","effective_from");--> statement-breakpoint
CREATE INDEX "audit_events_audit_id_occurred_at_idx" ON "audit_events" USING btree ("audit_id","occurred_at");--> statement-breakpoint
CREATE INDEX "audit_events_event_type_occurred_at_idx" ON "audit_events" USING btree ("event_type","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_config_competitors_position_idx" ON "audit_execution_config_competitors" USING btree ("config_id","position");--> statement-breakpoint
CREATE INDEX "audit_config_platforms_position_idx" ON "audit_execution_config_platforms" USING btree ("config_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_config_prompts_position_idx" ON "audit_execution_config_prompts" USING btree ("config_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_execution_configs_audit_id_version_idx" ON "audit_execution_configs" USING btree ("audit_id","config_version");--> statement-breakpoint
CREATE INDEX "audit_execution_configs_config_hash_idx" ON "audit_execution_configs" USING btree ("config_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_execution_configs_audit_id_idx" ON "audit_execution_configs" USING btree ("audit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_execution_jobs_audit_id_job_type_stage_key_idx" ON "audit_execution_jobs" USING btree ("audit_id","job_type","stage_key");--> statement-breakpoint
CREATE INDEX "audit_execution_jobs_status_idx" ON "audit_execution_jobs" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_prompts_audit_id_position_idx" ON "audit_prompts" USING btree ("audit_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_prompts_audit_id_prompt_text_idx" ON "audit_prompts" USING btree ("audit_id","prompt_text");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_provider_usage_operation_attempt_idx" ON "audit_provider_usage" USING btree ("audit_id","logical_operation_key","http_attempt_number");--> statement-breakpoint
CREATE INDEX "audit_provider_usage_provider_operation_idx" ON "audit_provider_usage" USING btree ("provider","operation_type","started_at");--> statement-breakpoint
CREATE INDEX "audit_submission_idempotency_status_idx" ON "audit_submission_idempotency" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "audits_public_id_idx" ON "audits" USING btree ("public_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audits_dedupe_idx" ON "audits" USING btree ("contact_email_normalized","submission_fingerprint","dedupe_bucket");--> statement-breakpoint
CREATE INDEX "audits_status_created_at_idx" ON "audits" USING btree ("status","created_at");