import { and, eq } from "drizzle-orm";
import type { BrandProfile, DiscoveredPage } from "../../lib/audit-types";
import { FREE_AUDIT_EXPECTED_ANSWERS } from "../../lib/free-audit";
import { normalizeCountry } from "../config/countries";
import { AUDIT_LIMITS } from "../config/limits";
import { getFreeAuditPlatforms } from "../config/platforms";
import type { AuditDb } from "../db/client";
import { hasPostgresErrorCode } from "../db/errors";
import {
	auditBrandDetails,
	auditCompetitors,
	auditCostRecords,
	auditEvents,
	auditExecutionBudgets,
	auditExecutionConfigCompetitors,
	auditExecutionConfigPlatforms,
	auditExecutionConfigPrompts,
	auditExecutionConfigs,
	auditPrompts,
	auditResearchResults,
	auditSubmissionIdempotency,
	audits,
} from "../db/schema";
import { buildConfigHash } from "../lib/config-hash";
import { generatePublicId, sha256Hex } from "../lib/crypto";
import { buildSubmissionFingerprint, utcDateBucket } from "../lib/fingerprint";
import { FREE_EXECUTION_AUTHORIZED_EVENT } from "../lifecycle/rules";
import { isValidContactEmail, normalizeContactEmail, type SubmissionInput } from "../validation/submission";
import { normalizeAuditUrl, type UrlValidationResult } from "../validation/url";
import { createAccessToken } from "./access";
import { isSameSiteHost } from "./brand-discovery";
import {
	DuplicateAuditError,
	IdempotencyConflictError,
	IdempotencyInProgressError,
	ValidationFailedError,
} from "./errors";
import { assertFreeAuditExecutionConfig, estimateExecution, loadExecutionConfig } from "./execution-config";
import { createExecutionJobInTx } from "./execution-jobs";

export type SubmissionResult = {
	reference: string;
	status: "queued";
	accessToken: string;
	expiresAt: string;
};

type StoredIdempotency = {
	requestHash: string;
	status: string;
	auditId: string | null;
	responseJson: unknown;
};

function canonicalRequest(input: SubmissionInput) {
	return {
		brandDetails: {
			websiteUrl: input.brandDetails.websiteUrl.trim(),
			country: input.brandDetails.country.trim(),
			contactEmail: normalizeContactEmail(input.brandDetails.contactEmail),
		},
		brandProfile: {
			name: input.brandProfile.name.trim(),
			category: input.brandProfile.category.trim(),
			description: input.brandProfile.description.trim(),
			products: input.brandProfile.products.map((product) => product.trim()),
			services: input.brandProfile.services.map((service) => service.trim()),
		},
		discoveryPage: input.discoveryPage,
		competitors: input.competitors.map((competitor) => ({
			name: competitor.name.trim(),
			websiteUrl: competitor.websiteUrl.trim(),
		})),
		prompts: input.prompts.map((prompt) => prompt.trim()),
	};
}

async function claimIdempotency(
	db: AuditDb,
	key: string,
	requestHash: string,
): Promise<{ claimed: boolean; existing?: StoredIdempotency }> {
	for (let attempt = 0; attempt < 3; attempt += 1) {
		const outcome = await db.transaction(async (tx) => {
			const [existing] = await tx
				.select()
				.from(auditSubmissionIdempotency)
				.where(eq(auditSubmissionIdempotency.idempotencyKey, key))
				.limit(1);

			if (existing) return { claimed: false, existing: existing as StoredIdempotency };

			const [inserted] = await tx
				.insert(auditSubmissionIdempotency)
				.values({ idempotencyKey: key, requestHash, status: "pending" })
				.onConflictDoNothing()
				.returning();

			if (inserted) return { claimed: true };

			const [raced] = await tx
				.select()
				.from(auditSubmissionIdempotency)
				.where(eq(auditSubmissionIdempotency.idempotencyKey, key))
				.limit(1);

			return raced ? { claimed: false, existing: raced as StoredIdempotency } : { claimed: false };
		});

		if (outcome.claimed) return { claimed: true };
		if (outcome.existing) return { claimed: false, existing: outcome.existing };
	}

	throw new IdempotencyInProgressError();
}

type PreparedCompetitor = {
	name: string;
	websiteUrl: string;
	normalizedUrl: string;
	host: string;
};

type PreparedInput = {
	brandDetails: ReturnType<typeof canonicalRequest>["brandDetails"];
	brandProfile: BrandProfile;
	discoveryPage: DiscoveredPage | null;
	website: UrlValidationResult;
	country: NonNullable<ReturnType<typeof normalizeCountry>>;
	competitors: PreparedCompetitor[];
	prompts: string[];
};

function normalizeWebsite(value: string): UrlValidationResult {
	try {
		return normalizeAuditUrl(value);
	} catch {
		throw new ValidationFailedError("Enter a valid public website URL.");
	}
}

function normalizeDiscoveryPage(page: DiscoveredPage | null, website: UrlValidationResult): DiscoveredPage | null {
	if (!page) return null;
	let finalHost: string;
	try {
		finalHost = normalizeAuditUrl(page.finalUrl).host;
	} catch {
		throw new ValidationFailedError("The detected website details do not match the submitted website.");
	}
	if (!isSameSiteHost(finalHost, website.host)) {
		throw new ValidationFailedError("The detected website details do not match the submitted website.");
	}
	return {
		url: page.url.trim(),
		finalUrl: page.finalUrl.trim(),
		title: page.title.trim().slice(0, 240),
		text: page.text.trim().slice(0, 20_000),
		fetchedAt: page.fetchedAt.trim().slice(0, 64),
	};
}

function normalizeCompetitors(values: { name: string; websiteUrl: string }[]): PreparedCompetitor[] {
	const normalized = values.map((competitor, index): PreparedCompetitor => {
		if (!competitor.name && !competitor.websiteUrl) {
			throw new ValidationFailedError(`Competitor ${index + 1} needs a name or website URL.`);
		}

		if (!competitor.websiteUrl) {
			return { name: competitor.name, websiteUrl: "", normalizedUrl: "", host: "" };
		}

		try {
			const parsed = normalizeAuditUrl(competitor.websiteUrl);
			return {
				name: competitor.name,
				websiteUrl: competitor.websiteUrl,
				normalizedUrl: parsed.normalized,
				host: parsed.host,
			};
		} catch {
			throw new ValidationFailedError(`Competitor ${index + 1} has an invalid website URL.`);
		}
	});

	const seenNames = new Set<string>();
	const seenHosts = new Set<string>();
	for (const competitor of normalized) {
		const nameKey = competitor.name.toLowerCase();
		if (nameKey && seenNames.has(nameKey)) throw new ValidationFailedError("Competitor names must be unique.");
		if (nameKey) seenNames.add(nameKey);
		if (competitor.host && seenHosts.has(competitor.host)) {
			throw new ValidationFailedError("Competitor websites must be unique.");
		}
		if (competitor.host) seenHosts.add(competitor.host);
	}

	return normalized;
}

function normalizePrompts(values: string[]): string[] {
	const prompts: string[] = [];
	const seenPrompts = new Set<string>();
	for (const prompt of values) {
		const key = prompt.toLowerCase();
		if (seenPrompts.has(key)) throw new ValidationFailedError("Prompts must be unique.");
		seenPrompts.add(key);
		prompts.push(prompt);
	}
	return prompts;
}

function preparedInput(input: SubmissionInput): PreparedInput {
	const canonical = canonicalRequest(input);
	const website = normalizeWebsite(canonical.brandDetails.websiteUrl);

	if (!isValidContactEmail(canonical.brandDetails.contactEmail)) {
		throw new ValidationFailedError("Enter a valid contact email.");
	}
	if (!canonical.brandProfile.name || !canonical.brandProfile.category) {
		throw new ValidationFailedError("Confirm the detected brand details before submitting.");
	}

	const country = normalizeCountry(canonical.brandDetails.country);
	if (!country) throw new ValidationFailedError("Enter a supported target country.");

	return {
		brandDetails: canonical.brandDetails,
		brandProfile: canonical.brandProfile,
		discoveryPage: normalizeDiscoveryPage(canonical.discoveryPage, website),
		website,
		country,
		competitors: normalizeCompetitors(canonical.competitors),
		prompts: normalizePrompts(canonical.prompts),
	};
}

export async function submitAudit(db: AuditDb, input: SubmissionInput): Promise<SubmissionResult> {
	const canonical = canonicalRequest(input);
	const requestHash = sha256Hex(
		JSON.stringify({
			brandDetails: canonical.brandDetails,
			brandProfile: canonical.brandProfile,
			discoveryUrl: canonical.discoveryPage?.url ?? null,
			competitors: canonical.competitors,
			prompts: canonical.prompts,
		}),
	);
	const prepared = preparedInput(input);
	const claim = await claimIdempotency(db, input.idempotencyKey, requestHash);

	if (!claim.claimed) {
		const existing = claim.existing;
		if (!existing || existing.status === "pending") throw new IdempotencyInProgressError();
		if (existing.requestHash !== requestHash) throw new IdempotencyConflictError();
		const stored = existing.responseJson as { reference?: string } | null;
		if (!existing.auditId || !stored?.reference) throw new IdempotencyConflictError();
		const token = await createAccessToken(db, existing.auditId);
		return {
			reference: stored.reference,
			status: "queued",
			accessToken: token.accessToken,
			expiresAt: token.expiresAt.toISOString(),
		};
	}

	const platforms = getFreeAuditPlatforms();

	const configHash = buildConfigHash({
		brandName: prepared.brandProfile.name,
		websiteUrlNormalized: prepared.website.normalized,
		websiteHost: prepared.website.host,
		countryCode: prepared.country.code,
		category: prepared.brandProfile.category,
		description: prepared.brandProfile.description,
		competitors: prepared.competitors.map((competitor) => ({
			name: competitor.name,
			websiteUrlNormalized: competitor.normalizedUrl,
			websiteHost: competitor.host,
		})),
		prompts: prepared.prompts,
		platforms: platforms.map((platform) => ({ id: platform.id, model: platform.model })),
		limits: AUDIT_LIMITS,
	});

	const fingerprint = buildSubmissionFingerprint({
		contactEmailNormalized: prepared.brandDetails.contactEmail,
		brandName: prepared.brandProfile.name,
		websiteHost: prepared.website.host,
		competitors: prepared.competitors.map((competitor) => ({ name: competitor.name, websiteHost: competitor.host })),
		prompts: prepared.prompts,
	});
	const bucket = utcDateBucket(new Date());

	let reference = "";
	let auditId = "";

	try {
		await db.transaction(async (tx) => {
			const [audit] = await tx
				.insert(audits)
				.values({
					publicId: generatePublicId(),
					status: "draft",
					contactEmail: prepared.brandDetails.contactEmail,
					contactEmailNormalized: prepared.brandDetails.contactEmail,
					submissionFingerprint: fingerprint,
					dedupeBucket: bucket,
					configHash,
					version: 1,
					submittedAt: new Date(),
				})
				.returning();

			auditId = audit.id;
			reference = audit.publicId;

			await tx.insert(auditBrandDetails).values({
				auditId: audit.id,
				websiteUrl: prepared.website.original,
				websiteUrlNormalized: prepared.website.normalized,
				websiteHost: prepared.website.host,
				brandName: prepared.brandProfile.name,
				category: prepared.brandProfile.category,
				countryText: prepared.country.text,
				countryCode: prepared.country.code,
				description: prepared.brandProfile.description,
			});

			await tx.insert(auditCompetitors).values(
				prepared.competitors.map((competitor, index) => ({
					auditId: audit.id,
					position: index + 1,
					name: competitor.name,
					websiteUrl: competitor.websiteUrl,
					websiteUrlNormalized: competitor.normalizedUrl,
					websiteHost: competitor.host,
				})),
			);

			await tx.insert(auditPrompts).values(
				prepared.prompts.map((prompt, index) => ({
					auditId: audit.id,
					position: index + 1,
					promptText: prompt,
				})),
			);

			const [config] = await tx
				.insert(auditExecutionConfigs)
				.values({
					auditId: audit.id,
					configVersion: 1,
					configHash,
					status: "frozen",
					frozenAt: new Date(),
					targetBrandName: prepared.brandProfile.name,
					targetWebsiteUrl: prepared.website.normalized,
					targetCountryCode: prepared.country.code,
					researchSettingsJson: { brandProfile: prepared.brandProfile },
					citationSettingsJson: {},
					runsPerPrompt: AUDIT_LIMITS.runsPerPrompt,
					maxCompetitors: AUDIT_LIMITS.maxCompetitors,
					maxPrompts: AUDIT_LIMITS.maxPrompts,
					maxConcurrency: AUDIT_LIMITS.maxConcurrency,
					maxExecutionAttempts: AUDIT_LIMITS.maxExecutionAttempts,
					maxEstimatedCostCents: AUDIT_LIMITS.maxEstimatedCostCents,
					maxVendorRequests: AUDIT_LIMITS.maxVendorRequests,
					maxResearchRequests: AUDIT_LIMITS.maxResearchRequests,
					maxJudgeRequests: AUDIT_LIMITS.maxJudgeRequests,
					maxCrawlRequests: AUDIT_LIMITS.maxCrawlRequests,
					executionTimeoutMs: AUDIT_LIMITS.executionTimeoutMs,
					costTableVersion: AUDIT_LIMITS.costTableVersion,
				})
				.returning();

			await tx.insert(auditExecutionConfigPlatforms).values(
				platforms.map((platform, index) => ({
					configId: config.id,
					platformId: platform.id,
					model: platform.model,
					position: index + 1,
				})),
			);

			if (prepared.discoveryPage) {
				await tx.insert(auditResearchResults).values({
					auditId: audit.id,
					configId: config.id,
					subjectType: "target",
					subjectName: prepared.brandProfile.name,
					trustLevel: "website_derived",
					sourceUrl: prepared.discoveryPage.finalUrl,
					sourceHost: prepared.website.host,
					title: prepared.discoveryPage.title || null,
					contentText: prepared.discoveryPage.text.slice(0, 20_000),
					extractedFactsJson: {
						fetchedAt: prepared.discoveryPage.fetchedAt,
						brandProfile: prepared.brandProfile,
					},
					verified: true,
					executionSource: "brand_discovery",
				});
			}

			await tx.insert(auditExecutionConfigCompetitors).values(
				prepared.competitors.map((competitor, index) => ({
					configId: config.id,
					position: index + 1,
					name: competitor.name,
					websiteUrl: competitor.websiteUrl,
					websiteHost: competitor.host,
				})),
			);

			await tx.insert(auditExecutionConfigPrompts).values(
				prepared.prompts.map((prompt, index) => ({
					configId: config.id,
					position: index + 1,
					promptText: prompt,
				})),
			);

			await tx.insert(auditExecutionBudgets).values({
				configId: config.id,
				remainingVendorRequests: AUDIT_LIMITS.maxVendorRequests,
				remainingResearchRequests: AUDIT_LIMITS.maxResearchRequests,
				remainingJudgeRequests: AUDIT_LIMITS.maxJudgeRequests,
				remainingCrawlRequests: AUDIT_LIMITS.maxCrawlRequests,
				remainingEstimatedCostCents: AUDIT_LIMITS.maxEstimatedCostCents,
			});

			await tx.insert(auditEvents).values({
				auditId: audit.id,
				eventType: "audit.created",
				actorType: "system",
				fromStatus: null,
				toStatus: "draft",
				payloadJson: { configHash },
			});

			await tx.insert(auditEvents).values({
				auditId: audit.id,
				eventType: FREE_EXECUTION_AUTHORIZED_EVENT,
				actorType: "system",
				actorId: "submission",
				payloadJson: { expectedAnswers: FREE_AUDIT_EXPECTED_ANSWERS, configHash },
			});

			await tx.insert(auditCostRecords).values({
				auditId: audit.id,
				configId: config.id,
				kind: "estimate",
				provider: "audit",
				operationType: "answer",
				costTableVersion: AUDIT_LIMITS.costTableVersion,
				unitsJson: {
					prompts: prepared.prompts.length,
					platforms: platforms.length,
					runsPerPrompt: AUDIT_LIMITS.runsPerPrompt,
					logicalOperations: FREE_AUDIT_EXPECTED_ANSWERS,
				},
				estimatedCostCents: null,
				actualCostCents: null,
				currency: "USD",
			});

			const frozenConfig = await loadExecutionConfig(tx, audit.id);
			assertFreeAuditExecutionConfig(frozenConfig);
			await createExecutionJobInTx(tx, {
				auditId: audit.id,
				configId: config.id,
				developmentAuthorized: false,
				paymentVerified: false,
				freeAuthorized: true,
				estimate: estimateExecution(frozenConfig),
			});
		});
	} catch (error) {
		await db
			.delete(auditSubmissionIdempotency)
			.where(
				and(
					eq(auditSubmissionIdempotency.idempotencyKey, input.idempotencyKey),
					eq(auditSubmissionIdempotency.status, "pending"),
				),
			);
		if (hasPostgresErrorCode(error, "23505")) throw new DuplicateAuditError();
		throw error;
	}

	await db
		.update(auditSubmissionIdempotency)
		.set({
			status: "complete",
			auditId,
			responseJson: { reference, status: "queued" },
			completedAt: new Date(),
		})
		.where(eq(auditSubmissionIdempotency.idempotencyKey, input.idempotencyKey));

	const token = await createAccessToken(db, auditId);

	return {
		reference,
		status: "queued",
		accessToken: token.accessToken,
		expiresAt: token.expiresAt.toISOString(),
	};
}
