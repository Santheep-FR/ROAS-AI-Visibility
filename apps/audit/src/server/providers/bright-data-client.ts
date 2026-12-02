import { AUDIT_LIMITS } from "../config/limits";
import { BRIGHTDATA_BASE_URL, getBrightDataToken } from "../config/providers";
import { isRecord, type JsonRecord, readString } from "./json";
import type { ProviderSnapshotState, ProviderTriggerResult } from "./types";
import {
	ProviderRequestError,
	ProviderSnapshotCanceledError,
	ProviderSnapshotFailedError,
	ProviderSnapshotPendingError,
	ProviderTriggerAmbiguousError,
} from "./types";

export type BrightDataRequestOptions = {
	timeoutMs?: number;
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
};

export type BrightDataCollectionOptions = BrightDataRequestOptions & {
	pollIntervalMs?: number;
	snapshotTimeoutMs?: number;
	sleep?: (ms: number) => Promise<void>;
	isCancelled?: () => Promise<boolean> | boolean;
};

export type BrightDataProgress = {
	status: string;
};

type BrightDataResponse = {
	httpStatus: number;
	json: unknown;
	startedAt: Date;
	finishedAt: Date;
};

function timeoutMsFor(options: BrightDataRequestOptions): number {
	return Number.isFinite(options.timeoutMs) && options.timeoutMs && options.timeoutMs > 0
		? options.timeoutMs
		: AUDIT_LIMITS.executionTimeoutMs;
}

function combineSignals(options: BrightDataRequestOptions): AbortSignal {
	const timeoutSignal = AbortSignal.timeout(timeoutMsFor(options));
	return options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
}

function classifyFetchError(error: unknown, options: BrightDataRequestOptions): ProviderRequestError {
	if (options.signal?.aborted)
		return new ProviderRequestError("cancellation", "The Bright Data request was cancelled.", false);
	if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
		return new ProviderRequestError("timeout", "Bright Data request timed out.", true);
	}
	return new ProviderRequestError("network", "Bright Data could not be reached.", true);
}

function classifyHttpStatus(status: number): ProviderRequestError {
	if (status === 401 || status === 403) {
		return new ProviderRequestError("authentication", "Bright Data rejected the supplied credentials.", false, status);
	}
	if (status === 429) return new ProviderRequestError("rate_limit", "Bright Data rate limit reached.", true, status);
	if (status === 400) {
		return new ProviderRequestError("invalid_request", "Bright Data rejected the request input.", false, status);
	}
	if (status >= 500) {
		return new ProviderRequestError("provider_outage", "Bright Data is temporarily unavailable.", true, status);
	}
	return new ProviderRequestError(
		"data_validation",
		status === 404 ? "The Bright Data snapshot was not found." : "Bright Data rejected the request.",
		false,
		status,
	);
}

async function request(
	method: "GET" | "POST",
	url: URL,
	options: BrightDataRequestOptions,
	body?: JsonRecord,
): Promise<BrightDataResponse> {
	if (options.signal?.aborted) {
		throw new ProviderRequestError("cancellation", "The Bright Data request was cancelled.", false);
	}

	const startedAt = new Date();
	let response: Response;
	try {
		response = await (options.fetchImpl ?? fetch)(url, {
			body: body ? JSON.stringify(body) : undefined,
			headers: {
				Authorization: `Bearer ${getBrightDataToken()}`,
				"Content-Type": "application/json",
			},
			method,
			signal: combineSignals(options),
		});
	} catch (error) {
		throw classifyFetchError(error, options);
	}
	const finishedAt = new Date();
	if (!response.ok) throw classifyHttpStatus(response.status);

	let rawText: string;
	try {
		rawText = await response.text();
	} catch {
		throw new ProviderRequestError("network", "Bright Data response could not be read.", true, response.status);
	}
	if (Buffer.byteLength(rawText, "utf8") > AUDIT_LIMITS.brightDataResponseBytes) {
		throw new ProviderRequestError("data_validation", "Bright Data response was too large.", false, response.status);
	}

	let json: unknown;
	try {
		json = JSON.parse(rawText);
	} catch {
		throw new ProviderRequestError(
			"data_validation",
			"Bright Data returned a response that could not be parsed.",
			false,
			response.status,
		);
	}
	return { httpStatus: response.status, json, startedAt, finishedAt };
}

export type BrightDataTrigger = ProviderTriggerResult & { httpStatus: number };

function isAmbiguousTriggerError(error: unknown): error is ProviderRequestError {
	if (!(error instanceof ProviderRequestError)) return false;
	if (error.code === "network" || error.code === "timeout") return true;
	if (error.httpStatus === undefined) return false;
	return (error.httpStatus >= 200 && error.httpStatus < 300) || error.httpStatus >= 500;
}

export async function triggerBrightDataSnapshot(
	datasetId: string,
	input: JsonRecord,
	options: BrightDataRequestOptions = {},
): Promise<BrightDataTrigger> {
	const url = new URL(`${BRIGHTDATA_BASE_URL}/datasets/v3/trigger`);
	url.searchParams.set("dataset_id", datasetId);
	url.searchParams.set("include_errors", "true");
	url.searchParams.set("notify", "false");

	let response: BrightDataResponse;
	try {
		response = await request("POST", url, options, { input: [input] });
	} catch (error) {
		if (isAmbiguousTriggerError(error)) throw new ProviderTriggerAmbiguousError(error);
		throw error;
	}

	let snapshotId: string | undefined;
	try {
		snapshotId = isRecord(response.json) ? readString(response.json.snapshot_id) : undefined;
	} catch {
		snapshotId = undefined;
	}
	if (!snapshotId) {
		throw new ProviderTriggerAmbiguousError(
			new ProviderRequestError(
				"data_validation",
				"Bright Data did not return a snapshot ID.",
				false,
				response.httpStatus,
			),
		);
	}
	return {
		httpStatus: response.httpStatus,
		snapshotId,
		startedAt: response.startedAt,
		finishedAt: response.finishedAt,
	};
}

export async function getBrightDataProgress(
	snapshotId: string,
	options: BrightDataRequestOptions = {},
): Promise<BrightDataProgress> {
	const url = new URL(`${BRIGHTDATA_BASE_URL}/datasets/v3/progress/${encodeURIComponent(snapshotId)}`);
	const response = await request("GET", url, options);
	const status = isRecord(response.json) ? readString(response.json.status) : undefined;
	if (!status) {
		throw new ProviderRequestError(
			"data_validation",
			"Bright Data returned no snapshot status.",
			false,
			response.httpStatus,
		);
	}
	return { status: status.toLowerCase() };
}

export async function downloadBrightDataSnapshot(
	snapshotId: string,
	options: BrightDataRequestOptions = {},
): Promise<unknown[]> {
	const url = new URL(`${BRIGHTDATA_BASE_URL}/datasets/v3/snapshot/${encodeURIComponent(snapshotId)}`);
	url.searchParams.set("format", "json");
	const response = await request("GET", url, options);
	if (Array.isArray(response.json)) return response.json;
	if (isRecord(response.json) && Array.isArray(response.json.data)) return response.json.data;
	throw new ProviderRequestError(
		"data_validation",
		"Bright Data returned no snapshot records.",
		false,
		response.httpStatus,
	);
}

export async function cancelBrightDataSnapshot(
	snapshotId: string,
	options: BrightDataRequestOptions = {},
): Promise<void> {
	const url = new URL(`${BRIGHTDATA_BASE_URL}/datasets/v3/snapshot/${encodeURIComponent(snapshotId)}/cancel`);
	await request("POST", url, options);
}

async function assertCollectionActive(options: BrightDataCollectionOptions): Promise<void> {
	if (options.signal?.aborted || (options.isCancelled && (await options.isCancelled()))) {
		throw new ProviderRequestError("cancellation", "The Bright Data collection was cancelled.", false);
	}
}

function sleepForPoll(ms: number, signal: AbortSignal | undefined): Promise<void> {
	if (signal?.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		function onAbort() {
			clearTimeout(timer);
			resolve();
		}
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export async function collectBrightDataSnapshot(
	state: ProviderSnapshotState,
	options: BrightDataCollectionOptions = {},
): Promise<unknown[]> {
	const pollIntervalMs = options.pollIntervalMs ?? AUDIT_LIMITS.brightDataPollIntervalMs;
	const snapshotTimeoutMs = options.snapshotTimeoutMs ?? AUDIT_LIMITS.brightDataSnapshotTimeoutMs;
	const deadline = Date.now() + snapshotTimeoutMs;
	const requestOptions: BrightDataRequestOptions = {
		fetchImpl: options.fetchImpl,
		signal: options.signal,
		timeoutMs: options.timeoutMs,
	};

	while (true) {
		await assertCollectionActive(options);
		const progress = await getBrightDataProgress(state.snapshotId, requestOptions);
		if (progress.status === "ready") break;
		if (progress.status === "failed") {
			throw new ProviderSnapshotFailedError();
		}
		if (progress.status === "canceled") {
			throw new ProviderSnapshotCanceledError();
		}
		if (Date.now() + pollIntervalMs >= deadline) {
			throw new ProviderSnapshotPendingError();
		}
		await (options.sleep ?? ((ms: number) => sleepForPoll(ms, options.signal)))(pollIntervalMs);
	}

	await assertCollectionActive(options);
	return downloadBrightDataSnapshot(state.snapshotId, requestOptions);
}
