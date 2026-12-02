import { AUDIT_LIMITS } from "../config/limits";
import { getBrightDataLanguageCode, hasBrightDataToken } from "../config/providers";
import {
	type BrightDataRequestOptions,
	cancelBrightDataSnapshot,
	collectBrightDataSnapshot,
	triggerBrightDataSnapshot,
} from "./bright-data-client";
import { type BrightDataPlatform, extractBrightDataContent } from "./bright-data-extract";
import { isRecord, type JsonRecord } from "./json";
import type { ProviderAdapter, ProviderInput, ProviderOutcome, ProviderSnapshotState } from "./types";
import { ProviderRequestError } from "./types";

export type BrightDataAdapterConfig = {
	platformId: BrightDataPlatform;
	label: string;
	datasetId: string;
	pageUrl: string;
	executionSource: string;
	buildInput(input: ProviderInput): JsonRecord;
};

function countryFor(input: ProviderInput): string | undefined {
	const country = input.countryCode?.trim().toUpperCase();
	return country || undefined;
}

function validate(input: ProviderInput): void {
	if (!input.prompt.trim()) {
		throw new ProviderRequestError("invalid_request", "A non-empty prompt is required.", false);
	}
	if (input.signal?.aborted) {
		throw new ProviderRequestError("cancellation", "The Bright Data request was cancelled.", false);
	}
	if (!hasBrightDataToken()) {
		throw new ProviderRequestError("not_operational", "BRIGHTDATA_API_TOKEN is required for this provider.", false);
	}
}

function validateCancel(): void {
	if (!hasBrightDataToken()) {
		throw new ProviderRequestError("not_operational", "BRIGHTDATA_API_TOKEN is required for this provider.", false);
	}
}

function requestOptions(input: ProviderInput): BrightDataRequestOptions {
	return {
		fetchImpl: input.fetchImpl,
		signal: input.signal,
		timeoutMs:
			Number.isFinite(input.timeoutMs) && input.timeoutMs > 0 ? input.timeoutMs : AUDIT_LIMITS.executionTimeoutMs,
	};
}

function cancelOptions(input: ProviderInput): BrightDataRequestOptions {
	return {
		fetchImpl: input.fetchImpl,
		timeoutMs: AUDIT_LIMITS.brightDataCancelTimeoutMs,
	};
}

export function createBrightDataAdapter(config: BrightDataAdapterConfig): ProviderAdapter {
	const start = async (input: ProviderInput) => {
		validate(input);
		const trigger = await triggerBrightDataSnapshot(config.datasetId, config.buildInput(input), requestOptions(input));
		return {
			snapshotId: trigger.snapshotId,
			httpStatus: trigger.httpStatus,
			startedAt: trigger.startedAt,
			finishedAt: trigger.finishedAt,
		};
	};

	const collect = async (input: ProviderInput, state: ProviderSnapshotState): Promise<ProviderOutcome> => {
		validate(input);
		const records = await collectBrightDataSnapshot(
			{ datasetId: config.datasetId, ...state },
			{
				...requestOptions(input),
				isCancelled: input.isCancelled,
				sleep: input.sleep,
				snapshotTimeoutMs: AUDIT_LIMITS.brightDataSnapshotTimeoutMs,
				pollIntervalMs: AUDIT_LIMITS.brightDataPollIntervalMs,
			},
		);
		let content: ReturnType<typeof extractBrightDataContent>;
		try {
			content = extractBrightDataContent(records, input.prompt, config.platformId, input.triggerIndex);
		} catch (error) {
			if (!(error instanceof ProviderRequestError)) throw error;
			return {
				status: "failed",
				executionSource: config.executionSource,
				responseText: null,
				citationUrls: [],
				usage: { deliveredRecords: records.length },
				model: input.model,
				vendorRequestId: state.snapshotId,
				httpStatus: state.httpStatus,
				errorCode: error.code,
				errorMessage: error.message,
				retryable: false,
				providerMetadata: {
					platform: config.platformId,
					datasetId: config.datasetId,
					snapshotId: state.snapshotId,
					recordCount: records.length,
					vendorErrorRecords: records.filter(isRecord),
				},
				startedAt: state.startedAt,
				finishedAt: input.now?.() ?? new Date(),
			};
		}
		return {
			status: "succeeded",
			executionSource: config.executionSource,
			responseText: content.text,
			citationUrls: content.citationUrls,
			usage: { deliveredRecords: records.length },
			model: content.model || input.model,
			vendorRequestId: state.snapshotId,
			httpStatus: state.httpStatus,
			providerMetadata: {
				platform: config.platformId,
				datasetId: config.datasetId,
				snapshotId: state.snapshotId,
				prompt: content.prompt ?? input.prompt,
				country: content.country ?? countryFor(input) ?? null,
				answerHtml: content.answerHtml,
				answerTextMarkdown: content.answerTextMarkdown,
				citations: content.citations,
				supportingSources: content.supportingSources,
				linksAttached: content.linksAttached,
				index: content.index,
				rawRecord: content.rawRecord,
				vendorErrorRecords: content.vendorErrorRecords,
			},
			retryable: false,
			startedAt: state.startedAt,
			finishedAt: input.now?.() ?? new Date(),
		};
	};

	return Object.freeze({
		platformId: config.platformId,
		label: config.label,
		capabilities: Object.freeze({ citations: true, usage: false, cancellation: true, externalHttp: true }),
		isOperational: () => hasBrightDataToken(),
		start,
		collect,
		async cancel(input, state) {
			validateCancel();
			await cancelBrightDataSnapshot(state.snapshotId, cancelOptions(input));
		},
		async execute(input) {
			const trigger = await start(input);
			return collect(input, { datasetId: config.datasetId, ...trigger });
		},
	});
}

export function brightDataCountryAndLanguage(input: ProviderInput): JsonRecord {
	const country = countryFor(input);
	return {
		...(country ? { country } : {}),
		hl: getBrightDataLanguageCode(),
	};
}
