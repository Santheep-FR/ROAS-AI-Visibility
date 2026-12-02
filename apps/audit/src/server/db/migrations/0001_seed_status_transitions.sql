INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('draft', 'pending_payment', ARRAY['system'], false, true);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('draft', 'cancelled', ARRAY['customer', 'operator'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('pending_payment', 'paid', ARRAY['webhook'], true, true);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('pending_payment', 'payment_failed', ARRAY['webhook', 'system'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('pending_payment', 'cancelled', ARRAY['customer', 'operator'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('payment_failed', 'pending_payment', ARRAY['system', 'customer'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('paid', 'queued', ARRAY['system'], true, true);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('paid', 'cancelled', ARRAY['operator'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('paid', 'refunded', ARRAY['webhook', 'operator'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('queued', 'processing', ARRAY['worker'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('queued', 'cancelled', ARRAY['operator'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('processing', 'completed', ARRAY['worker', 'system'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('processing', 'execution_failed', ARRAY['worker', 'system'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('processing', 'report_generation_failed', ARRAY['worker'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('processing', 'cancelled', ARRAY['worker', 'operator'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('processing', 'refunded', ARRAY['webhook', 'operator'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('report_generation_failed', 'processing', ARRAY['worker', 'operator'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('execution_failed', 'queued', ARRAY['operator'], false, false);
--> statement-breakpoint
INSERT INTO "audit_status_transitions" ("from_status", "to_status", "allowed_actor_types", "requires_payment", "requires_frozen_config") VALUES ('completed', 'refunded', ARRAY['webhook', 'operator'], false, false);
