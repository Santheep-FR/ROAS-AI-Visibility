import { eq } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import { auditExecutionProgress } from "../db/schema";

export type ProgressUpdate = {
	configId: string;
	jobId?: string | null;
	stage?: string;
	totalPrompts?: number;
	completedPrompts?: number;
	failedPrompts?: number;
	pendingPrompts?: number;
	platformProgressJson?: Record<string, unknown>;
	requestAttempts?: number;
	researchProgressJson?: Record<string, unknown>;
	budgetJson?: Record<string, unknown>;
	lastCheckpointKey?: string | null;
	coverage?: "complete" | "partial" | "incomplete";
	failureReason?: string | null;
	startedAt?: Date | null;
	finishedAt?: Date | null;
};

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function orDefault<T>(provided: T | undefined, existing: T | null | undefined, fallback: T): T {
	return provided ?? existing ?? fallback;
}

function preserveNull<T>(provided: T | undefined, existing: T | null | undefined): T | null {
	return provided !== undefined ? provided : (existing ?? null);
}

function recordValue(provided: Record<string, unknown> | undefined, existing: unknown): Record<string, unknown> {
	return provided !== undefined ? provided : asRecord(existing);
}

export async function updateProgress(db: AuditDb, auditId: string, input: ProgressUpdate) {
	const [existing] = await db
		.select()
		.from(auditExecutionProgress)
		.where(eq(auditExecutionProgress.auditId, auditId))
		.limit(1);

	const values = {
		auditId,
		configId: input.configId,
		jobId: preserveNull(input.jobId, existing?.jobId),
		stage: orDefault(input.stage, existing?.stage, "initializing"),
		totalPrompts: orDefault(input.totalPrompts, existing?.totalPrompts, 0),
		completedPrompts: orDefault(input.completedPrompts, existing?.completedPrompts, 0),
		failedPrompts: orDefault(input.failedPrompts, existing?.failedPrompts, 0),
		pendingPrompts: orDefault(input.pendingPrompts, existing?.pendingPrompts, 0),
		platformProgressJson: recordValue(input.platformProgressJson, existing?.platformProgressJson),
		requestAttempts: orDefault(input.requestAttempts, existing?.requestAttempts, 0),
		researchProgressJson: recordValue(input.researchProgressJson, existing?.researchProgressJson),
		budgetJson: recordValue(input.budgetJson, existing?.budgetJson),
		lastCheckpointKey: preserveNull(input.lastCheckpointKey, existing?.lastCheckpointKey),
		coverage: orDefault(input.coverage, existing?.coverage, "incomplete"),
		failureReason: preserveNull(input.failureReason, existing?.failureReason),
		startedAt: preserveNull(input.startedAt, existing?.startedAt),
		finishedAt: preserveNull(input.finishedAt, existing?.finishedAt),
	};

	const [progress] = await db
		.insert(auditExecutionProgress)
		.values(values)
		.onConflictDoUpdate({
			target: auditExecutionProgress.auditId,
			set: values,
		})
		.returning();
	return progress;
}

export async function getProgress(db: AuditDb, auditId: string) {
	const [progress] = await db
		.select()
		.from(auditExecutionProgress)
		.where(eq(auditExecutionProgress.auditId, auditId))
		.limit(1);
	return progress ?? null;
}

export function isProgressStale(updatedAt: Date, now = new Date(), staleMs = 60_000): boolean {
	return now.getTime() - updatedAt.getTime() > staleMs;
}
