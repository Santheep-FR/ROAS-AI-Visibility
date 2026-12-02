import { AuditConfigError } from "../config/env";

export const AUDIT_EMAIL_PROVIDERS = ["resend"] as const;

export type AuditEmailProvider = (typeof AUDIT_EMAIL_PROVIDERS)[number];

export type AuditEmailConfig = {
	provider: AuditEmailProvider;
	apiKey: string;
	from: string;
	appBaseUrl: string;
};

export type ReportEmailAttachment = {
	filename: string;
	content: string;
	contentType?: string;
};

export type ReportEmailMessage = {
	to: string;
	subject: string;
	html: string;
	text: string;
	idempotencyKey: string;
	attachments?: ReportEmailAttachment[];
};

export type EmailSendResult = {
	providerMessageId: string | null;
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class EmailDeliveryError extends Error {
	readonly code: string;
	readonly retryable: boolean;

	constructor(code: string, retryable: boolean) {
		super(`email_provider_${code}`);
		this.name = "EmailDeliveryError";
		this.code = code;
		this.retryable = retryable;
	}
}

function readTrimmed(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
}

function normalizeAppBaseUrl(value: string): string {
	let parsed: URL;
	try {
		parsed = new URL(value);
	} catch {
		throw new AuditConfigError("AUDIT_APP_BASE_URL must be a valid URL.", "AUDIT_APP_BASE_URL");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new AuditConfigError("AUDIT_APP_BASE_URL must use http or https.", "AUDIT_APP_BASE_URL");
	}
	return parsed.origin;
}

export function getAuditEmailConfig(env: NodeJS.ProcessEnv = process.env): AuditEmailConfig | null {
	const providerValue = readTrimmed(env.AUDIT_EMAIL_PROVIDER) ?? "resend";
	if (!(AUDIT_EMAIL_PROVIDERS as readonly string[]).includes(providerValue)) {
		throw new AuditConfigError(
			`AUDIT_EMAIL_PROVIDER must be one of ${AUDIT_EMAIL_PROVIDERS.join(", ")}.`,
			"AUDIT_EMAIL_PROVIDER",
		);
	}

	const apiKey = readTrimmed(env.AUDIT_EMAIL_API_KEY);
	const from = readTrimmed(env.AUDIT_EMAIL_FROM);
	const appBaseUrlValue = readTrimmed(env.AUDIT_APP_BASE_URL);
	if (!apiKey || !from || !appBaseUrlValue) return null;

	return {
		provider: providerValue as AuditEmailProvider,
		apiKey,
		from,
		appBaseUrl: normalizeAppBaseUrl(appBaseUrlValue),
	};
}

function classifyProviderStatus(status: number): EmailDeliveryError {
	if (status === 408 || status === 429 || status >= 500) return new EmailDeliveryError("unavailable", true);
	return new EmailDeliveryError("rejected", false);
}

export async function sendReportEmail(
	message: ReportEmailMessage,
	config: AuditEmailConfig,
	fetchImpl: FetchLike = fetch,
	signal?: AbortSignal,
): Promise<EmailSendResult> {
	let response: Response;
	try {
		response = await fetchImpl("https://api.resend.com/emails", {
			body: JSON.stringify({
				from: config.from,
				to: message.to,
				subject: message.subject,
				html: message.html,
				text: message.text,
				...(message.attachments?.length ? { attachments: message.attachments } : {}),
			}),
			headers: {
				Authorization: `Bearer ${config.apiKey}`,
				"Content-Type": "application/json",
				"Idempotency-Key": message.idempotencyKey,
			},
			method: "POST",
			signal,
		});
	} catch {
		throw new EmailDeliveryError("network", true);
	}

	if (!response.ok) throw classifyProviderStatus(response.status);

	try {
		const body = (await response.json()) as { id?: unknown };
		return { providerMessageId: typeof body.id === "string" ? body.id : null };
	} catch {
		return { providerMessageId: null };
	}
}
