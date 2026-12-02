import type { auditProviderResults } from "../db/schema";
import type { FrozenExecutionConfig } from "./execution-config";
import {
	ProductAClientError,
	type ProductAExternalAuditFailedRun,
	type ProductAExternalAuditResult,
	type ProductAExternalAuditRun,
} from "./product-a-client";

export type ProviderResultInsert = typeof auditProviderResults.$inferInsert;

type PromptPositions = Map<string, number>;

type RunMapping = {
	platformId: string;
	promptPosition: number;
	keyBase: string;
};

function promptKey(value: string): string {
	return value.trim().toLowerCase();
}

function operationKey(platformId: string, promptPosition: number, runNumber: number): string {
	return `${platformId}:${promptPosition}:${runNumber}`;
}

function timestamp(value: string, fallback: Date): Date {
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

function promptText(config: FrozenExecutionConfig, position: number, fallback: string): string {
	return config.prompts.find((prompt) => prompt.position === position)?.text ?? fallback;
}

function mapRun(
	run: ProductAExternalAuditRun,
	promptPositions: PromptPositions,
	configuredPlatforms: Set<string>,
): RunMapping | null {
	const platformId = run.platformId || run.model;
	const promptPosition = promptPositions.get(promptKey(run.prompt));
	if (!configuredPlatforms.has(platformId) || !promptPosition) return null;
	return { platformId, promptPosition, keyBase: operationKey(platformId, promptPosition, 0) };
}

function nextRunNumber(runNumbers: Map<string, number>, keyBase: string, maximum: number): number | null {
	const next = (runNumbers.get(keyBase) ?? 0) + 1;
	if (next > maximum) return null;
	runNumbers.set(keyBase, next);
	return next;
}

function reserveRunNumber(
	runNumbers: Map<string, number>,
	keyBase: string,
	explicit: number | undefined,
	maximum: number,
): number | null {
	if (
		typeof explicit === "number" &&
		Number.isInteger(explicit) &&
		explicit > 0 &&
		explicit <= maximum &&
		(runNumbers.get(keyBase) ?? 0) < explicit
	) {
		runNumbers.set(keyBase, explicit);
		return explicit;
	}
	return nextRunNumber(runNumbers, keyBase, maximum);
}

function buildRunRow(
	config: FrozenExecutionConfig,
	result: ProductAExternalAuditResult,
	run: ProductAExternalAuditRun,
	mapping: RunMapping,
	runNumber: number,
	jobId: string,
	completedAt: Date,
): ProviderResultInsert {
	const key = operationKey(mapping.platformId, mapping.promptPosition, runNumber);
	const mentionedBrands = [
		...(run.brandMentioned ? [config.brand.name] : []),
		...run.competitorsMentioned.filter((name) => name.length > 0),
	];
	const model =
		run.model || config.platforms.find((platform) => platform.id === mapping.platformId)?.model || "default";
	const errorCode = run.status === "failed" ? "external_audit_run_failed" : null;

	return {
		auditId: config.auditId,
		configId: config.configId,
		jobId,
		platformId: mapping.platformId,
		promptPosition: mapping.promptPosition,
		promptText: promptText(config, mapping.promptPosition, run.prompt),
		runNumber,
		logicalOperationKey: `external:${key}`,
		executionSource: `product-a:${run.provider || "unknown"}`,
		model,
		engine: run.provider || null,
		responseTextRaw: run.textContent || null,
		citationUrls: run.citations.map((citation) => citation.url).filter(Boolean),
		mentionedBrands: [...new Set(mentionedBrands)],
		providerMetadataJson: {
			provider: run.provider,
			brandMentioned: run.brandMentioned,
			competitorsMentioned: run.competitorsMentioned,
			version: run.version,
			webSearchEnabled: run.webSearchEnabled,
			webQueries: run.webQueries,
			citationTitles: run.citations.map((citation) => citation.title).filter(Boolean),
			citationPositions: run.citations.flatMap((citation) =>
				typeof citation.citationIndex === "number" ? [{ url: citation.url, position: citation.citationIndex }] : [],
			),
			brandSentiment: run.brandSentiment ?? null,
			competitorSentiments: run.competitorSentiments ?? {},
			rawOutput: run.rawOutput,
		},
		status: run.status,
		retryCount: 0,
		vendorRequestId: null,
		targetCountryCode: result.targetCountry || null,
		errorCode,
		startedAt: completedAt,
		completedAt,
	};
}

function buildFailedRunRow(
	config: FrozenExecutionConfig,
	result: ProductAExternalAuditResult,
	failedRun: ProductAExternalAuditFailedRun,
	promptPositions: PromptPositions,
	configuredPlatforms: Set<string>,
	fallbackRunNumber: number,
	jobId: string,
	completedAt: Date,
): ProviderResultInsert | null {
	const promptPosition = promptPositions.get(promptKey(failedRun.prompt));
	if (!promptPosition || !configuredPlatforms.has(failedRun.platformId)) return null;
	const runNumber = fallbackRunNumber;
	const key = operationKey(failedRun.platformId, promptPosition, runNumber);
	return {
		auditId: config.auditId,
		configId: config.configId,
		jobId,
		platformId: failedRun.platformId,
		promptPosition,
		promptText: promptText(config, promptPosition, failedRun.prompt),
		runNumber,
		logicalOperationKey: `external:${key}`,
		executionSource: "product-a:failed",
		model:
			failedRun.model || config.platforms.find((platform) => platform.id === failedRun.platformId)?.model || "default",
		engine: failedRun.provider || null,
		responseTextRaw: null,
		citationUrls: [],
		mentionedBrands: [],
		providerMetadataJson: { error: failedRun.error ?? null },
		status: "failed",
		retryCount: 0,
		vendorRequestId: null,
		targetCountryCode: result.targetCountry || null,
		errorCode: "external_audit_run_failed",
		startedAt: completedAt,
		completedAt,
	};
}

function buildFailedPromptRows(
	config: FrozenExecutionConfig,
	result: ProductAExternalAuditResult,
	failedPrompt: string,
	promptPositions: PromptPositions,
	runNumbers: Map<string, number>,
	jobId: string,
	completedAt: Date,
): ProviderResultInsert[] {
	const promptPosition = promptPositions.get(promptKey(failedPrompt));
	if (!promptPosition) return [];

	const rows: ProviderResultInsert[] = [];
	for (const platform of config.platforms) {
		const keyBase = operationKey(platform.id, promptPosition, 0);
		for (;;) {
			const runNumber = nextRunNumber(runNumbers, keyBase, config.limits.runsPerPrompt);
			if (!runNumber) break;
			rows.push({
				auditId: config.auditId,
				configId: config.configId,
				jobId,
				platformId: platform.id,
				promptPosition,
				promptText: promptText(config, promptPosition, failedPrompt),
				runNumber,
				logicalOperationKey: `external:${operationKey(platform.id, promptPosition, runNumber)}`,
				executionSource: "product-a:failed",
				model: platform.model,
				engine: null,
				responseTextRaw: null,
				citationUrls: [],
				mentionedBrands: [],
				providerMetadataJson: {},
				status: "failed",
				retryCount: 0,
				vendorRequestId: null,
				targetCountryCode: result.targetCountry || null,
				errorCode: "external_audit_prompt_failed",
				startedAt: completedAt,
				completedAt,
			});
		}
	}
	return rows;
}

type MappingContext = {
	config: FrozenExecutionConfig;
	result: ProductAExternalAuditResult;
	jobId: string;
	completedAt: Date;
	promptPositions: PromptPositions;
	configuredPlatforms: Set<string>;
	runNumbers: Map<string, number>;
};

function mapSuccessfulRuns(context: MappingContext): ProviderResultInsert[] {
	const { config, result, jobId, completedAt, promptPositions, configuredPlatforms, runNumbers } = context;
	const rows: ProviderResultInsert[] = [];
	for (const run of result.runs) {
		const mapping = mapRun(run, promptPositions, configuredPlatforms);
		if (!mapping) continue;
		const runNumber = nextRunNumber(runNumbers, mapping.keyBase, config.limits.runsPerPrompt);
		if (!runNumber) continue;
		rows.push(buildRunRow(config, result, run, mapping, runNumber, jobId, completedAt));
	}
	return rows;
}

function mapFailedRuns(context: MappingContext): ProviderResultInsert[] {
	const { config, result, jobId, completedAt, promptPositions, configuredPlatforms, runNumbers } = context;
	const rows: ProviderResultInsert[] = [];
	for (const failedRun of result.failedRunDetails ?? []) {
		const promptPosition = promptPositions.get(promptKey(failedRun.prompt));
		if (!promptPosition || !configuredPlatforms.has(failedRun.platformId)) continue;
		const keyBase = operationKey(failedRun.platformId, promptPosition, 0);
		const runNumber = reserveRunNumber(runNumbers, keyBase, failedRun.runNumber, config.limits.runsPerPrompt);
		if (!runNumber) continue;
		const row = buildFailedRunRow(
			config,
			result,
			failedRun,
			promptPositions,
			configuredPlatforms,
			runNumber,
			jobId,
			completedAt,
		);
		if (row) rows.push(row);
	}
	return rows;
}

function mapFailedPrompts(context: MappingContext): ProviderResultInsert[] {
	const { config, result, jobId, completedAt, promptPositions, runNumbers } = context;
	return (result.failedPromptTexts ?? []).flatMap((failedPrompt) =>
		buildFailedPromptRows(config, result, failedPrompt, promptPositions, runNumbers, jobId, completedAt),
	);
}

export function mapProductAResultToProviderResults(
	config: FrozenExecutionConfig,
	result: ProductAExternalAuditResult,
	jobId: string,
	now = new Date(),
): ProviderResultInsert[] {
	const context: MappingContext = {
		config,
		result,
		jobId,
		completedAt: timestamp(result.generatedAt, now),
		promptPositions: new Map(config.prompts.map((prompt) => [promptKey(prompt.text), prompt.position] as const)),
		configuredPlatforms: new Set(config.platforms.map((platform) => platform.id)),
		runNumbers: new Map<string, number>(),
	};
	return [...mapSuccessfulRuns(context), ...mapFailedRuns(context), ...mapFailedPrompts(context)];
}

export function assertMappedProductAResultsCoverContract(
	rows: ProviderResultInsert[],
	config: FrozenExecutionConfig,
): void {
	const expected = new Set<string>();
	for (const prompt of config.prompts) {
		for (const platform of config.platforms) {
			for (let runNumber = 1; runNumber <= config.limits.runsPerPrompt; runNumber += 1) {
				expected.add(operationKey(platform.id, prompt.position, runNumber));
			}
		}
	}
	if (rows.length !== expected.size) {
		throw new ProductAClientError("Product A did not provide every configured run.", "result_contract_mismatch");
	}

	const seen = new Set<string>();
	for (const row of rows) {
		const key = row.logicalOperationKey?.replace(/^external:/u, "") ?? "";
		if (!expected.has(key) || seen.has(key)) {
			throw new ProductAClientError("Product A returned an unexpected run slot.", "result_contract_mismatch");
		}
		seen.add(key);
	}
}
