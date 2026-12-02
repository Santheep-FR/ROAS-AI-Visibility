DROP INDEX IF EXISTS "audit_webhook_events_event_type_received_at_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "audit_webhook_events_status_received_at_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "audit_webhook_events_provider_event_id_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "audit_payments_audit_id_created_at_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "audit_payments_one_active_checkout_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "audit_payments_idempotency_key_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "audit_payments_payment_intent_id_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "audit_payments_checkout_session_id_idx";--> statement-breakpoint
ALTER TABLE "audit_webhook_events" DROP CONSTRAINT IF EXISTS "audit_webhook_events_payment_id_audit_payments_id_fk";--> statement-breakpoint
ALTER TABLE "audit_payments" DROP CONSTRAINT IF EXISTS "audit_payments_audit_id_audits_id_fk";--> statement-breakpoint
DROP TABLE IF EXISTS "audit_webhook_events";--> statement-breakpoint
DROP TABLE IF EXISTS "audit_payments";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."audit_webhook_event_status";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."audit_payment_status";
