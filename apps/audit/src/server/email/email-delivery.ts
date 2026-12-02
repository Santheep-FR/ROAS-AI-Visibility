import { and, eq } from "drizzle-orm";
import { AUDIT_LIMITS } from "../config/limits";
import type { AuditDb } from "../db/client";
import { hasPostgresErrorCode } from "../db/errors";
import { auditExecutionJobs, auditExecutionProgress, audits } from "../db/schema";
import { hashAccessToken, sha256Hex } from "../lib/crypto";
import { generateReportPdf, safeReportFilename } from "../reports/pdf-renderer";
import { buildReportData, getReportReadiness } from "../reports/report-data";
import type { ReportData, ReportReadiness } from "../reports/types";
import { createAccessToken, type IssuedAccessToken } from "../services/access";
import type { ClaimedJob } from "../services/execution-jobs";
import { finishJob, requeueJob } from "../services/execution-jobs";
import {
	type AuditEmailConfig,
	EmailDeliveryError,
	getAuditEmailConfig,
	type ReportEmailAttachment,
	sendReportEmail,
} from "./email-provider";
import {
	buildReportEmailContent,
	buildReportEmailLink,
	type RenderedReportEmail,
	type ReportEmailContent,
	renderReportEmail,
} from "./email-template";

export const AUDIT_EMAIL_JOB_TYPE = "audit.email";
export const AUDIT_EMAIL_JOB_STAGE = "report_ready";
export const AUDIT_EMAIL_TEMPLATE = "report_ready";

export type EmailDeliveryResult = {
	delivered: boolean;
	reason?: string;
	retryable?: boolean;
};

type EmailJobPayload = {
	template?: string;
	content?: ReportEmailContent;
	tokenHash?: string | null;
	tokenExpiresAt?: string | null;
	lastFailure?: string | null;
};

type DeliveryAudit = { status: string; contactEmail: string; completedAt: Date | null };

export type EmailDeliveryDependencies = {
	getConfig?: () => AuditEmailConfig | null;
	getDeliveryAudit?: (db: AuditDb, auditId: string) => Promise<DeliveryAudit | null>;
	getReadiness?: (db: AuditDb, auditId: string) => Promise<ReportReadiness>;
	buildReportData?: (db: AuditDb, auditId: string) => Promise<ReportData>;
	renderReportPdf?: (data: ReportData) => Promise<{ bytes: Buffer; filename: string }>;
	issueAccessToken?: (db: AuditDb, auditId: string) => Promise<IssuedAccessToken>;
	sendEmail?: typeof sendReportEmail;
	finishJob?: typeof finishJob;
	requeueJob?: typeof requeueJob;
	findEmailJob?: (db: AuditDb, auditId: string) => Promise<{ id: string } | null>;
	insertEmailJob?: (db: AuditDb, input: { auditId: string; configId: string }) => Promise<{ id: string } | null>;
	updateJobPayload?: (db: AuditDb, jobId: string, payload: EmailJobPayload) => Promise<void>;
	signal?: AbortSignal;
};

type ResolvedEmailDependencies = {
	getConfig: () => AuditEmailConfig | null;
	getDeliveryAudit: (db: AuditDb, auditId: string) => Promise<DeliveryAudit | null>;
	getReadiness: (db: AuditDb, auditId: string) => Promise<ReportReadiness>;
	buildReportData: (db: AuditDb, auditId: string) => Promise<ReportData>;
	renderReportPdf: (data: ReportData) => Promise<{ bytes: Buffer; filename: string }>;
	issueAccessToken: (db: AuditDb, auditId: string) => Promise<IssuedAccessToken>;
	sendEmail: typeof sendReportEmail;
	finishJob: typeof finishJob;
	requeueJob: typeof requeueJob;
	updateJobPayload: (db: AuditDb, jobId: string, payload: EmailJobPayload) => Promise<void>;
};

type PreparedEmail = {
	config: AuditEmailConfig;
	message: RenderedReportEmail;
	nextPayload: EmailJobPayload;
	to: string;
	pdf: { bytes: Buffer; filename: string } | null;
};

type Preparation = { ok: true; value: PreparedEmail } | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readPayload(value: unknown): EmailJobPayload {
	if (!isRecord(value)) return {};
	const payload: EmailJobPayload = {};
	if (value.template === AUDIT_EMAIL_TEMPLATE) payload.template = AUDIT_EMAIL_TEMPLATE;
	if (isRecord(value.content)) payload.content = value.content as unknown as ReportEmailContent;
	if (typeof value.tokenHash === "string" && value.tokenHash) payload.tokenHash = value.tokenHash;
	if (typeof value.tokenExpiresAt === "string" && value.tokenExpiresAt) {
		payload.tokenExpiresAt = value.tokenExpiresAt;
	}
	if (typeof value.lastFailure === "string" && value.lastFailure) payload.lastFailure = value.lastFailure;
	return payload;
}

function hasContent(value: unknown): value is ReportEmailContent {
	return (
		isRecord(value) &&
		typeof value.brandName === "string" &&
		typeof value.websiteUrl === "string" &&
		typeof value.targetCountry === "string" &&
		typeof value.completedDate === "string" &&
		Array.isArray(value.platforms) &&
		Array.isArray(value.summary)
	);
}

function resolveDependencies(dependencies: EmailDeliveryDependencies): ResolvedEmailDependencies {
	return {
		getConfig: dependencies.getConfig ?? getAuditEmailConfig,
		getDeliveryAudit: dependencies.getDeliveryAudit ?? getDeliveryAudit,
		getReadiness: dependencies.getReadiness ?? getReportReadiness,
		buildReportData: dependencies.buildReportData ?? buildReportData,
		renderReportPdf:
			dependencies.renderReportPdf ??
			(async (data) => ({ bytes: await generateReportPdf(data), filename: safeReportFilename(data) })),
		issueAccessToken: dependencies.issueAccessToken ?? createAccessToken,
		sendEmail: dependencies.sendEmail ?? sendReportEmail,
		finishJob: dependencies.finishJob ?? finishJob,
		requeueJob: dependencies.requeueJob ?? requeueJob,
		updateJobPayload: dependencies.updateJobPayload ?? updateJobPayload,
	};
}

async function updateJobPayload(db: AuditDb, jobId: string, payload: EmailJobPayload): Promise<void> {
	await db.update(auditExecutionJobs).set({ payloadJson: payload }).where(eq(auditExecutionJobs.id, jobId));
}

async function getDeliveryAudit(db: AuditDb, auditId: string): Promise<DeliveryAudit | null> {
	const [row] = await db
		.select({
			status: audits.status,
			contactEmail: audits.contactEmail,
			completedAt: auditExecutionProgress.finishedAt,
		})
		.from(audits)
		.leftJoin(auditExecutionProgress, eq(auditExecutionProgress.auditId, audits.id))
		.where(eq(audits.id, auditId))
		.limit(1);
	return row ?? null;
}

function emailJobWhere(auditId: string) {
	return and(
		eq(auditExecutionJobs.auditId, auditId),
		eq(auditExecutionJobs.jobType, AUDIT_EMAIL_JOB_TYPE),
		eq(auditExecutionJobs.stageKey, AUDIT_EMAIL_JOB_STAGE),
	);
}

async function findEmailJob(db: AuditDb, auditId: string): Promise<{ id: string } | null> {
	const [row] = await db
		.select({ id: auditExecutionJobs.id })
		.from(auditExecutionJobs)
		.where(emailJobWhere(auditId))
		.limit(1);
	return row ?? null;
}

async function insertEmailJob(
	db: AuditDb,
	input: { auditId: string; configId: string },
): Promise<{ id: string } | null> {
	try {
		const [row] = await db
			.insert(auditExecutionJobs)
			.values({
				auditId: input.auditId,
				configId: input.configId,
				jobType: AUDIT_EMAIL_JOB_TYPE,
				stageKey: AUDIT_EMAIL_JOB_STAGE,
				status: "queued",
				payloadJson: { template: AUDIT_EMAIL_TEMPLATE },
				maxAttempts: AUDIT_LIMITS.jobMaxAttempts,
			})
			.onConflictDoNothing()
			.returning({ id: auditExecutionJobs.id });
		return row ?? null;
	} catch (error) {
		if (!hasPostgresErrorCode(error, "23505")) throw error;
		return findEmailJob(db, input.auditId);
	}
}

export function classifyEmailFailure(error: unknown): { code: string; retryable: boolean } {
	if (error instanceof EmailDeliveryError && /^[a-z_]+$/.test(error.code)) {
		return { code: error.code, retryable: error.retryable };
	}
	if (error instanceof Error && /^[a-z_]+$/.test(error.message)) {
		return { code: error.message, retryable: false };
	}
	return { code: "email_unexpected_error", retryable: false };
}

export async function queueReportEmail(
	db: AuditDb,
	input: { auditId: string; configId: string },
	dependencies: Pick<EmailDeliveryDependencies, "getReadiness" | "findEmailJob" | "insertEmailJob"> = {},
): Promise<{ queued: boolean; existing: boolean }> {
	const readiness = await (dependencies.getReadiness ?? getReportReadiness)(db, input.auditId);
	if (!readiness.ready) return { queued: false, existing: false };

	const existing = await (dependencies.findEmailJob ?? findEmailJob)(db, input.auditId);
	if (existing) return { queued: false, existing: true };

	const inserted = await (dependencies.insertEmailJob ?? insertEmailJob)(db, input);
	return { queued: Boolean(inserted), existing: !inserted };
}

async function prepareEmailDelivery(
	db: AuditDb,
	job: ClaimedJob["job"],
	deps: ResolvedEmailDependencies,
): Promise<Preparation> {
	const audit = await deps.getDeliveryAudit(db, job.auditId);
	if (!audit) return { ok: false, reason: "audit_not_found" };
	if (audit.status !== "completed") return { ok: false, reason: "audit_not_completed" };

	const readiness = await deps.getReadiness(db, job.auditId);
	if (!readiness.ready) return { ok: false, reason: "report_not_ready" };

	const config = deps.getConfig();
	if (!config) return { ok: false, reason: "email_config_missing" };

	const payload = readPayload(job.payloadJson);
	let reportData: ReportData | null = null;
	try {
		reportData = await deps.buildReportData(db, job.auditId);
	} catch {
		reportData = null;
	}
	if (!hasContent(payload.content) && !reportData) return { ok: false, reason: "email_content_unavailable" };
	const content = hasContent(payload.content)
		? payload.content
		: buildReportEmailContent(reportData as ReportData, audit.completedAt);

	let pdf: PreparedEmail["pdf"] = null;
	if (reportData) {
		try {
			const rendered = await deps.renderReportPdf(reportData);
			if (rendered.bytes.byteLength > 0) pdf = rendered;
		} catch {
			pdf = null;
		}
	}

	let issued: IssuedAccessToken;
	try {
		issued = await deps.issueAccessToken(db, job.auditId);
	} catch {
		return { ok: false, reason: "email_token_failed" };
	}

	const nextPayload: EmailJobPayload = {
		template: AUDIT_EMAIL_TEMPLATE,
		content,
		tokenHash: hashAccessToken(issued.accessToken),
		tokenExpiresAt: issued.expiresAt.toISOString(),
		lastFailure: null,
	};
	try {
		await deps.updateJobPayload(db, job.id, nextPayload);
	} catch {
		return { ok: false, reason: "email_job_update_failed" };
	}

	const link = buildReportEmailLink(config.appBaseUrl, issued.accessToken);
	return {
		ok: true,
		value: { config, message: renderReportEmail(content, link), nextPayload, to: audit.contactEmail, pdf },
	};
}

async function handleSendFailure(
	db: AuditDb,
	claim: ClaimedJob,
	deps: ResolvedEmailDependencies,
	prepared: PreparedEmail,
	error: unknown,
): Promise<EmailDeliveryResult> {
	const { job, leaseToken } = claim;
	const failure = classifyEmailFailure(error);
	try {
		await deps.updateJobPayload(db, job.id, { ...prepared.nextPayload, lastFailure: failure.code });
	} catch {
		return { delivered: false, reason: "email_status_update_failed", retryable: false };
	}

	if (failure.retryable && job.attemptCount < job.maxAttempts) {
		await deps.requeueJob(db, job.id, leaseToken, failure.code);
		return { delivered: false, reason: failure.code, retryable: true };
	}
	return { delivered: false, reason: failure.code, retryable: false };
}

function createEmailSender(deps: ResolvedEmailDependencies, prepared: PreparedEmail, signal?: AbortSignal) {
	const { config, message, to } = prepared;
	return (idempotencyKey: string, attachments?: ReportEmailAttachment[]) =>
		deps.sendEmail(
			{
				to,
				idempotencyKey,
				subject: message.subject,
				html: message.html,
				text: message.text,
				attachments,
			},
			config,
			undefined,
			signal,
		);
}

function createPdfAttachment(pdf: PreparedEmail["pdf"]): ReportEmailAttachment[] | undefined {
	if (!pdf) return undefined;
	return [{ filename: pdf.filename, content: pdf.bytes.toString("base64"), contentType: "application/pdf" }];
}

async function finishFailedDelivery(
	db: AuditDb,
	claim: ClaimedJob,
	deps: ResolvedEmailDependencies,
	prepared: PreparedEmail,
	fail: (reason: string) => Promise<EmailDeliveryResult>,
	error: unknown,
): Promise<EmailDeliveryResult> {
	const result = await handleSendFailure(db, claim, deps, prepared, error);
	return result.retryable ? result : fail(result.reason ?? "email_unexpected_error");
}

export async function executeEmailDeliveryJob(
	db: AuditDb,
	claim: ClaimedJob,
	dependencies: EmailDeliveryDependencies = {},
): Promise<EmailDeliveryResult> {
	const { job, leaseToken } = claim;
	if (job.jobType !== AUDIT_EMAIL_JOB_TYPE) throw new Error("email_job_type_mismatch");

	const deps = resolveDependencies(dependencies);
	const fail = async (reason: string): Promise<EmailDeliveryResult> => {
		await deps.finishJob(db, job.id, leaseToken, "failed", reason);
		return { delivered: false, reason, retryable: false };
	};

	let preparation: Preparation;
	try {
		preparation = await prepareEmailDelivery(db, job, deps);
	} catch {
		return fail("email_content_unavailable");
	}
	if (!preparation.ok) return fail(preparation.reason);

	const { pdf } = preparation.value;
	const send = createEmailSender(deps, preparation.value, dependencies.signal);
	try {
		await send(sha256Hex(`audit-email:${job.id}`), createPdfAttachment(pdf));
	} catch (error) {
		const failure = classifyEmailFailure(error);
		if (!failure.retryable && pdf) {
			try {
				await send(sha256Hex(`audit-email:${job.id}:link-only`));
				await deps.finishJob(db, job.id, leaseToken, "completed");
				return { delivered: true, reason: "attachment_rejected_link_only" };
			} catch (fallbackError) {
				return finishFailedDelivery(db, claim, deps, preparation.value, fail, fallbackError);
			}
		}
		return finishFailedDelivery(db, claim, deps, preparation.value, fail, error);
	}

	await deps.finishJob(db, job.id, leaseToken, "completed");
	return { delivered: true };
}
