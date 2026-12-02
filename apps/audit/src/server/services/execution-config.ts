import { and, eq, inArray } from "drizzle-orm";
import type { BrandProfile } from "../../lib/audit-types";
import {
	expectedFreeAuditAnswers,
	FREE_AUDIT_EXPECTED_ANSWERS,
	FREE_AUDIT_PLATFORM_IDS,
	FREE_AUDIT_PROMPT_COUNT,
	FREE_AUDIT_RUNS_PER_PROMPT,
} from "../../lib/free-audit";
import type { AuditLimits } from "../config/limits";
import { AUDIT_LIMITS } from "../config/limits";
import { getEnabledPlatforms, isEnabledPlatform } from "../config/platforms";
import type { AuditDb } from "../db/client";
import {
	auditBrandDetails,
	auditCompetitors,
	auditExecutionBudgets,
	auditExecutionConfigCompetitors,
	auditExecutionConfigPlatforms,
	auditExecutionConfigPrompts,
	auditExecutionConfigs,
	audits,
} from "../db/schema";
import { buildConfigHash } from "../lib/config-hash";
import { AuditNotFoundError, ValidationFailedError } from "./errors";

export type FrozenPlatform = { id: string; model: string; position: number };

export type FrozenExecutionConfig = {
	auditId: string;
	configId: string;
	configHash: string;
	brand: {
		name: string;
		websiteUrl: string;
		websiteHost: string;
		category: string;
		description: string;
		profile: BrandProfile;
		countryCode: string | null;
	};
	competitors: {
		name: string;
		websiteUrl: string;
		websiteUrlNormalized: string;
		websiteHost: string;
		position: number;
	}[];
	prompts: { text: string; position: number }[];
	platforms: FrozenPlatform[];
	limits: AuditLimits;
};

export type ExecutionEstimate = {
	answerOperations: number;
	researchOperations: number;
	judgeOperations: number;
	crawlOperations: number;
	totalRequests: number;
	estimatedCostCents: number;
	breakdownJson: Record<string, number>;
};

function readBrandProfile(researchSettings: unknown, brand: typeof auditBrandDetails.$inferSelect): BrandProfile {
	const settings =
		typeof researchSettings === "object" && researchSettings !== null && !Array.isArray(researchSettings)
			? (researchSettings as Record<string, unknown>)
			: {};
	const stored =
		typeof settings["brandProfile"] === "object" &&
		settings["brandProfile"] !== null &&
		!Array.isArray(settings["brandProfile"])
			? (settings["brandProfile"] as Record<string, unknown>)
			: {};
	const strings = (key: string, fallback: string, maxLength: number) =>
		typeof stored[key] === "string" ? (stored[key] as string).slice(0, maxLength) : fallback;
	const list = (key: string) =>
		Array.isArray(stored[key])
			? stored[key]
					.filter((entry): entry is string => typeof entry === "string")
					.slice(0, 20)
					.map((entry) => entry.slice(0, 200))
			: [];

	return {
		name: strings("name", brand.brandName, 200) || brand.brandName,
		category: strings("category", brand.category, 200) || brand.category,
		description: strings("description", brand.description, 2000),
		products: list("products"),
		services: list("services"),
	};
}

function snapshotLimits(config: typeof auditExecutionConfigs.$inferSelect): AuditLimits {
	return {
		...AUDIT_LIMITS,
		runsPerPrompt: config.runsPerPrompt,
		maxCompetitors: config.maxCompetitors,
		maxPrompts: config.maxPrompts,
		maxConcurrency: config.maxConcurrency,
		maxExecutionAttempts: config.maxExecutionAttempts,
		maxEstimatedCostCents: config.maxEstimatedCostCents,
		maxVendorRequests: config.maxVendorRequests,
		maxResearchRequests: config.maxResearchRequests,
		maxJudgeRequests: config.maxJudgeRequests,
		maxCrawlRequests: config.maxCrawlRequests,
		executionTimeoutMs: config.executionTimeoutMs,
		costTableVersion: config.costTableVersion,
	};
}

export async function loadExecutionConfig(
	db: Pick<AuditDb, "select">,
	auditId: string,
): Promise<FrozenExecutionConfig> {
	const [audit] = await db.select().from(audits).where(eq(audits.id, auditId)).limit(1);
	if (!audit) throw new AuditNotFoundError();

	const [config] = await db
		.select()
		.from(auditExecutionConfigs)
		.where(and(eq(auditExecutionConfigs.auditId, auditId), eq(auditExecutionConfigs.status, "frozen")))
		.limit(1);
	if (!config) throw new ValidationFailedError("The frozen execution configuration was not found.");

	const [brand] = await db.select().from(auditBrandDetails).where(eq(auditBrandDetails.auditId, auditId)).limit(1);
	if (!brand) throw new ValidationFailedError("The frozen brand details were not found.");

	const [configCompetitors, configPrompts, configPlatforms] = await Promise.all([
		db
			.select()
			.from(auditExecutionConfigCompetitors)
			.where(eq(auditExecutionConfigCompetitors.configId, config.id))
			.orderBy(auditExecutionConfigCompetitors.position),
		db
			.select()
			.from(auditExecutionConfigPrompts)
			.where(eq(auditExecutionConfigPrompts.configId, config.id))
			.orderBy(auditExecutionConfigPrompts.position),
		db
			.select()
			.from(auditExecutionConfigPlatforms)
			.where(eq(auditExecutionConfigPlatforms.configId, config.id))
			.orderBy(auditExecutionConfigPlatforms.position),
	]);

	const competitorNames = configCompetitors.map((competitor) => competitor.name);
	const storedCompetitors = competitorNames.length
		? await db
				.select()
				.from(auditCompetitors)
				.where(and(eq(auditCompetitors.auditId, auditId), inArray(auditCompetitors.name, competitorNames)))
		: [];

	const competitors = configCompetitors.map((competitor) => {
		const stored = storedCompetitors.find((row) => row.name === competitor.name);
		return {
			name: competitor.name,
			websiteUrl: competitor.websiteUrl,
			websiteUrlNormalized: stored?.websiteUrlNormalized ?? competitor.websiteUrl,
			websiteHost: competitor.websiteHost,
			position: competitor.position,
		};
	});

	const prompts = configPrompts.map((prompt) => ({ text: prompt.promptText, position: prompt.position }));
	const platforms = configPlatforms.map((platform) => ({
		id: platform.platformId,
		model: platform.model,
		position: platform.position,
	}));
	const limits = snapshotLimits(config);

	const recomputed = buildConfigHash({
		brandName: config.targetBrandName,
		websiteUrlNormalized: config.targetWebsiteUrl,
		websiteHost: brand.websiteHost,
		countryCode: config.targetCountryCode,
		category: brand.category,
		description: brand.description,
		competitors,
		prompts: prompts.map((prompt) => prompt.text),
		platforms,
		limits,
	});

	if (recomputed !== config.configHash || config.configHash !== audit.configHash) {
		throw new ValidationFailedError("The frozen execution configuration failed its integrity check.");
	}

	return {
		auditId,
		configId: config.id,
		configHash: config.configHash,
		brand: {
			name: config.targetBrandName,
			websiteUrl: brand.websiteUrl,
			websiteHost: brand.websiteHost,
			category: brand.category,
			description: brand.description,
			profile: readBrandProfile(config.researchSettingsJson, brand),
			countryCode: config.targetCountryCode,
		},
		competitors,
		prompts,
		platforms,
		limits,
	};
}

export function assertFreeAuditExecutionConfig(config: FrozenExecutionConfig): void {
	const freePlatformIds: readonly string[] = FREE_AUDIT_PLATFORM_IDS;
	const platformIds = config.platforms.map((platform) => platform.id);
	const exactPlatforms =
		platformIds.length === freePlatformIds.length && platformIds.every((id, index) => id === freePlatformIds[index]);

	if (
		config.prompts.length !== FREE_AUDIT_PROMPT_COUNT ||
		config.limits.runsPerPrompt !== FREE_AUDIT_RUNS_PER_PROMPT ||
		!exactPlatforms
	) {
		throw new ValidationFailedError("The frozen free audit configuration does not match the fixed free audit.");
	}

	const expectedAnswers = expectedFreeAuditAnswers(
		config.prompts.length,
		config.platforms.length,
		config.limits.runsPerPrompt,
	);
	if (expectedAnswers !== FREE_AUDIT_EXPECTED_ANSWERS) {
		throw new ValidationFailedError("The free audit must produce exactly 15 answers.");
	}
}

export function validateExecutionConfig(config: FrozenExecutionConfig): void {
	const enabled = getEnabledPlatforms();
	const enabledIds = new Set(enabled.map((platform) => platform.id));

	if (config.prompts.length === 0 || config.prompts.length > config.limits.maxPrompts) {
		throw new ValidationFailedError("The frozen prompt count is outside the configured limit.");
	}
	if (config.competitors.length > config.limits.maxCompetitors) {
		throw new ValidationFailedError("The frozen competitor count is outside the configured limit.");
	}
	if (config.platforms.length === 0 || config.platforms.length > config.limits.maxPlatforms) {
		throw new ValidationFailedError("The frozen platform count is outside the configured limit.");
	}

	const seen = new Set<string>();
	for (const platform of config.platforms) {
		if (!isEnabledPlatform(platform.id) || !enabledIds.has(platform.id)) {
			throw new ValidationFailedError(`Platform ${platform.id} is disabled for Product B.`);
		}
		if (seen.has(platform.id)) throw new ValidationFailedError("A platform is configured more than once.");
		seen.add(platform.id);
	}

	if (config.limits.maxConcurrency > AUDIT_LIMITS.maxConcurrency) {
		throw new ValidationFailedError("The frozen concurrency exceeds the worker limit.");
	}
	if (config.limits.maxExecutionAttempts > AUDIT_LIMITS.maxExecutionAttempts) {
		throw new ValidationFailedError("The frozen retry limit exceeds the worker limit.");
	}
	if (config.limits.executionTimeoutMs > AUDIT_LIMITS.executionTimeoutMs) {
		throw new ValidationFailedError("The frozen execution timeout exceeds the worker limit.");
	}
}

export function estimateExecution(config: FrozenExecutionConfig): ExecutionEstimate {
	validateExecutionConfig(config);

	const answerOperations = config.prompts.length * config.platforms.length * config.limits.runsPerPrompt;
	const researchOperations = 1 + config.competitors.length;
	const crawlOperations = 1 + config.competitors.length;
	const judgeOperations = 1;

	const breakdownJson = {
		answerOperations,
		researchOperations,
		crawlOperations,
		judgeOperations,
	};
	const totalRequests = answerOperations + researchOperations + crawlOperations + judgeOperations;

	if (
		answerOperations > config.limits.maxVendorRequests ||
		researchOperations > config.limits.maxResearchRequests ||
		crawlOperations > config.limits.maxCrawlRequests ||
		judgeOperations > config.limits.maxJudgeRequests ||
		totalRequests > config.limits.maxVendorRequests
	) {
		throw new ValidationFailedError("The frozen configuration exceeds its request limits.");
	}

	return {
		answerOperations,
		researchOperations,
		judgeOperations,
		crawlOperations,
		totalRequests,
		estimatedCostCents: 0,
		breakdownJson,
	};
}

export async function assertBudgetCanCover(db: AuditDb, config: FrozenExecutionConfig, estimate: ExecutionEstimate) {
	const [budget] = await db
		.select()
		.from(auditExecutionBudgets)
		.where(eq(auditExecutionBudgets.configId, config.configId))
		.limit(1);

	if (!budget) throw new ValidationFailedError("No execution budget is available for this audit.");

	if (
		budget.remainingVendorRequests < estimate.totalRequests ||
		budget.remainingResearchRequests < estimate.researchOperations ||
		budget.remainingCrawlRequests < estimate.crawlOperations ||
		budget.remainingJudgeRequests < estimate.judgeOperations ||
		budget.remainingEstimatedCostCents < estimate.estimatedCostCents
	) {
		throw new ValidationFailedError("The remaining execution budget cannot cover this audit.");
	}

	return budget;
}
