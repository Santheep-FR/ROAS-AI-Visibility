CREATE TABLE "audit_brand_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"result_id" uuid,
	"subject" text NOT NULL,
	"subject_type" text NOT NULL,
	"mentioned" boolean NOT NULL,
	"recommended" boolean NOT NULL,
	"prominence_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sentiment" text NOT NULL,
	"context_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"evidence_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"analyzed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_brand_analyses_valid_subject_type" CHECK ("audit_brand_analyses"."subject_type" IN ('target', 'competitor'))
);
--> statement-breakpoint
CREATE TABLE "audit_execution_checkpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"job_id" uuid,
	"checkpoint_key" text NOT NULL,
	"stage" text NOT NULL,
	"status" text NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_execution_checkpoints_valid_status" CHECK ("audit_execution_checkpoints"."status" IN ('success', 'failure', 'skipped'))
);
--> statement-breakpoint
CREATE TABLE "audit_execution_plan_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"status" text DEFAULT 'reserved' NOT NULL,
	"estimated_requests" integer NOT NULL,
	"estimated_cost_cents" integer DEFAULT 0 NOT NULL,
	"request_breakdown_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"reserved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "audit_execution_plan_positive_requests" CHECK ("audit_execution_plan_reservations"."estimated_requests" > 0),
	CONSTRAINT "audit_execution_plan_non_negative_cost" CHECK ("audit_execution_plan_reservations"."estimated_cost_cents" >= 0),
	CONSTRAINT "audit_execution_plan_valid_status" CHECK ("audit_execution_plan_reservations"."status" IN ('reserved', 'consumed', 'released'))
);
--> statement-breakpoint
CREATE TABLE "audit_execution_progress" (
	"audit_id" uuid PRIMARY KEY NOT NULL,
	"config_id" uuid NOT NULL,
	"job_id" uuid,
	"stage" text NOT NULL,
	"total_prompts" integer DEFAULT 0 NOT NULL,
	"completed_prompts" integer DEFAULT 0 NOT NULL,
	"failed_prompts" integer DEFAULT 0 NOT NULL,
	"pending_prompts" integer DEFAULT 0 NOT NULL,
	"platform_progress_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"request_attempts" integer DEFAULT 0 NOT NULL,
	"research_progress_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"budget_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_checkpoint_key" text,
	"coverage" text DEFAULT 'incomplete' NOT NULL,
	"failure_reason" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_execution_progress_valid_coverage" CHECK ("audit_execution_progress"."coverage" IN ('complete', 'partial', 'incomplete'))
);
--> statement-breakpoint
CREATE TABLE "audit_provider_citations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"result_id" uuid NOT NULL,
	"audit_id" uuid NOT NULL,
	"url" text NOT NULL,
	"domain" text NOT NULL,
	"position" integer NOT NULL,
	"source_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_provider_citations_positive_position" CHECK ("audit_provider_citations"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_provider_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"job_id" uuid,
	"checkpoint_id" uuid,
	"platform_id" text NOT NULL,
	"prompt_position" smallint NOT NULL,
	"prompt_text" text NOT NULL,
	"run_number" smallint NOT NULL,
	"logical_operation_key" text NOT NULL,
	"execution_source" text NOT NULL,
	"model" text NOT NULL,
	"engine" text,
	"response_text_raw" text,
	"citation_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"mentioned_brands" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provider_metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text NOT NULL,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"vendor_request_id" text,
	"target_country_code" text,
	"error_code" text,
	"started_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "audit_provider_results_valid_status" CHECK ("audit_provider_results"."status" IN ('succeeded', 'failed', 'skipped')),
	CONSTRAINT "audit_provider_results_positive_positions" CHECK ("audit_provider_results"."prompt_position" > 0 AND "audit_provider_results"."run_number" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_research_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"job_id" uuid,
	"subject_type" text NOT NULL,
	"subject_name" text NOT NULL,
	"trust_level" text NOT NULL,
	"source_url" text,
	"source_host" text,
	"title" text,
	"content_text" text NOT NULL,
	"extracted_facts_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"execution_source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_research_results_valid_trust" CHECK ("audit_research_results"."trust_level" IN ('customer_provided', 'website_derived', 'external_research', 'ai_interpretation'))
);
--> statement-breakpoint
CREATE TABLE "audit_reservation_recovery_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"job_id" uuid,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"active_operation_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_reservation_recovery_valid_action" CHECK ("audit_reservation_recovery_events"."action" IN ('released', 'retained'))
);
--> statement-breakpoint
CREATE TABLE "audit_scoring_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"scoring_version" text NOT NULL,
	"metrics_json" jsonb NOT NULL,
	"scores_json" jsonb NOT NULL,
	"evidence_json" jsonb NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_execution_configs" DROP CONSTRAINT "audit_execution_configs_positive_limits";--> statement-breakpoint
ALTER TABLE "audit_execution_configs" ADD COLUMN "max_competitors" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_execution_configs" ADD COLUMN "max_prompts" integer DEFAULT 20 NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD COLUMN "lease_owner" text;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD COLUMN "lease_token" text;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD COLUMN "lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD COLUMN "heartbeat_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD COLUMN "cancel_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD COLUMN "max_attempts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_brand_analyses" ADD CONSTRAINT "audit_brand_analyses_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_brand_analyses" ADD CONSTRAINT "audit_brand_analyses_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_brand_analyses" ADD CONSTRAINT "audit_brand_analyses_result_id_audit_provider_results_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."audit_provider_results"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_checkpoints" ADD CONSTRAINT "audit_execution_checkpoints_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_checkpoints" ADD CONSTRAINT "audit_execution_checkpoints_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_checkpoints" ADD CONSTRAINT "audit_execution_checkpoints_job_id_audit_execution_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."audit_execution_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_plan_reservations" ADD CONSTRAINT "audit_execution_plan_reservations_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_plan_reservations" ADD CONSTRAINT "audit_execution_plan_reservations_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_plan_reservations" ADD CONSTRAINT "audit_execution_plan_reservations_job_id_audit_execution_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."audit_execution_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_progress" ADD CONSTRAINT "audit_execution_progress_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_progress" ADD CONSTRAINT "audit_execution_progress_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_execution_progress" ADD CONSTRAINT "audit_execution_progress_job_id_audit_execution_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."audit_execution_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_citations" ADD CONSTRAINT "audit_provider_citations_result_id_audit_provider_results_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."audit_provider_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_citations" ADD CONSTRAINT "audit_provider_citations_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_results" ADD CONSTRAINT "audit_provider_results_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_results" ADD CONSTRAINT "audit_provider_results_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_results" ADD CONSTRAINT "audit_provider_results_job_id_audit_execution_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."audit_execution_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_provider_results" ADD CONSTRAINT "audit_provider_results_checkpoint_id_audit_execution_checkpoints_id_fk" FOREIGN KEY ("checkpoint_id") REFERENCES "public"."audit_execution_checkpoints"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_research_results" ADD CONSTRAINT "audit_research_results_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_research_results" ADD CONSTRAINT "audit_research_results_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_research_results" ADD CONSTRAINT "audit_research_results_job_id_audit_execution_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."audit_execution_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_reservation_recovery_events" ADD CONSTRAINT "audit_reservation_recovery_events_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_reservation_recovery_events" ADD CONSTRAINT "audit_reservation_recovery_events_reservation_id_audit_budget_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."audit_budget_reservations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_reservation_recovery_events" ADD CONSTRAINT "audit_reservation_recovery_events_job_id_audit_execution_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."audit_execution_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_scoring_results" ADD CONSTRAINT "audit_scoring_results_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_scoring_results" ADD CONSTRAINT "audit_scoring_results_config_id_audit_execution_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."audit_execution_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_brand_analyses_result_subject_idx" ON "audit_brand_analyses" USING btree ("audit_id","result_id","subject");--> statement-breakpoint
CREATE INDEX "audit_brand_analyses_subject_idx" ON "audit_brand_analyses" USING btree ("audit_id","subject");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_execution_checkpoints_operation_idx" ON "audit_execution_checkpoints" USING btree ("audit_id","checkpoint_key");--> statement-breakpoint
CREATE INDEX "audit_execution_checkpoints_stage_idx" ON "audit_execution_checkpoints" USING btree ("audit_id","stage");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_execution_plan_job_idx" ON "audit_execution_plan_reservations" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "audit_execution_plan_status_expires_idx" ON "audit_execution_plan_reservations" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "audit_execution_progress_config_idx" ON "audit_execution_progress" USING btree ("config_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_provider_citations_result_url_idx" ON "audit_provider_citations" USING btree ("result_id","url");--> statement-breakpoint
CREATE INDEX "audit_provider_citations_domain_idx" ON "audit_provider_citations" USING btree ("audit_id","domain");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_provider_results_operation_idx" ON "audit_provider_results" USING btree ("audit_id","platform_id","prompt_position","run_number");--> statement-breakpoint
CREATE INDEX "audit_provider_results_platform_idx" ON "audit_provider_results" USING btree ("audit_id","platform_id","status");--> statement-breakpoint
CREATE INDEX "audit_research_results_subject_idx" ON "audit_research_results" USING btree ("audit_id","subject_type","subject_name");--> statement-breakpoint
CREATE INDEX "audit_research_results_trust_idx" ON "audit_research_results" USING btree ("audit_id","trust_level");--> statement-breakpoint
CREATE INDEX "audit_reservation_recovery_reservation_idx" ON "audit_reservation_recovery_events" USING btree ("reservation_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_scoring_results_version_idx" ON "audit_scoring_results" USING btree ("audit_id","config_id","scoring_version");--> statement-breakpoint
CREATE INDEX "audit_execution_jobs_lease_idx" ON "audit_execution_jobs" USING btree ("status","lease_expires_at");--> statement-breakpoint
ALTER TABLE "audit_execution_configs" ADD CONSTRAINT "audit_execution_configs_positive_limits" CHECK ("audit_execution_configs"."runs_per_prompt" > 0 AND "audit_execution_configs"."max_competitors" > 0 AND "audit_execution_configs"."max_prompts" > 0 AND "audit_execution_configs"."max_concurrency" > 0 AND "audit_execution_configs"."max_execution_attempts" > 0 AND "audit_execution_configs"."max_estimated_cost_cents" > 0 AND "audit_execution_configs"."max_vendor_requests" > 0 AND "audit_execution_configs"."max_research_requests" > 0 AND "audit_execution_configs"."max_judge_requests" > 0 AND "audit_execution_configs"."max_crawl_requests" > 0 AND "audit_execution_configs"."execution_timeout_ms" > 0 AND "audit_execution_configs"."cost_table_version" > 0);--> statement-breakpoint
ALTER TABLE "audit_execution_jobs" ADD CONSTRAINT "audit_execution_jobs_max_attempts_positive" CHECK ("audit_execution_jobs"."max_attempts" > 0);