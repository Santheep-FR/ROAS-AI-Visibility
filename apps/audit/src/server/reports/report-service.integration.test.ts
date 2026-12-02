import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { auditCostRecords, auditProviderUsage } from "../db/schema";
import type { ProviderAdapter, ProviderOutcome } from "../providers/types";
import { createAccessToken } from "../services/access";
import { authorizeDevelopmentExecution } from "../services/authorization";
import type { FetchPage } from "../services/crawler";
import { AccessDeniedError, ReportNotReadyError } from "../services/errors";
import { executeAuditJob } from "../services/execution";
import { assertBudgetCanCover, estimateExecution, loadExecutionConfig } from "../services/execution-config";
import { claimNextJob, createExecutionJob } from "../services/execution-jobs";
import { submitAudit } from "../services/submission";
import { createSubmissionInput, deleteAudit, findAuditIdByReference, getIntegrationDb } from "../testing/database";
import { generateAuthorizedReport } from "./report-service";

const db = getIntegrationDb();
const DEV_TOKEN = "report-integration-authorization-token-1234567890";
const BRAND_NAME = "Report Brand";
const BRAND_HOST = "report-brand.example.com";
const RIVAL_NAME = "Report Rival";
const RIVAL_HOST = "report-rival.example.com";
let activeAuditId: string | null = null;

beforeAll(() => {
	process.env.AUDIT_ENV = "development";
	process.env.AUDIT_DEV_EXECUTION = "1";
	process.env.AUDIT_DEV_AUTHORIZATION_TOKEN = DEV_TOKEN;
	process.env.AUDIT_BRIGHTDATA_ENABLED = "1";
});

afterEach(async () => {
	if (activeAuditId) await deleteAudit(db, activeAuditId);
	activeAuditId = null;
});

function submissionInput() {
	const base = createSubmissionInput();
	return createSubmissionInput({
		idempotencyKey: base.idempotencyKey,
		brandDetails: {
			...base.brandDetails,
			websiteUrl: `https://${BRAND_HOST}`,
		},
		brandProfile: {
			...base.brandProfile,
			name: BRAND_NAME,
		},
		competitors: [{ name: RIVAL_NAME, websiteUrl: `https://${RIVAL_HOST}` }],
		prompts: base.prompts,
	});
}

function outcome(): ProviderOutcome {
	const now = new Date();
	return {
		status: "succeeded",
		executionSource: "test:report",
		responseText: `${BRAND_NAME} and ${RIVAL_NAME} are both mentioned in this answer.`,
		citationUrls: [
			`https://${BRAND_HOST}/product`,
			`https://${RIVAL_HOST}/product`,
			"https://third.example.com/article",
		],
		usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
		model: "test-model",
		retryable: false,
		providerMetadata: {},
		startedAt: now,
		finishedAt: now,
	};
}

function adapters(): (platformId: string) => ProviderAdapter | null {
	const map = new Map<string, ProviderAdapter>();
	for (const platformId of ["chatgpt", "google-ai-mode", "gemini"]) {
		map.set(platformId, {
			platformId,
			label: platformId,
			capabilities: { citations: true, usage: true, cancellation: true, externalHttp: true },
			isOperational: () => true,
			execute: async () => outcome(),
		});
	}
	return (platformId) => map.get(platformId) ?? null;
}

const fetchPage: FetchPage = async (url) => ({
	ok: true,
	url,
	finalUrl: url,
	status: 200,
	contentType: "text/html",
	body: "<html><head><title>Integration fixture</title></head><body>Trusted source content.</body></html>",
	redirects: 0,
});

async function createCompletedAudit(): Promise<{ auditId: string; accessToken: string }> {
	const submitted = await submitAudit(db, submissionInput());
	const auditId = await findAuditIdByReference(db, submitted.reference);
	activeAuditId = auditId;
	await authorizeDevelopmentExecution(db, submitted.reference);

	const config = await loadExecutionConfig(db, auditId);
	const estimate = estimateExecution(config);
	await assertBudgetCanCover(db, config, estimate);
	const job = await createExecutionJob(db, {
		auditId,
		configId: config.configId,
		developmentAuthorized: true,
		estimate,
	});
	const claim = await claimNextJob(db, "report-integration-worker");
	if (!claim) throw new Error("Expected the integration job to be claimed.");
	await executeAuditJob(db, claim, { getAdapter: adapters(), fetchPage, sleep: async () => {} });

	const token = await createAccessToken(db, auditId);
	return { auditId, accessToken: token.accessToken };
}

describe("generateAuthorizedReport integration", () => {
	it("generates persisted report data without consuming provider or budget records", async () => {
		const { auditId, accessToken } = await createCompletedAudit();
		const usageBefore = await db.select().from(auditProviderUsage).where(eq(auditProviderUsage.auditId, auditId));
		const costBefore = await db.select().from(auditCostRecords).where(eq(auditCostRecords.auditId, auditId));

		const report = await generateAuthorizedReport(db, accessToken);

		expect(report.bytes.subarray(0, 5).toString()).toBe("%PDF-");
		expect(report.filename).toMatch(/^ai-visibility-analysis-report-brand-\d{4}-\d{2}-\d{2}\.pdf$/);
		expect(report.data.meta.brandName).toBe(BRAND_NAME);
		expect(report.data.meta.competitors).toContain(RIVAL_NAME);
		expect(report.data.platforms).toHaveLength(3);
		expect(report.data.prompts).toHaveLength(3);
		expect(report.data.citations.total).toBeGreaterThan(0);
		expect(report.data.citations.brandShare).toBeGreaterThan(0);
		expect(report.data.gaps.length + report.data.recommendations.length).toBeGreaterThan(0);

		const usageAfter = await db.select().from(auditProviderUsage).where(eq(auditProviderUsage.auditId, auditId));
		const costAfter = await db.select().from(auditCostRecords).where(eq(auditCostRecords.auditId, auditId));
		expect(usageAfter).toHaveLength(usageBefore.length);
		expect(costAfter).toHaveLength(costBefore.length);
	});

	it("rejects an invalid access token", async () => {
		await expect(generateAuthorizedReport(db, "invalid-access-token-1234567890")).rejects.toBeInstanceOf(
			AccessDeniedError,
		);
	});

	it("rejects an audit that has not completed", async () => {
		const submitted = await submitAudit(db, submissionInput());
		const auditId = await findAuditIdByReference(db, submitted.reference);
		activeAuditId = auditId;
		const { accessToken } = await createAccessToken(db, auditId);

		await expect(generateAuthorizedReport(db, accessToken)).rejects.toBeInstanceOf(ReportNotReadyError);
	});
});
