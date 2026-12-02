CREATE TABLE "external_audit_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"prompt" text NOT NULL,
	"platform_id" text NOT NULL,
	"run_number" integer NOT NULL,
	"status" text NOT NULL,
	"run_json" jsonb,
	"error" text,
	"failure_kind" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "external_audit_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "external_audit_runs" ADD CONSTRAINT "external_audit_runs_reference_external_audits_external_ref_fk" FOREIGN KEY ("reference") REFERENCES "public"."external_audits"("external_ref") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "external_audit_runs_identity_idx" ON "external_audit_runs" USING btree ("reference","prompt","platform_id","run_number");