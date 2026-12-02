import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
	FREE_AUDIT_EXPECTED_ANSWERS,
	FREE_AUDIT_PLATFORM_IDS,
	FREE_AUDIT_PROMPT_COUNT,
	FREE_AUDIT_RUNS_PER_PROMPT,
} from "../../lib/free-audit";
import { AUDIT_LIMITS } from "../config/limits";
import {
	auditAccessTokens,
	auditBrandDetails,
	auditCompetitors,
	auditCostRecords,
	auditEvents,
	auditExecutionBudgets,
	auditExecutionConfigPlatforms,
	auditExecutionConfigs,
	auditExecutionJobs,
	auditPayments,
	auditPrompts,
	auditSubmissionIdempotency,
	audits,
} from "../db/schema";
import { FREE_EXECUTION_AUTHORIZED_EVENT } from "../lifecycle/rules";
import { createSubmissionInput, deleteAudit, findAuditIdByReference, getIntegrationDb } from "../testing/database";
import { redeemAccessToken, revokeAccessToken } from "./access";
import { submitAudit } from "./submission";

const db = getIntegrationDb();
const auditIds: string[] = [];

async function track(reference: string): Promise<string> {
	const auditId = await findAuditIdByReference(db, reference);
	auditIds.push(auditId);
	return auditId;
}

afterEach(async () => {
	for (const auditId of auditIds) await deleteAudit(db, auditId);
	auditIds.length = 0;
});

describe("audit submission", () => {
	it("stores the intake, freezes configuration, and issues a scoped access token", async () => {
		const input = createSubmissionInput();
		const result = await submitAudit(db, input);
		const auditId = await track(result.reference);

		const [audit] = await db.select().from(audits).where(eq(audits.id, auditId));
		const [brand] = await db.select().from(auditBrandDetails).where(eq(auditBrandDetails.auditId, auditId));
		const competitors = await db.select().from(auditCompetitors).where(eq(auditCompetitors.auditId, auditId));
		const prompts = await db.select().from(auditPrompts).where(eq(auditPrompts.auditId, auditId));
		const [config] = await db.select().from(auditExecutionConfigs).where(eq(auditExecutionConfigs.auditId, auditId));
		const platforms = await db
			.select()
			.from(auditExecutionConfigPlatforms)
			.where(eq(auditExecutionConfigPlatforms.configId, config.id));
		const [budget] = await db.select().from(auditExecutionBudgets).where(eq(auditExecutionBudgets.configId, config.id));
		const costs = await db.select().from(auditCostRecords).where(eq(auditCostRecords.auditId, auditId));
		const [tokenRecord] = await db.select().from(auditAccessTokens).where(eq(auditAccessTokens.auditId, auditId));
		const jobs = await db.select().from(auditExecutionJobs).where(eq(auditExecutionJobs.auditId, auditId));
		const events = await db.select().from(auditEvents).where(eq(auditEvents.auditId, auditId));
		const payments = await db.select().from(auditPayments).where(eq(auditPayments.auditId, auditId));

		expect(result.status).toBe("queued");
		expect(audit?.status).toBe("queued");
		expect(audit?.configHash).toBe(config?.configHash);
		expect(brand?.websiteHost).toMatch(/^brand-[a-f0-9]{8}\.example\.com$/);
		expect(competitors).toHaveLength(1);
		expect(prompts).toHaveLength(FREE_AUDIT_PROMPT_COUNT);
		expect(config?.status).toBe("frozen");
		expect(config?.runsPerPrompt).toBe(FREE_AUDIT_RUNS_PER_PROMPT);
		expect(platforms.map((row) => row.platformId)).toEqual([...FREE_AUDIT_PLATFORM_IDS]);
		expect(budget?.remainingVendorRequests).toBe(AUDIT_LIMITS.maxVendorRequests);
		expect(budget?.remainingEstimatedCostCents).toBe(AUDIT_LIMITS.maxEstimatedCostCents);
		expect(costs.length).toBeGreaterThan(0);
		expect(costs[0]?.unitsJson).toMatchObject({ logicalOperations: FREE_AUDIT_EXPECTED_ANSWERS });
		expect(costs.every((cost) => cost.estimatedCostCents === null && cost.actualCostCents === null)).toBe(true);
		expect(jobs).toHaveLength(1);
		expect(jobs[0]?.status).toBe("queued");
		expect(payments).toHaveLength(0);
		expect(events.some((event) => event.eventType === FREE_EXECUTION_AUTHORIZED_EVENT)).toBe(true);
		expect(events.some((event) => event.eventType === "payment_verified")).toBe(false);
		expect(tokenRecord?.tokenHash).not.toBe(result.accessToken);
		expect(tokenRecord?.tokenHash).toHaveLength(64);

		const detail = await redeemAccessToken(db, result.accessToken);
		expect(detail.reference).toBe(result.reference);
		expect(detail.status).toBe("queued");
		expect(detail.brand.contactEmailMasked).toContain("***@");
		expect(detail.platforms).toEqual([...FREE_AUDIT_PLATFORM_IDS]);
	});

	it("revokes access tokens without exposing the token value in storage", async () => {
		const result = await submitAudit(db, createSubmissionInput());
		await track(result.reference);

		await revokeAccessToken(db, result.accessToken);

		await expect(redeemAccessToken(db, result.accessToken)).rejects.toMatchObject({ code: "access_denied" });
	});

	it("replays the original result for a matching idempotency key", async () => {
		const input = createSubmissionInput();
		const first = await submitAudit(db, input);
		await track(first.reference);

		const replay = await submitAudit(db, input);

		expect(replay.reference).toBe(first.reference);
		expect(replay.status).toBe("queued");
		expect(replay.accessToken).not.toBe(first.accessToken);

		const matching = await db.select().from(audits).where(eq(audits.publicId, first.reference));
		expect(matching).toHaveLength(1);
	});

	it("conflicts when an idempotency key is reused with different content", async () => {
		const input = createSubmissionInput();
		const first = await submitAudit(db, input);
		await track(first.reference);

		await expect(
			submitAudit(db, {
				...input,
				brandProfile: { ...input.brandProfile, name: "A different brand" },
			}),
		).rejects.toMatchObject({ code: "idempotency_conflict" });
	});

	it("rejects duplicate intake from another key on the same day", async () => {
		const input = createSubmissionInput();
		const first = await submitAudit(db, input);
		await track(first.reference);
		const duplicateKey = randomUUID();

		await expect(submitAudit(db, { ...input, idempotencyKey: duplicateKey })).rejects.toMatchObject({
			code: "duplicate_submission",
		});

		const claims = await db
			.select()
			.from(auditSubmissionIdempotency)
			.where(eq(auditSubmissionIdempotency.idempotencyKey, duplicateKey));
		const matching = await db.select().from(audits).where(eq(audits.publicId, first.reference));
		expect(claims).toHaveLength(0);
		expect(matching).toHaveLength(1);
	});

	it("rejects an invalid contact email before claiming the key", async () => {
		const input = createSubmissionInput({
			brandDetails: {
				websiteUrl: "https://brand.example.com",
				country: "United States",
				contactEmail: "not-an-email",
			},
			brandProfile: {
				name: "Invalid Email Brand",
				category: "Software",
				description: "",
				products: [],
				services: [],
			},
		});

		await expect(submitAudit(db, input)).rejects.toMatchObject({ code: "validation_error" });

		const claims = await db
			.select()
			.from(auditSubmissionIdempotency)
			.where(eq(auditSubmissionIdempotency.idempotencyKey, input.idempotencyKey));
		expect(claims).toHaveLength(0);
	});

	it("does not claim an idempotency key when validation fails", async () => {
		const input = createSubmissionInput({
			brandDetails: {
				websiteUrl: "http://localhost/internal",
				country: "United States",
				contactEmail: "buyer@example.com",
			},
			brandProfile: {
				name: "Invalid Brand",
				category: "Software",
				description: "",
				products: [],
				services: [],
			},
		});

		await expect(submitAudit(db, input)).rejects.toMatchObject({ code: "validation_error" });

		const claims = await db
			.select()
			.from(auditSubmissionIdempotency)
			.where(eq(auditSubmissionIdempotency.idempotencyKey, input.idempotencyKey));
		expect(claims).toHaveLength(0);
	});
});
