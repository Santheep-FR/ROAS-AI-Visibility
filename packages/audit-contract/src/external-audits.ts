import { z } from "zod";

export const EXTERNAL_AUDIT_QUEUE = "external-audit";

export interface ExternalAuditCompetitor {
	name: string;
	websiteUrl: string;
}

export type ExternalAuditSentiment = "positive" | "negative" | "unknown";

export interface ExternalAuditCitation {
	url: string;
	title?: string;
	domain: string;
	citationIndex: number | null;
}

export interface ExternalAuditRun {
	prompt: string;
	platformId: string;
	provider: string;
	model: string;
	version: string | null;
	webSearchEnabled: boolean;
	status: "succeeded" | "failed";
	textContent: string;
	rawOutput: unknown;
	webQueries: string[];
	brandMentioned: boolean;
	competitorsMentioned: string[];
	brandSentiment?: ExternalAuditSentiment | null;
	competitorSentiments?: Record<string, ExternalAuditSentiment>;
	citations: ExternalAuditCitation[];
}

export interface ExternalAuditFailedRun {
	prompt: string;
	platformId: string;
	provider?: string;
	model?: string;
	runNumber?: number;
	error?: string;
}

export interface ExternalAuditJobData {
	reference: string;
	idempotencyKey: string;
	configHash: string;
	paymentEventRef: string;
	customerEmail: string;
	brandName: string;
	brandWebsite: string;
	targetCountry: string;
	competitors: ExternalAuditCompetitor[];
	prompts: string[];
	platforms: string[];
	runsPerPrompt: number;
}

export type ExternalAuditUsageEventType = "external_audit_run" | "external_audit_run_failed";

export interface ExternalAuditUsageEvent {
	id: string;
	eventType: ExternalAuditUsageEventType;
	provider: string | null;
	model: string | null;
	webSearchEnabled: boolean;
	units: number;
	estimatedCostUsd: string | null;
	actualCostUsd: null;
	costBasis: "estimated";
	createdAt: string;
}

export interface ExternalAuditUsageSummary {
	schemaVersion: 1;
	reference: string;
	costBasis: "estimated";
	events: ExternalAuditUsageEvent[];
	estimatedCostUsd: string;
	actualCostUsd: null;
}

export interface ExternalAuditResult {
	schemaVersion: 1;
	reference: string;
	brandName: string;
	brandWebsite: string;
	targetCountry: string;
	competitors: ExternalAuditCompetitor[];
	prompts: string[];
	platforms: string[];
	runsPerPrompt: number;
	expectedRuns: number;
	successfulRuns: number;
	failedRuns: number;
	failedPrompts: number;
	failedPromptTexts: string[];
	failedRunDetails?: ExternalAuditFailedRun[];
	coverage: "complete" | "partial" | "incomplete";
	runs: ExternalAuditRun[];
	usage?: ExternalAuditUsageSummary;
	generatedAt: string;
}

export type ExternalAuditStatus = "pending" | "processing" | "completed" | "failed";

const costString = z.string().regex(/^\d+(\.\d{1,6})?$/);
const sentiment = z.enum(["positive", "negative", "unknown"]);

export const externalAuditCompetitorSchema = z.object({ name: z.string().min(1), websiteUrl: z.string() }).strict();

export const externalAuditCitationSchema = z
	.object({
		url: z.string(),
		title: z.string().optional(),
		domain: z.string(),
		citationIndex: z.number().int().nullable(),
	})
	.strict();

export const externalAuditFailedRunSchema = z
	.object({
		prompt: z.string(),
		platformId: z.string(),
		provider: z.string().optional(),
		model: z.string().optional(),
		runNumber: z.number().int().positive().optional(),
		error: z.string().optional(),
	})
	.strict();

export const externalAuditRunSchema = z
	.object({
		prompt: z.string(),
		platformId: z.string(),
		provider: z.string(),
		model: z.string(),
		version: z.string().nullable(),
		webSearchEnabled: z.boolean(),
		status: z.enum(["succeeded", "failed"]),
		textContent: z.string(),
		rawOutput: z.unknown(),
		webQueries: z.array(z.string()),
		brandMentioned: z.boolean(),
		competitorsMentioned: z.array(z.string()),
		brandSentiment: sentiment.nullable().optional(),
		competitorSentiments: z.record(z.string(), sentiment).optional(),
		citations: z.array(externalAuditCitationSchema),
	})
	.strict();

export const externalAuditUsageEventSchema = z
	.object({
		id: z.string().min(1),
		eventType: z.enum(["external_audit_run", "external_audit_run_failed"]),
		provider: z.string().nullable(),
		model: z.string().nullable(),
		webSearchEnabled: z.boolean(),
		units: z.number().int().positive(),
		estimatedCostUsd: costString.nullable(),
		actualCostUsd: z.literal(null),
		costBasis: z.literal("estimated"),
		createdAt: z.string().min(1),
	})
	.strict();

export const externalAuditUsageSchema = z
	.object({
		schemaVersion: z.literal(1),
		reference: z.string().min(1),
		costBasis: z.literal("estimated"),
		events: z.array(externalAuditUsageEventSchema).max(500),
		estimatedCostUsd: costString,
		actualCostUsd: z.literal(null),
	})
	.strict();

export const externalAuditResultSchema = z
	.object({
		schemaVersion: z.literal(1),
		reference: z.string().min(1),
		brandName: z.string(),
		brandWebsite: z.string(),
		targetCountry: z.string(),
		competitors: z.array(externalAuditCompetitorSchema),
		prompts: z.array(z.string()),
		platforms: z.array(z.string()),
		runsPerPrompt: z.number().int().positive(),
		expectedRuns: z.number().int().nonnegative(),
		successfulRuns: z.number().int().nonnegative(),
		failedRuns: z.number().int().nonnegative(),
		failedPrompts: z.number().int().nonnegative(),
		failedPromptTexts: z.array(z.string()),
		failedRunDetails: z.array(externalAuditFailedRunSchema).optional(),
		coverage: z.enum(["complete", "partial", "incomplete"]),
		runs: z.array(externalAuditRunSchema),
		usage: externalAuditUsageSchema.optional(),
		generatedAt: z.string().min(1),
	})
	.strict()
	.superRefine((value, context) => {
		if (value.successfulRuns + value.failedRuns !== value.expectedRuns) {
			context.addIssue({ code: z.ZodIssueCode.custom, message: "Run counts do not match expectedRuns" });
		}
		if (value.failedPrompts !== value.failedPromptTexts.length) {
			context.addIssue({ code: z.ZodIssueCode.custom, message: "failedPrompts does not match failedPromptTexts" });
		}
		if (value.failedRuns > 0 && value.failedRunDetails?.length !== value.failedRuns) {
			context.addIssue({ code: z.ZodIssueCode.custom, message: "failedRunDetails does not match failedRuns" });
		}
		const expectedCoverage =
			value.failedRuns === 0 ? "complete" : value.successfulRuns === 0 ? "incomplete" : "partial";
		if (value.coverage !== expectedCoverage) {
			context.addIssue({ code: z.ZodIssueCode.custom, message: "coverage does not match run outcomes" });
		}
	});

export const externalAuditStatusSchema = z
	.object({
		reference: z.string().min(1),
		status: z.enum(["pending", "processing", "completed", "failed"]),
		progress: z.number().min(0).max(100),
		configHash: z.string().min(1),
		platforms: z.array(z.string()),
		runsPerPrompt: z.number().int().positive(),
		createdAt: z.string().min(1),
		completedAt: z.string().nullable(),
		error: z.string().nullable(),
		result: externalAuditResultSchema.nullable(),
	})
	.strict();

export const externalAuditStartResponseSchema = externalAuditStatusSchema.extend({ created: z.boolean() }).strict();

export const externalAuditResponseSchema = externalAuditStatusSchema
	.extend({ created: z.boolean().optional() })
	.strict();

export const externalAuditErrorSchema = z
	.object({
		error: z.string(),
		message: z.string().optional(),
		code: z.string(),
		details: z.unknown().optional(),
	})
	.strict();
