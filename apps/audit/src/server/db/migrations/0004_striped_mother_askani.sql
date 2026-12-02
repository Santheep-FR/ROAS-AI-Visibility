CREATE TYPE "public"."audit_payment_status" AS ENUM('creating', 'checkout', 'paid', 'failed', 'expired', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."audit_webhook_event_status" AS ENUM('received', 'processed', 'failed');--> statement-breakpoint
CREATE TABLE "audit_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"provider" text DEFAULT 'stripe' NOT NULL,
	"checkout_session_id" text,
	"payment_intent_id" text,
	"idempotency_key" text NOT NULL,
	"amount_minor_units" integer NOT NULL,
	"currency" text NOT NULL,
	"config_hash" text NOT NULL,
	"free_checkout" boolean DEFAULT false NOT NULL,
	"checkout_url" text,
	"status" "audit_payment_status" DEFAULT 'creating' NOT NULL,
	"expires_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"failure_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_payments_amount_non_negative" CHECK ("audit_payments"."amount_minor_units" >= 0),
	CONSTRAINT "audit_payments_currency_format" CHECK (length("audit_payments"."currency") = 3 AND "audit_payments"."currency" = lower("audit_payments"."currency"))
);
--> statement-breakpoint
CREATE TABLE "audit_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid,
	"provider" text DEFAULT 'stripe' NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload_hash" text NOT NULL,
	"status" "audit_webhook_event_status" DEFAULT 'received' NOT NULL,
	"attempt_count" integer DEFAULT 1 NOT NULL,
	"last_error" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "audit_webhook_events_attempt_count_positive" CHECK ("audit_webhook_events"."attempt_count" > 0)
);
--> statement-breakpoint
ALTER TABLE "audit_payments" ADD CONSTRAINT "audit_payments_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_webhook_events" ADD CONSTRAINT "audit_webhook_events_payment_id_audit_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."audit_payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_payments_checkout_session_id_idx" ON "audit_payments" USING btree ("checkout_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_payments_payment_intent_id_idx" ON "audit_payments" USING btree ("payment_intent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_payments_idempotency_key_idx" ON "audit_payments" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_payments_one_active_checkout_idx" ON "audit_payments" USING btree ("audit_id") WHERE "audit_payments"."status" = 'checkout';--> statement-breakpoint
CREATE INDEX "audit_payments_audit_id_created_at_idx" ON "audit_payments" USING btree ("audit_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_webhook_events_provider_event_id_idx" ON "audit_webhook_events" USING btree ("provider","event_id");--> statement-breakpoint
CREATE INDEX "audit_webhook_events_status_received_at_idx" ON "audit_webhook_events" USING btree ("status","received_at");--> statement-breakpoint
CREATE INDEX "audit_webhook_events_event_type_received_at_idx" ON "audit_webhook_events" USING btree ("event_type","received_at");