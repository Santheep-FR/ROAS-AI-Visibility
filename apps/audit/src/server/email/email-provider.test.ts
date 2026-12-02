import { describe, expect, it, vi } from "vitest";
import { AuditConfigError } from "../config/env";
import { getAuditEmailConfig, sendReportEmail } from "./email-provider";

describe("getAuditEmailConfig", () => {
	it("returns null when delivery credentials are absent", () => {
		expect(
			getAuditEmailConfig({
				AUDIT_EMAIL_API_KEY: "",
				AUDIT_EMAIL_FROM: "",
				AUDIT_APP_BASE_URL: "",
			}),
		).toBeNull();
	});

	it("rejects unknown providers and invalid application URLs", () => {
		const base = {
			AUDIT_EMAIL_API_KEY: "key",
			AUDIT_EMAIL_FROM: "reports@example.com",
			AUDIT_APP_BASE_URL: "https://audit.example.com",
		};

		expect(() => getAuditEmailConfig({ ...base, AUDIT_EMAIL_PROVIDER: "smtp" })).toThrowError(AuditConfigError);
		expect(() => getAuditEmailConfig({ ...base, AUDIT_APP_BASE_URL: "ftp://audit.example.com" })).toThrowError(
			/http or https/,
		);
	});

	it("normalizes the application base URL", () => {
		const config = getAuditEmailConfig({
			AUDIT_EMAIL_PROVIDER: "resend",
			AUDIT_EMAIL_API_KEY: " key ",
			AUDIT_EMAIL_FROM: " reports@example.com ",
			AUDIT_APP_BASE_URL: " https://audit.example.com/review?ignored=1 ",
		});

		expect(config).toEqual({
			provider: "resend",
			apiKey: "key",
			from: "reports@example.com",
			appBaseUrl: "https://audit.example.com",
		});
	});
});

describe("sendReportEmail", () => {
	const config = {
		provider: "resend" as const,
		apiKey: "secret-key",
		from: "reports@example.com",
		appBaseUrl: "https://audit.example.com",
	};
	const message = {
		to: "customer@example.com",
		subject: "Your report is ready",
		html: "<p>Report</p>",
		text: "Report",
		idempotencyKey: "dedupe-key",
	};

	it("sends only recipient-safe fields and a stable idempotency key", async () => {
		const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: "provider-message" }), { status: 200 }));

		const result = await sendReportEmail(message, config, fetchImpl);

		expect(result).toEqual({ providerMessageId: "provider-message" });
		expect(fetchImpl).toHaveBeenCalledOnce();
		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe("https://api.resend.com/emails");
		expect(init.method).toBe("POST");
		expect(init.headers).toMatchObject({
			Authorization: "Bearer secret-key",
			"Idempotency-Key": "dedupe-key",
			"Content-Type": "application/json",
		});
		expect(JSON.parse(String(init.body))).toEqual({
			from: config.from,
			to: message.to,
			subject: message.subject,
			html: message.html,
			text: message.text,
		});
	});

	it("sends a base64 PDF attachment through Resend", async () => {
		const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: "provider-message" }), { status: 200 }));
		const attached = {
			...message,
			attachments: [
				{
					filename: "report.pdf",
					content: Buffer.from("%PDF-1.4 report").toString("base64"),
					contentType: "application/pdf",
				},
			],
		};

		await sendReportEmail(attached, config, fetchImpl);

		const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(JSON.parse(String(init.body))).toEqual({
			from: config.from,
			to: message.to,
			subject: message.subject,
			html: message.html,
			text: message.text,
			attachments: attached.attachments,
		});
	});

	it("classifies transient and rejected provider responses", async () => {
		const unavailable = vi.fn(async () => new Response("busy", { status: 503 }));
		const rejected = vi.fn(async () => new Response("bad", { status: 400 }));

		await expect(sendReportEmail(message, config, unavailable)).rejects.toMatchObject({
			code: "unavailable",
			retryable: true,
		});
		await expect(sendReportEmail(message, config, rejected)).rejects.toMatchObject({
			code: "rejected",
			retryable: false,
		});
	});

	it("classifies network failures as retryable", async () => {
		const fetchImpl = vi.fn(async () => {
			throw new Error("ECONNRESET secret detail");
		});

		await expect(sendReportEmail(message, config, fetchImpl)).rejects.toMatchObject({
			code: "network",
			retryable: true,
		});
	});
});
