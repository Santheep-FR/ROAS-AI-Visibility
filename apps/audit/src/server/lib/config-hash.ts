import type { AuditLimits } from "../config/limits";
import { sha256Hex } from "./crypto";

export type FrozenConfigInput = {
	brandName: string;
	websiteUrlNormalized: string;
	websiteHost: string;
	countryCode: string | null;
	category: string;
	description: string;
	competitors: { name: string; websiteUrlNormalized: string; websiteHost: string }[];
	prompts: string[];
	platforms: { id: string; model: string }[];
	limits: AuditLimits;
};

export function buildConfigHash(input: FrozenConfigInput): string {
	const canonical = {
		version: 1,
		brandName: input.brandName,
		websiteUrlNormalized: input.websiteUrlNormalized,
		websiteHost: input.websiteHost,
		countryCode: input.countryCode,
		category: input.category,
		description: input.description,
		competitors: input.competitors.map((competitor, index) => ({
			position: index + 1,
			name: competitor.name,
			websiteUrlNormalized: competitor.websiteUrlNormalized,
			websiteHost: competitor.websiteHost,
		})),
		prompts: input.prompts.map((prompt, index) => ({ position: index + 1, prompt })),
		platforms: input.platforms.map((platform, index) => ({ position: index + 1, ...platform })),
		execution: {
			runsPerPrompt: input.limits.runsPerPrompt,
			maxConcurrency: input.limits.maxConcurrency,
			maxExecutionAttempts: input.limits.maxExecutionAttempts,
			maxEstimatedCostCents: input.limits.maxEstimatedCostCents,
			maxVendorRequests: input.limits.maxVendorRequests,
			maxResearchRequests: input.limits.maxResearchRequests,
			maxJudgeRequests: input.limits.maxJudgeRequests,
			maxCrawlRequests: input.limits.maxCrawlRequests,
			executionTimeoutMs: input.limits.executionTimeoutMs,
			costTableVersion: input.limits.costTableVersion,
			maxCompetitors: input.limits.maxCompetitors,
			maxPrompts: input.limits.maxPrompts,
		},
	};

	return sha256Hex(JSON.stringify(canonical));
}
