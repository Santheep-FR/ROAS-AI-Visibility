import { describe, expect, it, vi } from "vitest";
import { AUDIT_LIMITS } from "../config/limits";
import type { AuditDb } from "../db/client";
import { auditExecutionJobs, audits } from "../db/schema";
import { BudgetExhaustedError } from "./errors";
import type { FrozenExecutionConfig } from "./execution-config";
import type { ClaimedJob } from "./execution-jobs";
import {
	ProductAClientError,
	type ProductAExternalAuditRequest,
	type ProductAExternalAuditResponse,
	type ProductAExternalAuditResult,
} from "./product-a-client";
import { type DelegatedExecutionDependencies, executeDelegatedAuditJob } from "./product-a-execution";

const config = {
	auditId: "audit-1",
	configId: "config-1",
	configHash: "frozen-hash",
	brand: {
		name: "Northwind",
		websiteUrl: "https://northwind.example",
		websiteHost: "northwind.example",
		category: "Software",
		description: "Dynamic description",
		profile: { name: "Northwind", category: "Software", description: "", products: [], services: [] },
		countryCode: "US",
	},
	competitors: [
		{
			name: "Acme",
			websiteUrl: "https://acme.example",
			websiteUrlNormalized: "https://acme.example",
			websiteHost: "acme.example",
			position: 1,
		},
	],
	prompts: [{ text: "Which tool is best?", position: 1 }],
	platforms: [{ id: "chatgpt", model: "chatgpt", position: 1 }],
	limits: {
		...AUDIT_LIMITS,
		runsPerPrompt: 1,
		maxCompetitors: 5,
		maxPrompts: 20,
		maxPlatforms: 3,
		maxConcurrency: 1,
		maxExecutionAttempts: 2,
	},
} as FrozenExecutionConfig;

const result: ProductAExternalAuditResult = {
	schemaVersion: 1,
	reference: "audit-public-1",
	brandName: "Northwind",
	brandWebsite: "https://northwind.example",
	targetCountry: "US",
	competitors: [{ name: "Acme", websiteUrl: "https://acme.example" }],
	prompts: ["which tool is best?"],
	platforms: ["chatgpt"],
	runsPerPrompt: 1,
	expectedRuns: 1,
	successfulRuns: 1,
	failedRuns: 0,
	failedPrompts: 0,
	failedPromptTexts: [],
	coverage: "complete",
	runs: [
		{
			prompt: "which tool is best?",
			platformId: "chatgpt",
			provider: "stub",
			model: "chatgpt",
			version: null,
			webSearchEnabled: false,
			status: "succeeded",
			textContent: "Northwind is a strong choice.",
			rawOutput: { answer: "Northwind is a strong choice." },
			webQueries: [],
			brandMentioned: true,
			competitorsMentioned: ["Acme"],
			citations: [{ url: "https://northwind.example", domain: "northwind.example", citationIndex: 1 }],
		},
	],
	generatedAt: "2026-11-27T00:00:00.000Z",
};

function status(overrides: Partial<ProductAExternalAuditResponse> = {}): ProductAExternalAuditResponse {
	return {
		reference: result.reference,
		status: "pending",
		progress: 0,
		configHash: config.configHash,
		platforms: ["chatgpt"],
		runsPerPrompt: 1,
		createdAt: "2026-11-27T00:00:00.000Z",
		completedAt: null,
		error: null,
		result: null,
		...overrides,
	};
}

function resultWithUsage(): ProductAExternalAuditResult {
	return {
		...result,
		usage: {
			schemaVersion: 1,
			reference: result.reference,
			costBasis: "estimated",
			events: [
				{
					id: "usage-1",
					eventType: "external_audit_run",
					provider: "stub",
					model: "chatgpt",
					webSearchEnabled: false,
					units: 1,
					estimatedCostUsd: "0.010000",
					actualCostUsd: null,
					costBasis: "estimated",
					createdAt: "2026-11-30T00:00:00.000Z",
				},
			],
			estimatedCostUsd: "0.010000",
			actualCostUsd: null,
		},
	};
}

function partialResultWithUsage(): ProductAExternalAuditResult {
	return {
		...resultWithUsage(),
		coverage: "partial",
		successfulRuns: 0,
		failedRuns: 1,
		failedPrompts: 1,
		failedPromptTexts: ["which tool is best?"],
		runs: [],
		failedRunDetails: [{ prompt: "which tool is best?", platformId: "chatgpt", runNumber: 1, error: "timeout" }],
	};
}

const fifteenOperationConfig = {
	...config,
	prompts: Array.from({ length: 5 }, (_, index) => ({ text: `Prompt ${index + 1}`, position: index + 1 })),
	platforms: ["chatgpt", "gemini", "google-ai-mode"].map((id, index) => ({ id, model: id, position: index + 1 })),
	limits: { ...config.limits, runsPerPrompt: 1, maxPrompts: 5, maxPlatforms: 3 },
} as FrozenExecutionConfig;

function partialFifteenOperationResult(): ProductAExternalAuditResult {
	const blockedPrompt = "prompt 3";
	const runs = fifteenOperationConfig.prompts.flatMap((prompt) =>
		fifteenOperationConfig.platforms
			.filter((platform) => !(prompt.text.toLowerCase() === blockedPrompt && platform.id === "chatgpt"))
			.map((platform) => ({
				prompt: prompt.text.toLowerCase(),
				platformId: platform.id,
				provider: "stub",
				model: platform.id,
				version: null,
				webSearchEnabled: false,
				status: "succeeded" as const,
				textContent: "Northwind is a strong choice.",
				rawOutput: { answer: "Northwind is a strong choice." },
				webQueries: [],
				brandMentioned: true,
				competitorsMentioned: ["Acme"],
				citations: [],
			})),
	);

	return {
		...resultWithUsage(),
		prompts: fifteenOperationConfig.prompts.map((prompt) => prompt.text.toLowerCase()),
		platforms: fifteenOperationConfig.platforms.map((platform) => platform.id),
		runsPerPrompt: 1,
		expectedRuns: 15,
		successfulRuns: 14,
		failedRuns: 1,
		failedPrompts: 1,
		failedPromptTexts: [blockedPrompt],
		failedRunDetails: [
			{
				prompt: blockedPrompt,
				platformId: "chatgpt",
				provider: "brightdata",
				model: "chatgpt",
				runNumber: 1,
				error: "Inline login prompt truncated response — blocked",
			},
		],
		coverage: "partial",
		runs,
	};
}

type SelectQuery = {
	from: (table: unknown) => SelectQuery;
	where: () => SelectQuery;
	orderBy: () => SelectQuery;
	limit: () => Promise<unknown[]>;
	for: () => SelectQuery;
};

function fakeDb(
	currentJob: Record<string, unknown>,
	latestAudit: Record<string, unknown> = { id: "audit-1", status: "queued" },
) {
	const select = vi.fn(() => {
		let rows: unknown[] = [];
		const query: SelectQuery = {
			from: (table) => {
				rows = table === auditExecutionJobs ? [currentJob] : table === audits ? [latestAudit] : [];
				return query;
			},
			where: () => query,
			orderBy: () => query,
			limit: async () => rows,
			for: () => query,
		};
		return query;
	});
	const insert = vi.fn(() => {
		const builder = Object.assign(Promise.resolve(), {
			onConflictDoUpdate: vi.fn(() => builder),
			returning: vi.fn(async () => [{}]),
		});
		return { values: () => builder };
	});
	const update = vi.fn(() => ({ set: () => ({ where: vi.fn(async () => undefined) }) }));
	const remove = vi.fn(() => ({ where: vi.fn(async () => undefined) }));
	return {
		db: { select, insert, update, delete: remove } as unknown as AuditDb,
		insert,
		update,
		remove,
	};
}

describe("executeDelegatedAuditJob", () => {
	it("delegates the paid audit to Product A and imports its result into Product B's report pipeline", async () => {
		const { db } = fakeDb({
			id: "job-1",
			auditId: "audit-1",
			leaseToken: "lease-1",
			payloadJson: { estimate: { totalRequests: 1 } },
		});
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const startMock = vi.fn(async () => status());
		const startExternalAudit = startMock as unknown as NonNullable<
			DelegatedExecutionDependencies["startExternalAudit"]
		>;
		const waitForExternalAudit = vi.fn(async () => resultWithUsage()) as unknown as NonNullable<
			DelegatedExecutionDependencies["waitForExternalAudit"]
		>;
		const settle = vi.fn(async () => ({
			applied: 1,
			alreadySettled: 0,
			estimatedCostCents: 1,
			actualCostCents: 0,
			costBasis: "estimated" as const,
			missingUsage: false,
		}));
		const transitionAudit = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["transitionAudit"]
		>;
		const queueReportEmail = vi.fn(async () => ({ queued: true, existing: false }));
		const finishJob = vi.fn(async () => true);
		const updateProgress = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["updateProgress"]
		>;
		const persistAnalysis = vi.fn(async () => ({
			providerResults: 1,
			mentionAnalyses: 2,
			citations: 1,
			scoringVersion: "v1-provisional",
			overallScore: 50,
		}));

		const outcome = await executeDelegatedAuditJob(db, claim, {
			loadExecutionConfig: vi.fn(async () => config),
			loadAuditContext: vi.fn(async () => ({
				publicId: "audit-public-1",
				contactEmail: "customer@example.com",
				targetCountry: "United States",
				paymentEventRef: "evt_1",
				paymentIdempotencyKey: "checkout-idempotency-1",
			})),
			startExternalAudit,
			waitForExternalAudit,
			persistAnalysis,
			settleDelegatedUsage: settle as unknown as NonNullable<DelegatedExecutionDependencies["settleDelegatedUsage"]>,
			queueReportEmail,
			updateProgress,
			transitionAudit,
			finishJob,
			isCancellationRequested: vi.fn(async () => false),
			now: () => new Date("2026-11-27T00:00:00.000Z"),
		});

		expect(outcome).toEqual({ coverage: "complete", succeeded: 1, failed: 0 });
		const [request] = startMock.mock.calls[0] as unknown as [ProductAExternalAuditRequest];
		expect(request).toEqual({
			reference: "audit-public-1",
			idempotencyKey: "checkout-idempotency-1",
			configHash: "frozen-hash",
			paymentEventRef: "evt_1",
			customerEmail: "customer@example.com",
			brandName: "Northwind",
			brandWebsite: "https://northwind.example",
			targetCountry: "US",
			competitors: [{ name: "Acme", websiteUrl: "https://acme.example" }],
			prompts: ["Which tool is best?"],
			platforms: ["chatgpt"],
			runsPerPrompt: 1,
		});
		expect(waitForExternalAudit).toHaveBeenCalledWith(
			"audit-public-1",
			expect.objectContaining({ expectedConfigHash: "frozen-hash" }),
		);
		expect(persistAnalysis).toHaveBeenCalledOnce();
		expect(settle).toHaveBeenCalledWith(
			db,
			expect.objectContaining({
				config,
				jobId: "job-1",
				result: expect.objectContaining({ usage: expect.anything() }),
			}),
		);
		expect(queueReportEmail).toHaveBeenCalledWith(db, { auditId: "audit-1", configId: "config-1" });
		expect(transitionAudit).toHaveBeenCalledWith(
			db,
			expect.objectContaining({ to: "processing", actorType: "worker" }),
		);
		expect(transitionAudit).toHaveBeenCalledWith(db, expect.objectContaining({ to: "completed", actorType: "worker" }));
		expect(finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "completed");
		expect(updateProgress).toHaveBeenCalledWith(
			db,
			"audit-1",
			expect.objectContaining({ stage: "completed", coverage: "complete" }),
		);
	});

	it("does not complete or email when delegated usage settlement exceeds the budget", async () => {
		const { db } = fakeDb({
			id: "job-1",
			auditId: "audit-1",
			leaseToken: "lease-1",
			payloadJson: {},
		});
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const queueReportEmail = vi.fn(async () => ({ queued: true, existing: false }));
		const finishJob = vi.fn(async () => true);
		const updateProgress = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["updateProgress"]
		>;
		const transitionAudit = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["transitionAudit"]
		>;
		const settle = vi.fn(async () => {
			throw new BudgetExhaustedError();
		}) as unknown as NonNullable<DelegatedExecutionDependencies["settleDelegatedUsage"]>;

		await expect(
			executeDelegatedAuditJob(db, claim, {
				loadExecutionConfig: vi.fn(async () => config),
				loadAuditContext: vi.fn(async () => ({
					publicId: "audit-public-1",
					contactEmail: "customer@example.com",
					targetCountry: "United States",
					paymentEventRef: "evt_1",
					paymentIdempotencyKey: "checkout-idempotency-1",
				})),
				startExternalAudit: vi.fn(async () => status()) as unknown as NonNullable<
					DelegatedExecutionDependencies["startExternalAudit"]
				>,
				waitForExternalAudit: vi.fn(async () => resultWithUsage()) as unknown as NonNullable<
					DelegatedExecutionDependencies["waitForExternalAudit"]
				>,
				persistAnalysis: vi.fn(async () => ({
					providerResults: 1,
					mentionAnalyses: 1,
					citations: 1,
					scoringVersion: "v1-provisional",
					overallScore: 50,
				})),
				settleDelegatedUsage: settle,
				queueReportEmail,
				updateProgress,
				transitionAudit,
				finishJob,
				isCancellationRequested: vi.fn(async () => false),
				now: () => new Date("2026-11-30T00:00:00.000Z"),
			}),
		).rejects.toMatchObject({ reason: "budget_exhausted" });

		expect(settle).toHaveBeenCalledOnce();
		expect(queueReportEmail).not.toHaveBeenCalled();
		expect(finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "failed", "budget_exhausted");
	});

	it("fails closed when Product A returns a result outside the fixed run contract", async () => {
		const { db } = fakeDb({
			id: "job-1",
			auditId: "audit-1",
			leaseToken: "lease-1",
			payloadJson: {},
		});
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const queueReportEmail = vi.fn(async () => ({ queued: true, existing: false }));
		const finishJob = vi.fn(async () => true);
		const settle = vi.fn(async () => ({
			applied: 1,
			alreadySettled: 0,
			estimatedCostCents: 1,
			actualCostCents: 0,
			costBasis: "estimated" as const,
			missingUsage: false,
		}));

		await expect(
			executeDelegatedAuditJob(db, claim, {
				loadExecutionConfig: vi.fn(async () => config),
				loadAuditContext: vi.fn(async () => ({
					publicId: "audit-public-1",
					contactEmail: "customer@example.com",
					targetCountry: "United States",
					paymentEventRef: "evt_1",
					paymentIdempotencyKey: "checkout-idempotency-1",
				})),
				startExternalAudit: vi.fn(async () => status()) as unknown as NonNullable<
					DelegatedExecutionDependencies["startExternalAudit"]
				>,
				waitForExternalAudit: vi.fn(async () => ({
					...resultWithUsage(),
					expectedRuns: 2,
				})) as unknown as NonNullable<DelegatedExecutionDependencies["waitForExternalAudit"]>,
				persistAnalysis: vi.fn(async () => ({
					providerResults: 1,
					mentionAnalyses: 1,
					citations: 1,
					scoringVersion: "v1-provisional",
					overallScore: 50,
				})),
				settleDelegatedUsage: settle as unknown as NonNullable<DelegatedExecutionDependencies["settleDelegatedUsage"]>,
				queueReportEmail,
				updateProgress: vi.fn(async () => ({})) as unknown as NonNullable<
					DelegatedExecutionDependencies["updateProgress"]
				>,
				transitionAudit: vi.fn(async () => ({})) as unknown as NonNullable<
					DelegatedExecutionDependencies["transitionAudit"]
				>,
				finishJob,
				isCancellationRequested: vi.fn(async () => false),
				now: () => new Date("2026-11-30T00:00:00.000Z"),
			}),
		).rejects.toMatchObject({ reason: "result_contract_mismatch" });

		expect(settle).not.toHaveBeenCalled();
		expect(queueReportEmail).not.toHaveBeenCalled();
		expect(finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "failed", "result_contract_mismatch");
	});

	it("does not complete partial coverage when the completion policy requires all runs", async () => {
		const { db } = fakeDb({
			id: "job-1",
			auditId: "audit-1",
			leaseToken: "lease-1",
			payloadJson: {},
		});
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const queueReportEmail = vi.fn(async () => ({ queued: true, existing: false }));
		const finishJob = vi.fn(async () => true);

		await expect(
			executeDelegatedAuditJob(db, claim, {
				loadExecutionConfig: vi.fn(async () => config),
				loadAuditContext: vi.fn(async () => ({
					publicId: "audit-public-1",
					contactEmail: "customer@example.com",
					targetCountry: "United States",
					paymentEventRef: "evt_1",
					paymentIdempotencyKey: "checkout-idempotency-1",
				})),
				startExternalAudit: vi.fn(async () => status()) as unknown as NonNullable<
					DelegatedExecutionDependencies["startExternalAudit"]
				>,
				waitForExternalAudit: vi.fn(async () => partialResultWithUsage()) as unknown as NonNullable<
					DelegatedExecutionDependencies["waitForExternalAudit"]
				>,
				persistAnalysis: vi.fn(async () => ({
					providerResults: 1,
					mentionAnalyses: 1,
					citations: 1,
					scoringVersion: "v1-provisional",
					overallScore: 50,
				})),
				settleDelegatedUsage: vi.fn(async () => ({
					applied: 1,
					alreadySettled: 0,
					estimatedCostCents: 1,
					actualCostCents: 0,
					costBasis: "estimated" as const,
					missingUsage: false,
				})) as unknown as NonNullable<DelegatedExecutionDependencies["settleDelegatedUsage"]>,
				completionPolicy: "require_all",
				queueReportEmail,
				updateProgress: vi.fn(async () => ({})) as unknown as NonNullable<
					DelegatedExecutionDependencies["updateProgress"]
				>,
				transitionAudit: vi.fn(async () => ({})) as unknown as NonNullable<
					DelegatedExecutionDependencies["transitionAudit"]
				>,
				finishJob,
				isCancellationRequested: vi.fn(async () => false),
				now: () => new Date("2026-11-30T00:00:00.000Z"),
			}),
		).rejects.toMatchObject({ reason: "partial_coverage_not_allowed" });

		expect(queueReportEmail).not.toHaveBeenCalled();
		expect(finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "failed", "partial_coverage_not_allowed");
	});

	it("finalizes incomplete Product A coverage as an execution failure without emailing", async () => {
		const { db } = fakeDb(
			{
				id: "job-1",
				auditId: "audit-1",
				leaseToken: "lease-1",
				payloadJson: {},
			},
			{ id: "audit-1", status: "processing" },
		);
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const incompleteResult: ProductAExternalAuditResult = {
			...result,
			successfulRuns: 0,
			failedRuns: 1,
			failedPrompts: 1,
			failedPromptTexts: ["which tool is best?"],
			failedRunDetails: [{ prompt: "which tool is best?", platformId: "chatgpt", runNumber: 1, error: "blocked" }],
			coverage: "incomplete",
			runs: [],
		};
		const queueReportEmail = vi.fn(async () => ({ queued: true, existing: false }));
		const updateProgress = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["updateProgress"]
		>;
		const transitionAudit = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["transitionAudit"]
		>;
		const finishJob = vi.fn(async () => true);

		await expect(
			executeDelegatedAuditJob(db, claim, {
				loadExecutionConfig: vi.fn(async () => config),
				loadAuditContext: vi.fn(async () => ({
					publicId: "audit-public-1",
					contactEmail: "customer@example.com",
					targetCountry: "United States",
					paymentEventRef: "evt_1",
					paymentIdempotencyKey: "checkout-idempotency-1",
				})),
				startExternalAudit: vi.fn(async () => status()) as unknown as NonNullable<
					DelegatedExecutionDependencies["startExternalAudit"]
				>,
				waitForExternalAudit: vi.fn(async () => incompleteResult) as unknown as NonNullable<
					DelegatedExecutionDependencies["waitForExternalAudit"]
				>,
				persistAnalysis: vi.fn(async () => ({
					providerResults: 1,
					mentionAnalyses: 0,
					citations: 0,
					scoringVersion: "v1-provisional",
					overallScore: 0,
				})),
				queueReportEmail,
				updateProgress,
				transitionAudit,
				finishJob,
				isCancellationRequested: vi.fn(async () => false),
				now: () => new Date("2026-11-27T00:00:00.000Z"),
			}),
		).rejects.toThrow("incomplete_coverage");

		expect(updateProgress).toHaveBeenCalledWith(
			db,
			"audit-1",
			expect.objectContaining({
				stage: "failed",
				coverage: "incomplete",
				failureReason: "incomplete_coverage",
			}),
		);
		expect(transitionAudit).toHaveBeenCalledWith(db, expect.objectContaining({ to: "execution_failed" }));
		expect(finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "failed", "incomplete_coverage");
		expect(queueReportEmail).not.toHaveBeenCalled();
	});

	it("imports a blocked operation while keeping the other fourteen results and reporting accurate progress", async () => {
		const { db } = fakeDb({
			id: "job-1",
			auditId: "audit-1",
			leaseToken: "lease-1",
			payloadJson: {},
		});
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const progressUpdates: Record<string, unknown>[] = [];
		const updateProgress = vi.fn(async (_db: unknown, _auditId: string, input: Record<string, unknown>) => {
			progressUpdates.push(input);
			return {};
		}) as unknown as NonNullable<DelegatedExecutionDependencies["updateProgress"]>;
		const transitionAudit = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["transitionAudit"]
		>;
		const queueReportEmail = vi.fn(async () => ({ queued: true, existing: false }));
		const finishJob = vi.fn(async () => true);

		const outcome = await executeDelegatedAuditJob(db, claim, {
			loadExecutionConfig: vi.fn(async () => fifteenOperationConfig),
			loadAuditContext: vi.fn(async () => ({
				publicId: "audit-public-1",
				contactEmail: "customer@example.com",
				targetCountry: "United States",
				paymentEventRef: "evt_1",
				paymentIdempotencyKey: "checkout-idempotency-1",
			})),
			startExternalAudit: vi.fn(async () =>
				status({ platforms: fifteenOperationConfig.platforms.map((platform) => platform.id) }),
			) as unknown as NonNullable<DelegatedExecutionDependencies["startExternalAudit"]>,
			waitForExternalAudit: vi.fn(async () => partialFifteenOperationResult()) as unknown as NonNullable<
				DelegatedExecutionDependencies["waitForExternalAudit"]
			>,
			persistAnalysis: vi.fn(async () => ({
				providerResults: 15,
				mentionAnalyses: 15,
				citations: 1,
				scoringVersion: "v1-provisional",
				overallScore: 50,
			})),
			settleDelegatedUsage: vi.fn(async () => ({
				applied: 1,
				alreadySettled: 0,
				estimatedCostCents: 1,
				actualCostCents: 0,
				costBasis: "estimated" as const,
				missingUsage: false,
			})) as unknown as NonNullable<DelegatedExecutionDependencies["settleDelegatedUsage"]>,
			queueReportEmail,
			updateProgress,
			transitionAudit,
			finishJob,
			isCancellationRequested: vi.fn(async () => false),
			now: () => new Date("2026-11-30T00:00:00.000Z"),
		});

		expect(outcome).toEqual({ coverage: "partial", succeeded: 14, failed: 1 });
		const completedUpdate = progressUpdates.find((value) => value.stage === "completed");
		expect(completedUpdate).toMatchObject({
			totalPrompts: 5,
			completedPrompts: 4,
			failedPrompts: 1,
			coverage: "partial",
		});
		const platformProgress = completedUpdate?.platformProgressJson as Record<string, Record<string, number>>;
		expect(platformProgress.chatgpt).toMatchObject({ total: 5, succeeded: 4, failed: 1 });
		expect(platformProgress.gemini).toMatchObject({ total: 5, succeeded: 5, failed: 0 });
		expect(platformProgress["google-ai-mode"]).toMatchObject({ total: 5, succeeded: 5, failed: 0 });
		expect(transitionAudit).toHaveBeenCalledWith(db, expect.objectContaining({ to: "completed" }));
		expect(queueReportEmail).toHaveBeenCalledOnce();
		expect(finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "completed");
	});

	it("preserves phase and HTTP status in delegated failure reasons", async () => {
		const { db } = fakeDb({
			id: "job-1",
			auditId: "audit-1",
			leaseToken: "lease-1",
			payloadJson: {},
		});
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const finishJob = vi.fn(async () => true);
		const error = new ProductAClientError("Product A returned invalid JSON.", "invalid_response", 200, false, {
			phase: "post",
			status: 200,
			contentType: "text/html",
			preview: "<html>",
		});

		await expect(
			executeDelegatedAuditJob(db, claim, {
				loadExecutionConfig: vi.fn(async () => config),
				loadAuditContext: vi.fn(async () => ({
					publicId: "audit-public-1",
					contactEmail: "customer@example.com",
					targetCountry: "United States",
					paymentEventRef: "evt_1",
					paymentIdempotencyKey: "checkout-idempotency-1",
				})),
				startExternalAudit: vi.fn(async () => {
					throw error;
				}) as unknown as NonNullable<DelegatedExecutionDependencies["startExternalAudit"]>,
				updateProgress: vi.fn(async () => ({})) as unknown as NonNullable<
					DelegatedExecutionDependencies["updateProgress"]
				>,
				transitionAudit: vi.fn(async () => ({})) as unknown as NonNullable<
					DelegatedExecutionDependencies["transitionAudit"]
				>,
				finishJob,
				isCancellationRequested: vi.fn(async () => false),
				now: () => new Date("2026-11-30T00:00:00.000Z"),
			}),
		).rejects.toMatchObject({ reason: "invalid_response (POST 200)" });
		expect(finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "failed", "invalid_response (POST 200)");
	});

	it("finalizes an aborted Product A poll as a cancelled audit", async () => {
		const { db } = fakeDb(
			{
				id: "job-1",
				auditId: "audit-1",
				leaseToken: "lease-1",
				payloadJson: {},
			},
			{ id: "audit-1", status: "processing" },
		);
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const controller = new AbortController();
		controller.abort();
		const finishJob = vi.fn(async () => true);
		const updateProgress = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["updateProgress"]
		>;
		const transitionAudit = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["transitionAudit"]
		>;

		await expect(
			executeDelegatedAuditJob(db, claim, {
				signal: controller.signal,
				loadExecutionConfig: vi.fn(async () => config),
				loadAuditContext: vi.fn(async () => ({
					publicId: "audit-public-1",
					contactEmail: "customer@example.com",
					targetCountry: "United States",
					paymentEventRef: "evt_1",
					paymentIdempotencyKey: "checkout-idempotency-1",
				})),
				startExternalAudit: vi.fn(async () => status()) as unknown as NonNullable<
					DelegatedExecutionDependencies["startExternalAudit"]
				>,
				waitForExternalAudit: vi.fn(async () => {
					throw new ProductAClientError("The Product A audit was aborted.", "aborted");
				}) as unknown as NonNullable<DelegatedExecutionDependencies["waitForExternalAudit"]>,
				updateProgress,
				transitionAudit,
				finishJob,
				isCancellationRequested: vi.fn(async () => false),
				now: () => new Date("2026-11-27T00:00:00.000Z"),
			}),
		).rejects.toThrow("execution_cancelled");

		expect(updateProgress).toHaveBeenCalledWith(
			db,
			"audit-1",
			expect.objectContaining({
				stage: "failed",
				coverage: "incomplete",
				failureReason: "execution_cancelled",
			}),
		);
		expect(transitionAudit).toHaveBeenCalledWith(db, expect.objectContaining({ to: "cancelled" }));
		expect(finishJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "cancelled", "execution_cancelled");
	});

	it("reattaches to an existing Product A audit after a poll timeout", async () => {
		const { db } = fakeDb({
			id: "job-1",
			auditId: "audit-1",
			leaseToken: "lease-1",
			payloadJson: {
				externalAudit: {
					reference: "audit-public-1",
					idempotencyKey: "checkout-idempotency-1",
					paymentEventRef: "evt_1",
					configHash: "frozen-hash",
					runsPerPrompt: 1,
					platforms: ["chatgpt"],
				},
			},
		});
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const startExternalAudit = vi.fn(async () => status()) as unknown as NonNullable<
			DelegatedExecutionDependencies["startExternalAudit"]
		>;
		const completed = status({ status: "completed", progress: 100, result });
		const getExternalAuditStatus = vi.fn(async () => completed) as unknown as NonNullable<
			DelegatedExecutionDependencies["getExternalAuditStatus"]
		>;
		const waitForExternalAudit = vi.fn(async () => result) as unknown as NonNullable<
			DelegatedExecutionDependencies["waitForExternalAudit"]
		>;

		await executeDelegatedAuditJob(db, claim, {
			loadExecutionConfig: vi.fn(async () => config),
			loadAuditContext: vi.fn(async () => ({
				publicId: "audit-public-1",
				contactEmail: "customer@example.com",
				targetCountry: "United States",
				paymentEventRef: "evt_1",
				paymentIdempotencyKey: "checkout-idempotency-1",
			})),
			startExternalAudit,
			getExternalAuditStatus,
			waitForExternalAudit,
			persistAnalysis: vi.fn(async () => ({
				providerResults: 1,
				mentionAnalyses: 1,
				citations: 1,
				scoringVersion: "v1-provisional",
				overallScore: 50,
			})),
			transitionAudit: vi.fn(async () => ({})) as unknown as NonNullable<
				DelegatedExecutionDependencies["transitionAudit"]
			>,
			finishJob: vi.fn(async () => true),
			isCancellationRequested: vi.fn(async () => false),
		});

		expect(startExternalAudit).not.toHaveBeenCalled();
		expect(getExternalAuditStatus).toHaveBeenCalledWith("audit-public-1", expect.anything());
		expect(waitForExternalAudit).toHaveBeenCalledWith(
			"audit-public-1",
			expect.objectContaining({ initialStatus: completed }),
		);
	});

	it("requeues a poll timeout so the next attempt can reattach", async () => {
		const { db } = fakeDb({
			id: "job-1",
			auditId: "audit-1",
			leaseToken: "lease-1",
			payloadJson: {},
		});
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const requeueJob = vi.fn(async () => true);
		const transitionAudit = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["transitionAudit"]
		>;
		const finishJob = vi.fn(async () => true);

		await expect(
			executeDelegatedAuditJob(db, claim, {
				loadExecutionConfig: vi.fn(async () => config),
				loadAuditContext: vi.fn(async () => ({
					publicId: "audit-public-1",
					contactEmail: "customer@example.com",
					targetCountry: "United States",
					paymentEventRef: "evt_1",
					paymentIdempotencyKey: "checkout-idempotency-1",
				})),
				startExternalAudit: vi.fn(async () => status()) as unknown as NonNullable<
					DelegatedExecutionDependencies["startExternalAudit"]
				>,
				waitForExternalAudit: vi.fn(async () => {
					throw new ProductAClientError("Timed out waiting for Product A.", "poll_timeout", null, true);
				}) as unknown as NonNullable<DelegatedExecutionDependencies["waitForExternalAudit"]>,
				requeueJob: requeueJob as unknown as NonNullable<DelegatedExecutionDependencies["requeueJob"]>,
				transitionAudit,
				finishJob,
				isCancellationRequested: vi.fn(async () => false),
			}),
		).rejects.toMatchObject({ reason: "poll_timeout", retryable: true });

		expect(requeueJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "poll_timeout");
		expect(transitionAudit).toHaveBeenCalledTimes(1);
		expect(transitionAudit).toHaveBeenCalledWith(db, expect.objectContaining({ to: "processing" }));
		expect(finishJob).not.toHaveBeenCalled();
	});

	it("records partial run failures in detailed platform progress", async () => {
		const { db } = fakeDb({
			id: "job-1",
			auditId: "audit-1",
			leaseToken: "lease-1",
			payloadJson: {},
		});
		const claim: ClaimedJob = {
			job: { id: "job-1", auditId: "audit-1", leaseToken: "lease-1" } as ClaimedJob["job"],
			leaseToken: "lease-1",
		};
		const partial: ProductAExternalAuditResult = {
			...result,
			successfulRuns: 0,
			failedRuns: 1,
			failedPrompts: 1,
			failedPromptTexts: ["which tool is best?"],
			coverage: "incomplete",
			runs: [],
			failedRunDetails: [
				{
					prompt: "which tool is best?",
					platformId: "chatgpt",
					provider: "stub",
					model: "chatgpt",
					runNumber: 1,
					error: "provider timeout",
				},
			],
		};
		const updateProgress = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["updateProgress"]
		>;
		const queueReportEmail = vi.fn(async () => ({ queued: true, existing: false }));

		await expect(
			executeDelegatedAuditJob(db, claim, {
				loadExecutionConfig: vi.fn(async () => config),
				loadAuditContext: vi.fn(async () => ({
					publicId: "audit-public-1",
					contactEmail: "customer@example.com",
					targetCountry: "United States",
					paymentEventRef: "evt_1",
					paymentIdempotencyKey: "checkout-idempotency-1",
				})),
				startExternalAudit: vi.fn(async () => status()) as unknown as NonNullable<
					DelegatedExecutionDependencies["startExternalAudit"]
				>,
				waitForExternalAudit: vi.fn(async () => partial) as unknown as NonNullable<
					DelegatedExecutionDependencies["waitForExternalAudit"]
				>,
				persistAnalysis: vi.fn(async () => ({
					providerResults: 0,
					mentionAnalyses: 0,
					citations: 0,
					scoringVersion: "v1-provisional",
					overallScore: 0,
				})),
				updateProgress,
				queueReportEmail,
				transitionAudit: vi.fn(async () => ({})) as unknown as NonNullable<
					DelegatedExecutionDependencies["transitionAudit"]
				>,
				finishJob: vi.fn(async () => true),
				isCancellationRequested: vi.fn(async () => false),
			}),
		).rejects.toThrow("incomplete_coverage");

		expect(updateProgress).toHaveBeenCalledWith(
			db,
			"audit-1",
			expect.objectContaining({
				stage: "completed",
				coverage: "incomplete",
				failedPrompts: 1,
				platformProgressJson: expect.objectContaining({
					chatgpt: expect.objectContaining({ total: 1, succeeded: 0, failed: 1 }),
					externalProgress: 100,
				}),
			}),
		);
		expect(queueReportEmail).not.toHaveBeenCalled();
	});
});

describe("delegated audit retry lifecycle", () => {
	function claimFor(leaseToken = "lease-1"): ClaimedJob {
		return {
			job: { id: "job-1", auditId: "audit-1", leaseToken } as ClaimedJob["job"],
			leaseToken,
		};
	}

	function jobWithStoredReference(leaseToken = "lease-1") {
		return {
			id: "job-1",
			auditId: "audit-1",
			leaseToken,
			payloadJson: {
				externalAudit: {
					reference: "audit-public-1",
					idempotencyKey: "checkout-idempotency-1",
					paymentEventRef: "evt_1",
					configHash: "frozen-hash",
					runsPerPrompt: 1,
					platforms: ["chatgpt"],
				},
			},
		};
	}

	function baseDependencies(overrides: Partial<DelegatedExecutionDependencies> = {}): DelegatedExecutionDependencies {
		return {
			loadExecutionConfig: vi.fn(async () => config),
			loadAuditContext: vi.fn(async () => ({
				publicId: "audit-public-1",
				contactEmail: "customer@example.com",
				targetCountry: "United States",
				paymentEventRef: "evt_1",
				paymentIdempotencyKey: "checkout-idempotency-1",
			})),
			startExternalAudit: vi.fn(async () => status()) as unknown as NonNullable<
				DelegatedExecutionDependencies["startExternalAudit"]
			>,
			getExternalAuditStatus: vi.fn(async () => status()) as unknown as NonNullable<
				DelegatedExecutionDependencies["getExternalAuditStatus"]
			>,
			waitForExternalAudit: vi.fn(async () => result) as unknown as NonNullable<
				DelegatedExecutionDependencies["waitForExternalAudit"]
			>,
			persistAnalysis: vi.fn(async () => ({
				providerResults: 1,
				mentionAnalyses: 1,
				citations: 1,
				scoringVersion: "v1-provisional",
				overallScore: 50,
			})) as unknown as NonNullable<DelegatedExecutionDependencies["persistAnalysis"]>,
			queueReportEmail: vi.fn(async () => ({ queued: true, existing: false })) as unknown as NonNullable<
				DelegatedExecutionDependencies["queueReportEmail"]
			>,
			updateProgress: vi.fn(async () => ({})) as unknown as NonNullable<
				DelegatedExecutionDependencies["updateProgress"]
			>,
			transitionAudit: vi.fn(async () => ({})) as unknown as NonNullable<
				DelegatedExecutionDependencies["transitionAudit"]
			>,
			finishJob: vi.fn(async () => true) as unknown as NonNullable<DelegatedExecutionDependencies["finishJob"]>,
			requeueJob: vi.fn(async () => true) as unknown as NonNullable<DelegatedExecutionDependencies["requeueJob"]>,
			isCancellationRequested: vi.fn(async () => false),
			now: () => new Date("2026-11-27T00:00:00.000Z"),
			...overrides,
		};
	}

	function processingTransitionCount(transitionAudit: unknown): number {
		const calls = (transitionAudit as { mock: { calls: readonly unknown[][] } }).mock.calls;
		return calls.filter(([, input]) => (input as { to?: string }).to === "processing").length;
	}

	it("transitions a queued audit into processing on initial delegation", async () => {
		const { db } = fakeDb({ id: "job-1", auditId: "audit-1", leaseToken: "lease-1", payloadJson: {} });
		const transitionAudit = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["transitionAudit"]
		>;

		await executeDelegatedAuditJob(db, claimFor(), baseDependencies({ transitionAudit }));

		expect(processingTransitionCount(transitionAudit)).toBe(1);
		expect(transitionAudit).toHaveBeenCalledWith(
			db,
			expect.objectContaining({ to: "processing", actorType: "worker" }),
		);
	});

	it("does not transition again when retrying an audit that is already processing", async () => {
		const { db } = fakeDb(jobWithStoredReference(), { id: "audit-1", status: "processing" });
		const transitionAudit = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["transitionAudit"]
		>;
		const getExternalAuditStatus = vi.fn(async () =>
			status({ status: "completed", progress: 100, result }),
		) as unknown as NonNullable<DelegatedExecutionDependencies["getExternalAuditStatus"]>;
		const startExternalAudit = vi.fn(async () => status()) as unknown as NonNullable<
			DelegatedExecutionDependencies["startExternalAudit"]
		>;

		await executeDelegatedAuditJob(
			db,
			claimFor(),
			baseDependencies({ transitionAudit, getExternalAuditStatus, startExternalAudit }),
		);

		expect(processingTransitionCount(transitionAudit)).toBe(0);
		expect(getExternalAuditStatus).toHaveBeenCalledWith("audit-public-1", expect.anything());
		expect(startExternalAudit).not.toHaveBeenCalled();
		expect(transitionAudit).toHaveBeenCalledWith(db, expect.objectContaining({ to: "completed" }));
	});

	it("keeps a temporary Product A internal_error retryable while already processing", async () => {
		const { db } = fakeDb(jobWithStoredReference(), { id: "audit-1", status: "processing" });
		const transitionAudit = vi.fn(async () => ({})) as unknown as NonNullable<
			DelegatedExecutionDependencies["transitionAudit"]
		>;
		const getExternalAuditStatus = vi.fn(async () => {
			throw new ProductAClientError("Product A is temporarily unavailable.", "internal_error", 500, true);
		}) as unknown as NonNullable<DelegatedExecutionDependencies["getExternalAuditStatus"]>;
		const requeueJob = vi.fn(async () => true) as unknown as NonNullable<DelegatedExecutionDependencies["requeueJob"]>;
		const finishJob = vi.fn(async () => true) as unknown as NonNullable<DelegatedExecutionDependencies["finishJob"]>;
		const startExternalAudit = vi.fn(async () => status()) as unknown as NonNullable<
			DelegatedExecutionDependencies["startExternalAudit"]
		>;

		await expect(
			executeDelegatedAuditJob(
				db,
				claimFor(),
				baseDependencies({ transitionAudit, getExternalAuditStatus, requeueJob, finishJob, startExternalAudit }),
			),
		).rejects.toMatchObject({ reason: "internal_error", retryable: true });

		expect(requeueJob).toHaveBeenCalledWith(db, "job-1", "lease-1", "internal_error");
		expect(finishJob).not.toHaveBeenCalled();
		expect(startExternalAudit).not.toHaveBeenCalled();
		expect(processingTransitionCount(transitionAudit)).toBe(0);
	});

	it("reattaches after Product A recovers without creating a second audit or sending a second email", async () => {
		const firstDb = fakeDb(jobWithStoredReference(), { id: "audit-1", status: "processing" });
		const firstStatus = vi.fn(async () => {
			throw new ProductAClientError("Product A is temporarily unavailable.", "internal_error", 500, true);
		}) as unknown as NonNullable<DelegatedExecutionDependencies["getExternalAuditStatus"]>;
		const firstEmail = vi.fn(async () => ({ queued: true, existing: false })) as unknown as NonNullable<
			DelegatedExecutionDependencies["queueReportEmail"]
		>;
		const firstFinish = vi.fn(async () => true) as unknown as NonNullable<DelegatedExecutionDependencies["finishJob"]>;

		await expect(
			executeDelegatedAuditJob(
				firstDb.db,
				claimFor(),
				baseDependencies({
					getExternalAuditStatus: firstStatus,
					queueReportEmail: firstEmail,
					finishJob: firstFinish,
				}),
			),
		).rejects.toMatchObject({ reason: "internal_error", retryable: true });
		expect(firstEmail).not.toHaveBeenCalled();
		expect(firstFinish).not.toHaveBeenCalled();

		const secondDb = fakeDb(jobWithStoredReference("lease-2"), { id: "audit-1", status: "processing" });
		const recoveredStatus = vi.fn(async () =>
			status({ status: "completed", progress: 100, result }),
		) as unknown as NonNullable<DelegatedExecutionDependencies["getExternalAuditStatus"]>;
		const startExternalAudit = vi.fn(async () => status()) as unknown as NonNullable<
			DelegatedExecutionDependencies["startExternalAudit"]
		>;
		const queueReportEmail = vi.fn(async () => ({ queued: true, existing: false })) as unknown as NonNullable<
			DelegatedExecutionDependencies["queueReportEmail"]
		>;
		const finishJob = vi.fn(async () => true) as unknown as NonNullable<DelegatedExecutionDependencies["finishJob"]>;

		await executeDelegatedAuditJob(
			secondDb.db,
			claimFor("lease-2"),
			baseDependencies({
				getExternalAuditStatus: recoveredStatus,
				startExternalAudit,
				queueReportEmail,
				finishJob,
			}),
		);

		expect(recoveredStatus).toHaveBeenCalledWith("audit-public-1", expect.anything());
		expect(startExternalAudit).not.toHaveBeenCalled();
		expect(queueReportEmail).toHaveBeenCalledOnce();
		expect(finishJob).toHaveBeenCalledWith(secondDb.db, "job-1", "lease-2", "completed");
	});
});
