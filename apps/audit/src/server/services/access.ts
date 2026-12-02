import { and, eq, gt, isNull } from "drizzle-orm";
import { AUDIT_LIMITS } from "../config/limits";
import type { AuditDb } from "../db/client";
import {
	auditAccessTokens as accessTokens,
	audits,
	auditBrandDetails as brandDetails,
	auditCompetitors as competitors,
	auditExecutionConfigPlatforms as configPlatforms,
	auditExecutionConfigs as executionConfigs,
	auditPrompts as prompts,
} from "../db/schema";
import { generateAccessToken, hashAccessToken } from "../lib/crypto";
import { AccessDeniedError } from "./errors";

export type IssuedAccessToken = {
	accessToken: string;
	expiresAt: Date;
};

export type ScopedAuditDetail = {
	reference: string;
	status: string;
	createdAt: string;
	brand: {
		brandName: string;
		websiteUrl: string;
		category: string;
		country: string;
		description: string;
		contactEmailMasked: string;
	};
	competitors: { name: string; websiteUrl: string }[];
	prompts: string[];
	platforms: string[];
};

export async function createAccessToken(db: AuditDb, auditId: string): Promise<IssuedAccessToken> {
	const accessToken = generateAccessToken();
	const expiresAt = new Date(Date.now() + AUDIT_LIMITS.accessTokenTtlMs);

	await db.insert(accessTokens).values({
		auditId,
		tokenHash: hashAccessToken(accessToken),
		expiresAt,
	});

	return { accessToken, expiresAt };
}

function maskEmail(email: string): string {
	const [local, domain] = email.split("@");
	if (!domain || !local) return "***";
	return `${local.slice(0, 1)}***@${domain}`;
}

export async function redeemAccessToken(db: AuditDb, token: string): Promise<ScopedAuditDetail> {
	const tokenHash = hashAccessToken(token);

	const [record] = await db
		.select({ auditId: accessTokens.auditId })
		.from(accessTokens)
		.where(
			and(
				eq(accessTokens.tokenHash, tokenHash),
				isNull(accessTokens.revokedAt),
				gt(accessTokens.expiresAt, new Date()),
			),
		)
		.limit(1);

	if (!record) throw new AccessDeniedError();

	await db.update(accessTokens).set({ lastUsedAt: new Date() }).where(eq(accessTokens.tokenHash, tokenHash));

	const [audit] = await db.select().from(audits).where(eq(audits.id, record.auditId)).limit(1);
	if (!audit) throw new AccessDeniedError();

	const [brand] = await db.select().from(brandDetails).where(eq(brandDetails.auditId, audit.id)).limit(1);
	const competitorRows = await db.select().from(competitors).where(eq(competitors.auditId, audit.id));
	const promptRows = await db.select().from(prompts).where(eq(prompts.auditId, audit.id));
	const [config] = await db.select().from(executionConfigs).where(eq(executionConfigs.auditId, audit.id)).limit(1);
	const platformRows = config
		? await db.select().from(configPlatforms).where(eq(configPlatforms.configId, config.id))
		: [];

	return {
		reference: audit.publicId,
		status: audit.status,
		createdAt: audit.createdAt.toISOString(),
		brand: {
			brandName: brand?.brandName ?? "",
			websiteUrl: brand?.websiteUrl ?? "",
			category: brand?.category ?? "",
			country: brand?.countryText ?? "",
			description: brand?.description ?? "",
			contactEmailMasked: maskEmail(audit.contactEmail),
		},
		competitors: competitorRows.map((row) => ({ name: row.name, websiteUrl: row.websiteUrl })),
		prompts: promptRows.map((row) => row.promptText),
		platforms: platformRows.map((row) => row.platformId),
	};
}

export async function revokeAccessToken(db: AuditDb, token: string): Promise<void> {
	await revokeAccessTokenHash(db, hashAccessToken(token));
}

export async function revokeAccessTokenHash(db: AuditDb, tokenHash: string): Promise<void> {
	await db.update(accessTokens).set({ revokedAt: new Date() }).where(eq(accessTokens.tokenHash, tokenHash));
}
