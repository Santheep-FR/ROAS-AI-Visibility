import type { AuditOperationType } from "../services/budget";

export type ProviderErrorCode =
	| "authentication"
	| "invalid_request"
	| "rate_limit"
	| "provider_outage"
	| "network"
	| "timeout"
	| "budget_exhausted"
	| "cancellation"
	| "data_validation"
	| "not_operational";

export type ProviderCapabilities = {
	citations: boolean;
	usage: boolean;
	cancellation: boolean;
	externalHttp: boolean;
};

export type ProviderInput = {
	platformId: string;
	model: string;
	prompt: string;
	brandName: string;
	websiteUrl: string;
	countryCode: string | null;
	timeoutMs: number;
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
	now?: () => Date;
	sleep?: (ms: number) => Promise<void>;
	isCancelled?: () => Promise<boolean> | boolean;
	triggerIndex?: number;
};

export type ProviderTriggerResult = {
	snapshotId: string;
	httpStatus?: number;
	startedAt: Date;
	finishedAt: Date;
};

export type ProviderSnapshotState = {
	snapshotId: string;
	startedAt: Date;
	datasetId?: string;
	httpStatus?: number;
};

export type ProviderUsage = {
	promptTokens?: number;
	completionTokens?: number;
	totalTokens?: number;
	deliveredRecords?: number;
};

export type ProviderOutcome = {
	status: "succeeded" | "failed";
	executionSource: string;
	responseText: string | null;
	citationUrls: string[];
	usage: ProviderUsage;
	model: string;
	vendorRequestId?: string;
	httpStatus?: number;
	errorCode?: ProviderErrorCode;
	errorMessage?: string;
	retryable: boolean;
	providerMetadata: Record<string, unknown>;
	startedAt: Date;
	finishedAt: Date;
};

export type ProviderAdapter = {
	platformId: string;
	label: string;
	capabilities: Readonly<ProviderCapabilities>;
	isOperational(): boolean;
	execute(input: ProviderInput): Promise<ProviderOutcome>;
	start?(input: ProviderInput): Promise<ProviderTriggerResult>;
	collect?(input: ProviderInput, state: ProviderSnapshotState): Promise<ProviderOutcome>;
	cancel?(input: ProviderInput, state: ProviderSnapshotState): Promise<void>;
};

export type StagedProviderAdapter = ProviderAdapter & {
	start: NonNullable<ProviderAdapter["start"]>;
	collect: NonNullable<ProviderAdapter["collect"]>;
};

export function isStagedProviderAdapter(adapter: ProviderAdapter): adapter is StagedProviderAdapter {
	return typeof adapter.start === "function" && typeof adapter.collect === "function";
}

export class ProviderRequestError extends Error {
	constructor(
		public readonly code: ProviderErrorCode,
		message: string,
		public readonly retryable: boolean,
		public readonly httpStatus?: number,
	) {
		super(message);
		this.name = "ProviderRequestError";
	}
}

export class ProviderSnapshotPendingError extends ProviderRequestError {
	constructor() {
		super("timeout", "The Bright Data snapshot is still running.", false);
		this.name = "ProviderSnapshotPendingError";
	}
}

export class ProviderSnapshotFailedError extends ProviderRequestError {
	constructor() {
		super("provider_outage", "Bright Data reported a terminal snapshot failure.", false);
		this.name = "ProviderSnapshotFailedError";
	}
}

export class ProviderSnapshotCanceledError extends ProviderRequestError {
	constructor() {
		super("cancellation", "Bright Data reported a canceled snapshot.", false);
		this.name = "ProviderSnapshotCanceledError";
	}
}

export class ProviderTriggerAmbiguousError extends ProviderRequestError {
	constructor(cause: ProviderRequestError) {
		super(
			cause.code,
			"The Bright Data trigger outcome is unknown; do not retry automatically.",
			false,
			cause.httpStatus,
		);
		this.name = "ProviderTriggerAmbiguousError";
	}
}

export function isAnswerOperation(type: AuditOperationType): boolean {
	return type === "answer";
}
