UPDATE "audit_status_transitions"
SET "allowed_actor_types" = ARRAY['webhook']
WHERE "from_status" = 'pending_payment' AND "to_status" = 'paid';
