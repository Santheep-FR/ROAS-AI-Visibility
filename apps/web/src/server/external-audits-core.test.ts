import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/lib/db/db", () => ({ db: {} }));
vi.mock("@/lib/job-scheduler", () => ({ sendExternalAuditJob: vi.fn(async () => true) }));

import {
	assertSameAudit,
	externalAuditBody,
	projectExternalAudit,
	summarizeExternalAuditUsage,
} from "./external-audits-core";

const input = externalAuditBody.parse({
	reference: "audit-1",
	idempotencyKey: "payment-1",
	configHash: "hash-1",
	paymentEventRef: "evt_1",
	customerEmail: "customer@example.com",
	brandName: "Northwind",
	brandWebsite: "https://northwind.example",
	targetCountry: "US",
	competitors: [{ name: "Acme", websiteUrl: "https://acme.example" }],
	prompts: ["Which tool is best?"],
	platforms: ["chatgpt", "gemini"],
	runsPerPrompt: 1,
});

const existing = {
	externalRef: input.reference,
	idempotencyKey: input.idempotencyKey,
	configHash: input.configHash,
	paymentEventRef: input.paymentEventRef,
	customerEmail: input.customerEmail,
	brandName: input.brandName,
	brandWebsite: input.brandWebsite,
	targetCountry: "US",
	competitors: input.competitors,
	prompts: input.prompts,
	platforms: input.platforms,
	runsPerPrompt: input.runsPerPrompt,
};

describe("external audit request consistency", () => {
	it("compares platforms and runs-per-prompt for idempotent retries", () => {
		expect(() => assertSameAudit(existing as never, input)).not.toThrow();
		expect(() => assertSameAudit({ ...existing, platforms: ["gemini"] } as never, input)).toThrow(
			/different configuration/,
		);
		expect(() => assertSameAudit({ ...existing, runsPerPrompt: 5 } as never, input)).toThrow(/different configuration/);
	});

	it("accepts name-only competitors sent by Product B", () => {
		const parsed = externalAuditBody.parse({
			...input,
			competitors: [{ name: "Acme", websiteUrl: "" }],
		});

		expect(parsed.competitors).toEqual([{ name: "Acme", websiteUrl: "" }]);
		expect(() => assertSameAudit({ ...existing, competitors: parsed.competitors } as never, parsed)).not.toThrow();
	});

	it("projects platforms and runs-per-prompt in GET status responses", () => {
		const projection = projectExternalAudit({
			externalRef: existing.externalRef,
			status: "processing",
			progress: 40,
			configHash: existing.configHash,
			platforms: existing.platforms ?? [],
			runsPerPrompt: existing.runsPerPrompt,
			createdAt: new Date("2026-11-27T00:00:00.000Z"),
			completedAt: null,
			errorMessage: null,
			resultJson: null,
		});

		expect(projection).toMatchObject({
			platforms: ["chatgpt", "gemini"],
			runsPerPrompt: 1,
			progress: 40,
		});
	});
});

describe("external audit usage projection", () => {
	it("summarizes recorded provider usage as estimates and keeps provider detail", () => {
		const summary = summarizeExternalAuditUsage("audit-1", [
			{
				id: "usage-1",
				eventType: "external_audit_run",
				provider: "stub",
				model: "chatgpt",
				webSearchEnabled: false,
				units: 2,
				estimatedCostUsd: "0.010000",
				createdAt: new Date("2026-11-30T00:00:00.000Z"),
			},
			{
				id: "usage-2",
				eventType: "external_audit_run_failed",
				provider: "stub",
				model: "gemini",
				webSearchEnabled: true,
				units: 1,
				estimatedCostUsd: "0.005000",
				createdAt: new Date("2026-11-30T00:00:01.000Z"),
			},
			{
				id: "usage-3",
				eventType: "unrelated_event",
				provider: "stub",
				model: "chatgpt",
				webSearchEnabled: false,
				units: 9,
				estimatedCostUsd: "9.000000",
				createdAt: new Date("2026-11-30T00:00:02.000Z"),
			},
		]);

		expect(summary).toMatchObject({
			schemaVersion: 1,
			reference: "audit-1",
			costBasis: "estimated",
			estimatedCostUsd: "0.015000",
			actualCostUsd: null,
		});
		expect(summary.events).toHaveLength(2);
		expect(summary.events[0]).toMatchObject({ id: "usage-1", provider: "stub", model: "chatgpt", units: 2 });
		expect(summary.events[1]).toMatchObject({
			id: "usage-2",
			eventType: "external_audit_run_failed",
			model: "gemini",
		});
		expect(summary.events.every((event) => event.costBasis === "estimated" && event.actualCostUsd === null)).toBe(true);
	});

	it("attaches usage only to a result for the same reference", () => {
		const usage = summarizeExternalAuditUsage("audit-1", []);
		const audit = {
			externalRef: "audit-1",
			status: "completed" as const,
			progress: 100,
			configHash: "hash-1",
			platforms: ["chatgpt"],
			runsPerPrompt: 1,
			createdAt: new Date("2026-11-27T00:00:00.000Z"),
			completedAt: new Date("2026-11-27T00:01:00.000Z"),
			errorMessage: null,
			resultJson: { schemaVersion: 1, reference: "audit-1", runs: [] },
		};

		expect(projectExternalAudit(audit, usage).result).toMatchObject({ usage });
		expect(
			projectExternalAudit({ ...audit, resultJson: { schemaVersion: 1, reference: "another-audit" } }, usage).result,
		).toEqual({ schemaVersion: 1, reference: "another-audit" });
	});
});
