export class AuditDomainError extends Error {
	constructor(
		public readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "AuditDomainError";
	}
}

export class ValidationFailedError extends AuditDomainError {
	constructor(message: string) {
		super("validation_error", message);
	}
}

export class DuplicateAuditError extends AuditDomainError {
	constructor() {
		super("duplicate_submission", "An identical audit was already submitted today.");
	}
}

export class IdempotencyConflictError extends AuditDomainError {
	constructor() {
		super("idempotency_conflict", "This idempotency key was already used for different content.");
	}
}

export class IdempotencyInProgressError extends AuditDomainError {
	constructor() {
		super("idempotency_in_progress", "A submission with this idempotency key is still being processed.");
	}
}

export class InvalidTransitionError extends AuditDomainError {
	constructor(from: string, to: string) {
		super("invalid_transition", `Cannot change audit status from ${from} to ${to}.`);
	}
}

export class AuditNotFoundError extends AuditDomainError {
	constructor() {
		super("not_found", "The audit was not found.");
	}
}

export class AccessDeniedError extends AuditDomainError {
	constructor() {
		super("access_denied", "The audit is unavailable or the access link is invalid.");
	}
}

export class BudgetExhaustedError extends AuditDomainError {
	constructor() {
		super("budget_exhausted", "The audit budget does not allow this operation.");
	}
}

export class BrightDataDisabledError extends AuditDomainError {
	constructor() {
		super("bright_data_disabled", "Bright Data execution is disabled by operator configuration.");
	}
}

export type ReservationConflictReason = "already_consumed" | "released_by_recovery" | "invalid_state";

export class ReservationConflictError extends AuditDomainError {
	constructor(public readonly reason: ReservationConflictReason = "invalid_state") {
		super("reservation_conflict", `This logical operation was already reserved (${reason}).`);
	}
}

export class SettlementError extends AuditDomainError {
	constructor(message = "The paid operation could not be settled safely.") {
		super("settlement_failed", message);
	}
}

export class SnapshotPendingError extends AuditDomainError {
	constructor() {
		super("snapshot_pending", "The vendor snapshot is still running; polling must resume on the same snapshot.");
	}
}

export class ReportNotReadyError extends AuditDomainError {
	constructor(message = "The report is not ready for download yet.") {
		super("report_not_ready", message);
	}
}

export class TriggerReconciliationRequiredError extends AuditDomainError {
	constructor() {
		super("trigger_unknown", "The paid trigger outcome is unresolved and requires explicit reconciliation.");
	}
}

export class RateLimitError extends AuditDomainError {
	constructor(public readonly retryAfterSeconds: number) {
		super("rate_limited", "Too many requests. Try again later.");
	}
}

export class ExecutionAuthorizationError extends AuditDomainError {
	constructor(message = "This audit is not authorized for execution.") {
		super("execution_unauthorized", message);
	}
}

export class JobClaimError extends AuditDomainError {
	constructor() {
		super("job_claim_failed", "The execution job could not be claimed.");
	}
}

export class InvalidPaymentSignatureError extends AuditDomainError {
	constructor() {
		super("invalid_webhook_signature", "The payment webhook signature is invalid.");
	}
}

export class PaymentValidationError extends AuditDomainError {
	constructor(message = "The payment event did not match the audit checkout.") {
		super("payment_validation_failed", message);
	}
}

export class PaymentConflictError extends AuditDomainError {
	constructor(message = "The payment event conflicts with a previously processed event.") {
		super("payment_conflict", message);
	}
}

export class CheckoutUnavailableError extends AuditDomainError {
	constructor(message = "This audit is not available for checkout.") {
		super("checkout_unavailable", message);
	}
}

export class PaymentProviderError extends AuditDomainError {
	constructor() {
		super("payment_provider_error", "The payment provider could not complete this request.");
	}
}

export class CheckpointConflictError extends AuditDomainError {
	constructor() {
		super("checkpoint_conflict", "The execution checkpoint changed concurrently.");
	}
}
