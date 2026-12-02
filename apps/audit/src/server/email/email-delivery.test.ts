import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditDb } from "../db/client";
import { reportResponse } from "../reports/report-service";
import type { ReportData } from "../reports/types";
import type { ClaimedJob } from "../services/execution-jobs";
import {
	AUDIT_EMAIL_JOB_TYPE,
	classifyEmailFailure,
	type EmailDeliveryDependencies,
	executeEmailDeliveryJob,
	queueReportEmail,
} from "./email-delivery";
import { EmailDeliveryError, type sendReportEmail } from "./email-provider";

const db = {} as AuditDb;
const config = {
	provider: "resend" as const,
	apiKey: "provider-secret",
	from: "reports@example.com",
	appBaseUrl: "https://audit.example.com",
};
const reportData = {
	meta: {
		brandName: "Northstar Labs",
		brandWebsite: "https://northstar.example.com",
		targetCountry: "United States",
		reportDate: "November 25, 2026",
		platforms: ["ChatGPT", "Google AI Mode", "Gemini"],
	},
	score: { overall: 81 },
	executive: { summary: ["Brands are cited on comparison prompts."] },
} as ReportData;
const issuedToken = "b".repeat(43);
const pdfBytes = Buffer.from("%PDF-1.4 complete persisted report\n%%EOF");
const pdfFilename = "audit-report.pdf";

function claim(overrides: Partial<ClaimedJob["job"]> = {}): ClaimedJob {
	return {
		job: {
			id: "job-1",
			auditId: "audit-1",
			configId: "config-1",
			jobType: AUDIT_EMAIL_JOB_TYPE,
			stageKey: "report_ready",
			attemptCount: 1,
			maxAttempts: 3,
			payloadJson: {},
			...overrides,
		} as ClaimedJob["job"],
		leaseToken: "lease-1",
	};
}

function dependencies(overrides: Partial<EmailDeliveryDependencies> = {}): EmailDeliveryDependencies {
	return {
		getConfig: () => config,
		getDeliveryAudit: vi.fn(async () => ({
			status: "completed",
			contactEmail: "customer@example.com",
			completedAt: new Date(2026, 10, 25, 12),
		})),
		getReadiness: vi.fn(async () => ({ ready: true, reasons: [] })),
		buildReportData: vi.fn(async () => reportData),
		renderReportPdf: vi.fn(async () => ({ bytes: pdfBytes, filename: pdfFilename })),
		issueAccessToken: vi.fn(async () => ({ accessToken: issuedToken, expiresAt: new Date("2026-12-01T00:00:00Z") })),
		sendEmail: vi.fn(async () => ({ providerMessageId: "message-1" })),
		finishJob: vi.fn(async () => true),
		requeueJob: vi.fn(async () => true),
		updateJobPayload: vi.fn(async () => {}),
		...overrides,
	};
}

describe("classifyEmailFailure", () => {
	it("allows bounded retries for transient failures only", () => {
		expect(classifyEmailFailure(new EmailDeliveryError("unavailable", true))).toEqual({
			code: "unavailable",
			retryable: true,
		});
		expect(classifyEmailFailure(new EmailDeliveryError("rejected", false))).toEqual({
			code: "rejected",
			retryable: false,
		});
		expect(classifyEmailFailure(new Error("Unexpected provider detail"))).toEqual({
			code: "email_unexpected_error",
			retryable: false,
		});
	});
});

describe("queueReportEmail", () => {
	it("queues only report-ready audits and only once", async () => {
		const ready = { ready: true, reasons: [] };
		const findEmailJob = vi.fn(async (): Promise<{ id: string } | null> => null);
		const insertEmailJob = vi.fn(async () => ({ id: "email-job-1" }));

		await expect(
			queueReportEmail(
				db,
				{ auditId: "audit-1", configId: "config-1" },
				{
					getReadiness: async () => ({ ready: false, reasons: ["missing_score"] }),
					findEmailJob,
					insertEmailJob,
				},
			),
		).resolves.toEqual({ queued: false, existing: false });

		await expect(
			queueReportEmail(
				db,
				{ auditId: "audit-1", configId: "config-1" },
				{
					getReadiness: async () => ready,
					findEmailJob,
					insertEmailJob,
				},
			),
		).resolves.toEqual({ queued: true, existing: false });

		findEmailJob.mockResolvedValue({ id: "email-job-1" });
		await expect(
			queueReportEmail(
				db,
				{ auditId: "audit-1", configId: "config-1" },
				{
					getReadiness: async () => ready,
					findEmailJob,
					insertEmailJob,
				},
			),
		).resolves.toEqual({ queued: false, existing: true });

		expect(insertEmailJob).toHaveBeenCalledOnce();
	});
});

describe("executeEmailDeliveryJob", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("sends the persisted report summary to the stored recipient with a fresh secure link", async () => {
		const deps = dependencies();
		const result = await executeEmailDeliveryJob(db, claim(), deps);

		expect(result).toEqual({ delivered: true });
		expect(deps.getDeliveryAudit).toHaveBeenCalledOnce();
		const sendEmail = deps.sendEmail;
		if (!sendEmail) throw new Error("sendEmail mock missing");
		const send = vi.mocked(sendEmail);
		expect(send).toHaveBeenCalledOnce();
		const message = send.mock.calls[0]?.[0];
		if (!message) throw new Error("sendEmail was not called");
		expect(message.to).toBe("customer@example.com");
		expect(message.html).toContain(`/thank-you#report=${issuedToken}`);
		expect(message.text).toContain(`/thank-you#report=${issuedToken}`);
		expect(message.html).toContain("Northstar Labs");
		expect(message.html).toContain("ChatGPT, Google AI Mode, Gemini");
		expect(message.html).toContain("Brands are cited on comparison prompts.");
		expect(message.attachments).toEqual([
			{
				filename: pdfFilename,
				content: pdfBytes.toString("base64"),
				contentType: "application/pdf",
			},
		]);
		expect(JSON.stringify(message)).not.toContain("provider-secret");
		expect(JSON.stringify(message)).not.toContain("audit-1");
		expect(message.idempotencyKey).not.toContain("job-1");
		expect(deps.finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "completed");
	});

	it("does not send until the audit is completed and the report is ready", async () => {
		const notCompleted = dependencies({
			getDeliveryAudit: async () => ({
				status: "processing",
				contactEmail: "customer@example.com",
				completedAt: null,
			}),
		});
		await expect(executeEmailDeliveryJob(db, claim(), notCompleted)).resolves.toMatchObject({
			delivered: false,
			reason: "audit_not_completed",
		});
		expect(notCompleted.sendEmail).not.toHaveBeenCalled();
		expect(notCompleted.issueAccessToken).not.toHaveBeenCalled();

		const notReady = dependencies({ getReadiness: async () => ({ ready: false, reasons: ["missing_score"] }) });
		await expect(executeEmailDeliveryJob(db, claim(), notReady)).resolves.toMatchObject({
			reason: "report_not_ready",
		});
		expect(notReady.sendEmail).not.toHaveBeenCalled();
		expect(notReady.issueAccessToken).not.toHaveBeenCalled();
	});

	it("fails safely when configuration is missing", async () => {
		const deps = dependencies({ getConfig: () => null });
		await expect(executeEmailDeliveryJob(db, claim(), deps)).resolves.toEqual({
			delivered: false,
			reason: "email_config_missing",
			retryable: false,
		});
		expect(deps.sendEmail).not.toHaveBeenCalled();
		expect(deps.issueAccessToken).not.toHaveBeenCalled();
		expect(deps.finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "failed", "email_config_missing");
	});

	it("requeues transient provider failures without exposing provider details", async () => {
		const deps = dependencies({
			sendEmail: async () => {
				throw new EmailDeliveryError("unavailable", true);
			},
		});
		await expect(executeEmailDeliveryJob(db, claim(), deps)).resolves.toEqual({
			delivered: false,
			reason: "unavailable",
			retryable: true,
		});
		expect(deps.requeueJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "unavailable");
		expect(deps.finishJob).not.toHaveBeenCalled();
		const updateJobPayload = deps.updateJobPayload;
		if (!updateJobPayload) throw new Error("updateJobPayload mock missing");
		const payload = vi.mocked(updateJobPayload).mock.calls.at(-1)?.[2];
		if (!payload) throw new Error("job payload was not updated");
		expect(payload.lastFailure).toBe("unavailable");
		expect(JSON.stringify(payload)).not.toContain("SENSITIVE-DETAIL");
	});

	it("stops retrying at the attempt limit and records only safe failure codes", async () => {
		const deps = dependencies({
			sendEmail: async () => {
				throw new EmailDeliveryError("unavailable", true);
			},
		});
		await expect(executeEmailDeliveryJob(db, claim({ attemptCount: 3 }), deps)).resolves.toEqual({
			delivered: false,
			reason: "unavailable",
			retryable: false,
		});
		expect(deps.requeueJob).not.toHaveBeenCalled();
		expect(deps.finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "failed", "unavailable");
	});

	it("does not fail delivery when a rejected send happens; the independent download remains available", async () => {
		const readiness = vi.fn(async (_db: AuditDb, _auditId: string) => ({ ready: true, reasons: [] }));
		const deps = dependencies({
			getReadiness: readiness,
			sendEmail: async () => {
				throw new EmailDeliveryError("rejected", false);
			},
		});
		const result = await executeEmailDeliveryJob(db, claim(), deps);

		expect(result).toEqual({ delivered: false, reason: "rejected", retryable: false });
		expect(deps.requeueJob).not.toHaveBeenCalled();
		expect(await readiness(db, "audit-1")).toEqual({ ready: true, reasons: [] });
		const response = reportResponse({
			bytes: Buffer.from("%PDF-1.4 still downloadable"),
			filename: "audit.pdf",
			data: reportData,
		});
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe("application/pdf");
	});

	it("reuses persisted email copy while rendering the full PDF from persisted analysis", async () => {
		const deps = dependencies();
		await executeEmailDeliveryJob(
			db,
			claim({
				payloadJson: {
					content: {
						brandName: "Persisted Brand",
						websiteUrl: "https://persisted.example.com",
						targetCountry: "United Kingdom",
						completedDate: "November 24, 2026",
						scoreText: "90 / 100",
						platforms: ["ChatGPT"],
						summary: ["Persisted finding."],
					},
				},
			}),
			deps,
		);

		expect(deps.buildReportData).toHaveBeenCalledOnce();
		const sendEmail = deps.sendEmail;
		if (!sendEmail) throw new Error("sendEmail mock missing");
		const message = vi.mocked(sendEmail).mock.calls[0]?.[0];
		if (!message) throw new Error("sendEmail was not called");
		expect(message.html).toContain("Persisted Brand");
		expect(message.html).toContain("Persisted finding.");
		expect(message.attachments?.[0]?.content).toBe(pdfBytes.toString("base64"));
	});

	it("keeps the secure link when PDF rendering fails", async () => {
		const deps = dependencies({
			renderReportPdf: async () => {
				throw new Error("render failed");
			},
		});
		const result = await executeEmailDeliveryJob(db, claim(), deps);

		expect(result).toEqual({ delivered: true });
		const sendEmail = deps.sendEmail;
		if (!sendEmail) throw new Error("sendEmail mock missing");
		const message = vi.mocked(sendEmail).mock.calls[0]?.[0];
		if (!message) throw new Error("sendEmail was not called");
		expect(message.attachments).toBeUndefined();
		expect(message.html).toContain(`/thank-you#report=${issuedToken}`);
	});

	it("falls back to a link-only email with a fresh idempotency key when attachment delivery is rejected", async () => {
		const sendEmail = vi
			.fn(async (..._args: Parameters<typeof sendReportEmail>) => ({ providerMessageId: "message-2" }))
			.mockRejectedValueOnce(new EmailDeliveryError("rejected", false));
		const deps = dependencies({ sendEmail });
		const result = await executeEmailDeliveryJob(db, claim(), deps);

		expect(result).toEqual({ delivered: true, reason: "attachment_rejected_link_only" });
		expect(sendEmail).toHaveBeenCalledTimes(2);
		const first = sendEmail.mock.calls[0]?.[0];
		const second = sendEmail.mock.calls[1]?.[0];
		if (!first || !second) throw new Error("sendEmail was not called twice");
		expect(first.attachments).toHaveLength(1);
		expect(second.attachments).toBeUndefined();
		expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
		expect(second.html).toContain(`/thank-you#report=${issuedToken}`);
		expect(deps.finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "completed");
	});
});
