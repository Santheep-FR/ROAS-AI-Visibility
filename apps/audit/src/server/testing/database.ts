import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { DEFAULT_PROMPTS } from "../../lib/example-prompts";
import type { AuditDb } from "../db/client";
import { createAuditDb } from "../db/client";
import {
	auditAccessTokens,
	auditBrandAnalyses,
	auditBrandDetails,
	auditBudgetReservations,
	auditCompetitors,
	auditCostRecords,
	auditEvents,
	auditExecutionBudgets,
	auditExecutionCheckpoints,
	auditExecutionConfigCompetitors,
	auditExecutionConfigPlatforms,
	auditExecutionConfigPrompts,
	auditExecutionConfigs,
	auditExecutionJobs,
	auditExecutionPlanReservations,
	auditExecutionProgress,
	auditPrompts,
	auditProviderCitations,
	auditProviderResults,
	auditProviderUsage,
	auditRateLimits,
	auditResearchResults,
	auditReservationRecoveryEvents,
	auditScoringResults,
	auditSubmissionIdempotency,
	audits,
} from "../db/schema";
import { sha256Key } from "../lib/crypto";
import type { SubmissionInput } from "../validation/submission";

export function getIntegrationDb(): AuditDb {
	const url = process.env.AUDIT_TEST_DATABASE_URL?.trim();
	if (!url) throw new Error("AUDIT_TEST_DATABASE_URL is required for integration tests.");
	return createAuditDb(url);
}

export function createSubmissionInput(overrides: Partial<SubmissionInput> = {}): SubmissionInput {
	const suffix = randomUUID().slice(0, 8);

	return {
		idempotencyKey: randomUUID(),
		brandDetails: {
			websiteUrl: `https://brand-${suffix}.example.com`,
			country: "United States",
			contactEmail: `buyer-${suffix}@example.com`,
		},
		brandProfile: {
			name: `Brand ${suffix}`,
			category: "Software",
			description: "Integration test fixture.",
			products: [],
			services: [],
		},
		discoveryPage: null,
		competitors: [{ name: `Rival ${suffix}`, websiteUrl: `https://rival-${suffix}.example.com` }],
		prompts: DEFAULT_PROMPTS.map((prompt) => `${prompt} (${suffix})`),
		...overrides,
	};
}

export async function findAuditIdByReference(db: AuditDb, reference: string): Promise<string> {
	const [audit] = await db.select({ id: audits.id }).from(audits).where(eq(audits.publicId, reference)).limit(1);
	if (!audit) throw new Error(`Audit ${reference} was not found.`);
	return audit.id;
}

export async function deleteAudit(db: AuditDb, auditId: string): Promise<void> {
	const configIds = db
		.select({ id: auditExecutionConfigs.id })
		.from(auditExecutionConfigs)
		.where(eq(auditExecutionConfigs.auditId, auditId));

	await db.delete(auditProviderCitations).where(eq(auditProviderCitations.auditId, auditId));
	await db.delete(auditBrandAnalyses).where(eq(auditBrandAnalyses.auditId, auditId));
	await db.delete(auditScoringResults).where(eq(auditScoringResults.auditId, auditId));
	await db.delete(auditReservationRecoveryEvents).where(eq(auditReservationRecoveryEvents.auditId, auditId));
	await db.delete(auditResearchResults).where(eq(auditResearchResults.auditId, auditId));
	await db.delete(auditProviderResults).where(eq(auditProviderResults.auditId, auditId));
	await db.delete(auditExecutionProgress).where(eq(auditExecutionProgress.auditId, auditId));
	await db.delete(auditExecutionCheckpoints).where(eq(auditExecutionCheckpoints.auditId, auditId));
	await db.delete(auditCostRecords).where(eq(auditCostRecords.auditId, auditId));
	await db.delete(auditProviderUsage).where(eq(auditProviderUsage.auditId, auditId));
	await db.delete(auditBudgetReservations).where(eq(auditBudgetReservations.auditId, auditId));
	await db.delete(auditExecutionPlanReservations).where(eq(auditExecutionPlanReservations.auditId, auditId));
	await db.delete(auditExecutionJobs).where(eq(auditExecutionJobs.auditId, auditId));
	await db.delete(auditExecutionBudgets).where(inArray(auditExecutionBudgets.configId, configIds));
	await db.delete(auditExecutionConfigPlatforms).where(inArray(auditExecutionConfigPlatforms.configId, configIds));
	await db.delete(auditExecutionConfigCompetitors).where(inArray(auditExecutionConfigCompetitors.configId, configIds));
	await db.delete(auditExecutionConfigPrompts).where(inArray(auditExecutionConfigPrompts.configId, configIds));
	await db.delete(auditExecutionConfigs).where(eq(auditExecutionConfigs.auditId, auditId));
	await db.delete(auditEvents).where(eq(auditEvents.auditId, auditId));
	await db.delete(auditAccessTokens).where(eq(auditAccessTokens.auditId, auditId));
	await db.delete(auditSubmissionIdempotency).where(eq(auditSubmissionIdempotency.auditId, auditId));
	await db.delete(auditCompetitors).where(eq(auditCompetitors.auditId, auditId));
	await db.delete(auditPrompts).where(eq(auditPrompts.auditId, auditId));
	await db.delete(auditBrandDetails).where(eq(auditBrandDetails.auditId, auditId));
	await db.delete(audits).where(eq(audits.id, auditId));
}

export async function deleteRateLimitKey(db: AuditDb, scope: string, identifier: string): Promise<void> {
	await db.delete(auditRateLimits).where(eq(auditRateLimits.keyHash, sha256Key(`${scope}:${identifier}`)));
}
