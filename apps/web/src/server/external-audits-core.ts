import { db } from "@workspace/lib/db/db";
import { externalAudits, usageEvents } from "@workspace/lib/db/schema";
import type {
	ExternalAuditJobData,
	ExternalAuditStatus,
	ExternalAuditUsageEvent,
	ExternalAuditUsageEventType,
	ExternalAuditUsageSummary,
} from "@workspace/lib/external-audits";
import { cleanOnboardingUrl } from "@workspace/lib/onboarding";
import { TARGET_COUNTRY_CODES, targetCountryOptions } from "@workspace/lib/target-countries";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { sendExternalAuditJob } from "@/lib/job-scheduler";

export class ExternalAuditRequestError extends Error {
	constructor(
		message: string,
		readonly status = 400,
		readonly code = "bad_request",
	) {
		super(message);
		this.name = "ExternalAuditRequestError";
	}
}

const website = z
	.string("brandWebsite is required")
	.trim()
	.min(1)
	.max(2000)
	.refine((value) => cleanOnboardingUrl(value) !== "", "brandWebsite must be a valid domain or http(s) URL");

const competitorWebsite = z
	.string()
	.trim()
	.max(2000)
	.refine(
		(value) => value === "" || cleanOnboardingUrl(value) !== "",
		"websiteUrl must be a valid domain or http(s) URL",
	);

export const externalAuditBody = z.object({
	reference: z.string().trim().min(1).max(200),
	idempotencyKey: z.string().trim().min(1).max(200),
	configHash: z.string().trim().min(1).max(128),
	paymentEventRef: z.string().trim().min(1).max(200),
	customerEmail: z.string().trim().email(),
	brandName: z.string().trim().min(1).max(200),
	brandWebsite: website,
	targetCountry: z.string().trim().min(1).max(100),
	competitors: z
		.array(
			z.object({
				name: z.string().trim().min(1).max(200),
				websiteUrl: competitorWebsite,
			}),
		)
		.min(1)
		.max(20),
	prompts: z.array(z.string().trim().min(1).max(500)).min(1).max(100),
	platforms: z.array(z.string().trim().min(1).max(100)).min(1).max(20).optional(),
	runsPerPrompt: z.number().int().min(1).max(10),
});

export type ExternalAuditInput = z.infer<typeof externalAuditBody>;

export function normalizeExternalAuditCountry(value: string): string | null {
	const trimmed = value.trim();
	const upper = trimmed.toUpperCase();
	if (TARGET_COUNTRY_CODES.includes(upper)) return upper;
	const option = targetCountryOptions().find((candidate) => candidate.label.toLowerCase() === trimmed.toLowerCase());
	return option?.value ?? null;
}

async function findExisting(input: Pick<ExternalAuditInput, "reference" | "idempotencyKey" | "paymentEventRef">) {
	const [row] = await db
		.select()
		.from(externalAudits)
		.where(
			or(
				eq(externalAudits.externalRef, input.reference),
				eq(externalAudits.idempotencyKey, input.idempotencyKey),
				eq(externalAudits.paymentEventRef, input.paymentEventRef),
			),
		)
		.limit(1);
	return row;
}

export function assertSameAudit(existing: Awaited<ReturnType<typeof findExisting>>, input: ExternalAuditInput): void {
	if (!existing) return;
	const same =
		existing.externalRef === input.reference &&
		existing.idempotencyKey === input.idempotencyKey &&
		existing.configHash === input.configHash &&
		existing.paymentEventRef === input.paymentEventRef &&
		existing.customerEmail === input.customerEmail &&
		existing.brandName === input.brandName &&
		existing.brandWebsite === input.brandWebsite &&
		existing.targetCountry === normalizeExternalAuditCountry(input.targetCountry) &&
		JSON.stringify(existing.competitors) === JSON.stringify(input.competitors) &&
		JSON.stringify(existing.prompts) === JSON.stringify(input.prompts) &&
		JSON.stringify(existing.platforms) === JSON.stringify(input.platforms ?? []) &&
		existing.runsPerPrompt === input.runsPerPrompt;
	if (!same) {
		throw new ExternalAuditRequestError(
			"The idempotency key, audit reference, or payment event belongs to a different configuration.",
			409,
			"conflict",
		);
	}
}

export async function createExternalAudit(input: ExternalAuditInput): Promise<{
	audit: typeof externalAudits.$inferSelect;
	created: boolean;
}> {
	const existing = await findExisting(input);
	assertSameAudit(existing, input);
	if (existing) return { audit: existing, created: false };

	const targetCountry = normalizeExternalAuditCountry(input.targetCountry);
	if (!targetCountry) {
		throw new ExternalAuditRequestError("targetCountry must be a supported country name or ISO alpha-2 code.");
	}

	let inserted: typeof externalAudits.$inferSelect | undefined;
	try {
		[inserted] = await db
			.insert(externalAudits)
			.values({
				externalRef: input.reference,
				idempotencyKey: input.idempotencyKey,
				configHash: input.configHash,
				paymentEventRef: input.paymentEventRef,
				customerEmail: input.customerEmail,
				brandName: input.brandName,
				brandWebsite: input.brandWebsite,
				targetCountry,
				competitors: input.competitors,
				prompts: input.prompts,
				platforms: input.platforms ?? [],
				runsPerPrompt: input.runsPerPrompt,
			})
			.returning();
	} catch {
		const raced = await findExisting(input);
		assertSameAudit(raced, input);
		if (raced) return { audit: raced, created: false };
		throw new ExternalAuditRequestError("Could not create the external audit.", 500, "internal_error");
	}

	if (!inserted) throw new ExternalAuditRequestError("Could not create the external audit.", 500, "internal_error");

	const jobData: ExternalAuditJobData = {
		reference: inserted.externalRef,
		idempotencyKey: inserted.idempotencyKey,
		configHash: inserted.configHash,
		paymentEventRef: inserted.paymentEventRef,
		customerEmail: inserted.customerEmail,
		brandName: inserted.brandName,
		brandWebsite: inserted.brandWebsite,
		targetCountry: inserted.targetCountry,
		competitors: inserted.competitors,
		prompts: inserted.prompts,
		platforms: inserted.platforms,
		runsPerPrompt: inserted.runsPerPrompt,
	};

	const queued = await sendExternalAuditJob(jobData);
	if (!queued) {
		await db
			.update(externalAudits)
			.set({ status: "failed", errorMessage: "Failed to queue external audit execution.", updatedAt: new Date() })
			.where(eq(externalAudits.id, inserted.id));
		throw new ExternalAuditRequestError("Could not queue the external audit.", 500, "queue_error");
	}

	return { audit: inserted, created: true };
}

export async function findExternalAudit(reference: string) {
	const [audit] = await db.select().from(externalAudits).where(eq(externalAudits.externalRef, reference)).limit(1);
	return audit;
}

const EXTERNAL_AUDIT_USAGE_ORGANIZATION = "external-audit";
const EXTERNAL_AUDIT_USAGE_EVENT_TYPES: readonly ExternalAuditUsageEventType[] = [
	"external_audit_run",
	"external_audit_run_failed",
];

type ExternalAuditUsageRow = {
	id: string;
	eventType: string;
	provider: string | null;
	model: string | null;
	webSearchEnabled: boolean;
	units: number;
	estimatedCostUsd: string | null;
	createdAt: Date;
};

function isUsageEventType(value: string): value is ExternalAuditUsageEventType {
	return EXTERNAL_AUDIT_USAGE_EVENT_TYPES.some((type) => type === value);
}

function readCostUsd(value: string | null): number {
	if (!value || !/^\d+(\.\d{1,6})?$/.test(value)) return 0;
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function projectedCost(value: string | null): string | null {
	return value && /^\d+(\.\d{1,6})?$/.test(value) ? value : null;
}

export function summarizeExternalAuditUsage(
	reference: string,
	rows: readonly ExternalAuditUsageRow[],
): ExternalAuditUsageSummary {
	const events: ExternalAuditUsageEvent[] = [];
	let total = 0;
	for (const row of rows) {
		if (!isUsageEventType(row.eventType)) continue;
		const estimatedCostUsd = projectedCost(row.estimatedCostUsd);
		total += readCostUsd(estimatedCostUsd);
		events.push({
			id: row.id,
			eventType: row.eventType,
			provider: row.provider,
			model: row.model,
			webSearchEnabled: row.webSearchEnabled,
			units: row.units,
			estimatedCostUsd,
			actualCostUsd: null,
			costBasis: "estimated",
			createdAt: row.createdAt.toISOString(),
		});
	}
	return {
		schemaVersion: 1,
		reference,
		costBasis: "estimated",
		events,
		estimatedCostUsd: total.toFixed(6),
		actualCostUsd: null,
	};
}

export async function loadExternalAuditUsage(reference: string): Promise<ExternalAuditUsageSummary> {
	const rows = await db
		.select({
			id: usageEvents.id,
			eventType: usageEvents.eventType,
			provider: usageEvents.provider,
			model: usageEvents.model,
			webSearchEnabled: usageEvents.webSearchEnabled,
			units: usageEvents.units,
			estimatedCostUsd: usageEvents.estimatedCostUsd,
			createdAt: usageEvents.createdAt,
		})
		.from(usageEvents)
		.where(
			and(
				eq(usageEvents.organizationId, EXTERNAL_AUDIT_USAGE_ORGANIZATION),
				eq(usageEvents.brandId, reference),
				inArray(usageEvents.eventType, [...EXTERNAL_AUDIT_USAGE_EVENT_TYPES]),
			),
		)
		.orderBy(asc(usageEvents.createdAt), asc(usageEvents.id));
	return summarizeExternalAuditUsage(reference, rows);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function projectExternalAudit(
	audit: {
		externalRef: string;
		status: ExternalAuditStatus;
		progress: number;
		configHash: string;
		platforms: string[];
		runsPerPrompt: number;
		createdAt: Date;
		completedAt: Date | null;
		errorMessage: string | null;
		resultJson: unknown;
	},
	usage?: ExternalAuditUsageSummary,
) {
	const result =
		usage && isRecord(audit.resultJson) && audit.resultJson.reference === usage.reference
			? { ...audit.resultJson, usage }
			: audit.resultJson;
	return {
		reference: audit.externalRef,
		status: audit.status,
		progress: audit.progress,
		configHash: audit.configHash,
		platforms: audit.platforms,
		runsPerPrompt: audit.runsPerPrompt,
		createdAt: audit.createdAt.toISOString(),
		completedAt: audit.completedAt?.toISOString() ?? null,
		error: audit.errorMessage,
		result,
	};
}
