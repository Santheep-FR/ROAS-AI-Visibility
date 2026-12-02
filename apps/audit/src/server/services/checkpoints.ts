import { and, eq } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import { auditExecutionCheckpoints } from "../db/schema";

export type CheckpointInput = {
	auditId: string;
	configId: string;
	jobId?: string | null;
	checkpointKey: string;
	stage: string;
	status: "success" | "failure" | "skipped";
	attemptCount: number;
	payloadJson?: Record<string, unknown>;
};

export async function getCheckpoint(db: AuditDb, auditId: string, checkpointKey: string) {
	const [checkpoint] = await db
		.select()
		.from(auditExecutionCheckpoints)
		.where(
			and(eq(auditExecutionCheckpoints.auditId, auditId), eq(auditExecutionCheckpoints.checkpointKey, checkpointKey)),
		)
		.limit(1);
	return checkpoint;
}

export async function hasSuccessfulCheckpoint(db: AuditDb, auditId: string, checkpointKey: string): Promise<boolean> {
	const checkpoint = await getCheckpoint(db, auditId, checkpointKey);
	return checkpoint?.status === "success";
}

export async function saveCheckpoint(db: AuditDb, input: CheckpointInput) {
	const [checkpoint] = await db
		.insert(auditExecutionCheckpoints)
		.values({
			auditId: input.auditId,
			configId: input.configId,
			jobId: input.jobId ?? null,
			checkpointKey: input.checkpointKey,
			stage: input.stage,
			status: input.status,
			attemptCount: input.attemptCount,
			payloadJson: input.payloadJson ?? {},
		})
		.onConflictDoUpdate({
			target: [auditExecutionCheckpoints.auditId, auditExecutionCheckpoints.checkpointKey],
			set: {
				status: input.status,
				attemptCount: input.attemptCount,
				payloadJson: input.payloadJson ?? {},
				updatedAt: new Date(),
			},
		})
		.returning();
	return checkpoint;
}
