import { InvalidTransitionError } from "../services/errors";

export const FREE_EXECUTION_AUTHORIZED_EVENT = "free_execution_authorized";

export const AUDIT_STATUSES = [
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
] as const;

export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export const AUDIT_ACTOR_TYPES = ["customer", "system", "operator", "webhook", "worker", "developer"] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

export type TransitionRule = {
	from: AuditStatus;
	to: AuditStatus;
	actors: readonly AuditActorType[];
	requiresFrozenConfig?: boolean;
	requiresVerifiedPayment?: boolean;
	requiresFreeAuthorization?: boolean;
};

export const AUDIT_TRANSITIONS: readonly TransitionRule[] = Object.freeze([
	{ from: "draft", to: "pending_payment", actors: ["system"], requiresFrozenConfig: true },
	{
		from: "draft",
		to: "queued",
		actors: ["system"],
		requiresFrozenConfig: true,
		requiresFreeAuthorization: true,
	},
	{ from: "draft", to: "cancelled", actors: ["customer", "operator"] },
	{
		from: "pending_payment",
		to: "paid",
		actors: ["webhook", "developer"],
		requiresFrozenConfig: true,
		requiresVerifiedPayment: true,
	},
	{ from: "pending_payment", to: "payment_failed", actors: ["webhook", "system"] },
	{ from: "pending_payment", to: "cancelled", actors: ["customer", "operator"] },
	{ from: "payment_failed", to: "pending_payment", actors: ["system", "customer"] },
	{ from: "paid", to: "queued", actors: ["system"], requiresFrozenConfig: true, requiresVerifiedPayment: true },
	{ from: "paid", to: "cancelled", actors: ["operator"] },
	{ from: "paid", to: "refunded", actors: ["webhook", "operator"] },
	{ from: "queued", to: "processing", actors: ["worker"] },
	{ from: "queued", to: "cancelled", actors: ["operator"] },
	{ from: "processing", to: "completed", actors: ["worker", "system"] },
	{ from: "processing", to: "execution_failed", actors: ["worker", "system"] },
	{ from: "processing", to: "report_generation_failed", actors: ["worker"] },
	{ from: "processing", to: "cancelled", actors: ["worker", "operator"] },
	{ from: "processing", to: "refunded", actors: ["webhook", "operator"] },
	{ from: "report_generation_failed", to: "processing", actors: ["worker", "operator"] },
	{ from: "execution_failed", to: "queued", actors: ["operator"] },
	{ from: "completed", to: "refunded", actors: ["webhook", "operator"] },
]);

export function findTransition(from: AuditStatus, to: AuditStatus): TransitionRule | undefined {
	return AUDIT_TRANSITIONS.find((rule) => rule.from === from && rule.to === to);
}

export function assertAllowedTransition(input: {
	from: AuditStatus;
	to: AuditStatus;
	actorType: AuditActorType;
	hasFrozenConfig: boolean;
	hasVerifiedPayment: boolean;
	developmentAuthorized?: boolean;
	freeAuthorized?: boolean;
}): void {
	const rule = findTransition(input.from, input.to);
	if (!rule?.actors.includes(input.actorType)) {
		throw new InvalidTransitionError(input.from, input.to);
	}
	if (rule.requiresFrozenConfig && !input.hasFrozenConfig) {
		throw new InvalidTransitionError(input.from, input.to);
	}
	if (rule.requiresVerifiedPayment && !input.hasVerifiedPayment && !input.developmentAuthorized) {
		throw new InvalidTransitionError(input.from, input.to);
	}
	if (rule.requiresFreeAuthorization && !input.freeAuthorized) {
		throw new InvalidTransitionError(input.from, input.to);
	}
}
