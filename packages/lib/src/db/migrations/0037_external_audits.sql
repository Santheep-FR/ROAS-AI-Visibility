CREATE TABLE "external_audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"external_ref" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"config_hash" text NOT NULL,
	"payment_event_ref" text NOT NULL,
	"customer_email" text NOT NULL,
	"brand_name" text NOT NULL,
	"brand_website" text NOT NULL,
	"target_country" text NOT NULL,
	"competitors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prompts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"result_json" jsonb,
	"error_message" text,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"completed_at" timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX "external_audits_external_ref_idx" ON "external_audits" USING btree ("external_ref");
--> statement-breakpoint
CREATE UNIQUE INDEX "external_audits_idempotency_key_idx" ON "external_audits" USING btree ("idempotency_key");
--> statement-breakpoint
CREATE UNIQUE INDEX "external_audits_payment_event_ref_idx" ON "external_audits" USING btree ("payment_event_ref");
--> statement-breakpoint
CREATE INDEX "external_audits_created_at_idx" ON "external_audits" USING btree ("created_at");
--> statement-breakpoint
ALTER TABLE "external_audits" ENABLE ROW LEVEL SECURITY;
