import { z } from "zod";
import { FREE_AUDIT_PROMPT_COUNT } from "../../lib/free-audit";
import { AUDIT_LIMITS, type AuditLimits } from "../config/limits";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const listItemSchema = z.string().trim().min(1).max(200);

export function createSubmissionSchema(limits: AuditLimits) {
	return z
		.object({
			idempotencyKey: z.string().trim().regex(IDEMPOTENCY_KEY_PATTERN, "idempotencyKey must be a UUID."),
			brandDetails: z
				.object({
					websiteUrl: z.string().trim().min(1).max(2048),
					country: z.string().trim().min(1).max(100),
					contactEmail: z.string().trim().min(1).max(320),
				})
				.strict(),
			brandProfile: z
				.object({
					name: z.string().trim().min(1).max(200),
					category: z.string().trim().min(1).max(200),
					description: z.string().trim().max(2000).default(""),
					products: z.array(listItemSchema).max(20).default([]),
					services: z.array(listItemSchema).max(20).default([]),
				})
				.strict(),
			discoveryPage: z
				.object({
					url: z.string().trim().min(1).max(2048),
					finalUrl: z.string().trim().min(1).max(2048),
					title: z.string().trim().max(240).default(""),
					text: z.string().trim().max(20_000),
					fetchedAt: z.string().trim().max(64),
				})
				.strict()
				.nullable()
				.default(null),
			competitors: z
				.array(
					z.object({
						name: z.string().trim().max(200).default(""),
						websiteUrl: z.string().trim().max(2048).default(""),
					}),
				)
				.min(1, "Add at least one competitor.")
				.max(limits.maxCompetitors, `Add no more than ${limits.maxCompetitors} competitors.`),
			prompts: z
				.array(z.string().trim().min(1).max(1000))
				.length(FREE_AUDIT_PROMPT_COUNT, `Use exactly ${FREE_AUDIT_PROMPT_COUNT} prompts.`),
		})
		.strict();
}

export const submissionSchema = createSubmissionSchema(AUDIT_LIMITS);
export type SubmissionInput = z.infer<typeof submissionSchema>;

export function isValidContactEmail(value: string): boolean {
	return value.length <= 320 && EMAIL_PATTERN.test(value);
}

export function normalizeContactEmail(value: string): string {
	return value.trim().toLowerCase();
}
