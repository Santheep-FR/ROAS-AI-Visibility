import { AUDIT_LIMITS } from "../config/limits";
import type { AuditDb } from "../db/client";
import type { ExecutionDependencies } from "./execution";
import {
	type ClaimedJob,
	claimNextJob as defaultClaimNextJob,
	heartbeatJob as defaultHeartbeatJob,
} from "./execution-jobs";
import { executeClaimedAuditJob as defaultExecuteJob } from "./job-dispatch";
import { recoverExpiredReservations as defaultRecoverReservations } from "./reservation-recovery";

export type WorkerLoopDependencies = {
	claimNextJob: (db: AuditDb, workerId: string, now: Date) => Promise<ClaimedJob | null>;
	heartbeatJob: (db: AuditDb, jobId: string, leaseToken: string, now: Date) => Promise<boolean>;
	executeJob: (db: AuditDb, claim: ClaimedJob, dependencies: ExecutionDependencies) => Promise<unknown>;
	recoverReservations: (db: AuditDb, now: Date) => Promise<unknown>;
	sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export type WorkerLoopOptions = Partial<WorkerLoopDependencies> & {
	workerId?: string;
	signal?: AbortSignal;
	pollIntervalMs?: number;
	heartbeatIntervalMs?: number;
	now?: () => Date;
	onError?: (error: unknown) => void;
};

export type ProcessClaimedJobOptions = {
	signal?: AbortSignal;
	heartbeatIntervalMs?: number;
	now?: () => Date;
	onError?: (error: unknown) => void;
	heartbeatJob: WorkerLoopDependencies["heartbeatJob"];
	executeJob: WorkerLoopDependencies["executeJob"];
};

type WorkerLoopContext = {
	db: AuditDb;
	signal?: AbortSignal;
	workerId: string;
	pollIntervalMs: number;
	heartbeatIntervalMs?: number;
	now: () => Date;
	onError: (error: unknown) => void;
	dependencies: WorkerLoopDependencies;
};

async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) return;
	await new Promise<void>((resolve) => {
		let onAbort: () => void;
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function defaultOnError(error: unknown): void {
	console.error("[audit-worker] job failed", error);
}

export async function processClaimedJob(
	db: AuditDb,
	claim: ClaimedJob,
	options: ProcessClaimedJobOptions,
): Promise<void> {
	const { signal, onError } = options;
	const now = options.now ?? (() => new Date());
	const heartbeatIntervalMs = Math.max(1, options.heartbeatIntervalMs ?? AUDIT_LIMITS.workerHeartbeatMs);
	const jobController = new AbortController();
	let active = true;

	const forwardAbort = () => jobController.abort();
	if (signal?.aborted) jobController.abort();
	else signal?.addEventListener("abort", forwardAbort, { once: true });

	const reportHeartbeatFailure = (error: unknown) => {
		if (!active) return;
		jobController.abort();
		onError?.(error);
	};

	const timer = setInterval(() => {
		void (async () => {
			if (!active || jobController.signal.aborted) return;
			try {
				const alive = await options.heartbeatJob(db, claim.job.id, claim.leaseToken, now());
				if (!alive) reportHeartbeatFailure(new Error(`Heartbeat failed for job ${claim.job.id}.`));
			} catch (error) {
				reportHeartbeatFailure(error);
			}
		})();
	}, heartbeatIntervalMs);

	try {
		await options.executeJob(db, claim, { signal: jobController.signal });
	} catch (error) {
		if (!signal?.aborted) onError?.(error);
	} finally {
		active = false;
		clearInterval(timer);
		signal?.removeEventListener("abort", forwardAbort);
	}
}

async function runWorkerIteration(context: WorkerLoopContext): Promise<void> {
	const { db, signal, workerId, pollIntervalMs, heartbeatIntervalMs, now, onError, dependencies } = context;
	try {
		await dependencies.recoverReservations(db, now());
		if (signal?.aborted) return;
		const claim = await dependencies.claimNextJob(db, workerId, now());
		if (!claim) {
			await dependencies.sleep(pollIntervalMs, signal);
			return;
		}
		await processClaimedJob(db, claim, {
			signal,
			heartbeatIntervalMs,
			now,
			onError,
			heartbeatJob: dependencies.heartbeatJob,
			executeJob: dependencies.executeJob,
		});
	} catch (error) {
		if (signal?.aborted) return;
		onError(error);
		await dependencies.sleep(pollIntervalMs, signal);
	}
}

export async function runWorkerLoop(db: AuditDb, options: WorkerLoopOptions = {}): Promise<void> {
	const { signal, onError = defaultOnError } = options;
	const context: WorkerLoopContext = {
		db,
		signal,
		workerId: options.workerId ?? `audit-worker:${process.pid}`,
		pollIntervalMs: options.pollIntervalMs ?? AUDIT_LIMITS.workerPollIntervalMs,
		heartbeatIntervalMs: options.heartbeatIntervalMs,
		now: options.now ?? (() => new Date()),
		onError,
		dependencies: {
			claimNextJob: options.claimNextJob ?? defaultClaimNextJob,
			heartbeatJob: options.heartbeatJob ?? defaultHeartbeatJob,
			executeJob: options.executeJob ?? defaultExecuteJob,
			recoverReservations: options.recoverReservations ?? defaultRecoverReservations,
			sleep: options.sleep ?? sleepWithSignal,
		},
	};

	while (!signal?.aborted) {
		await runWorkerIteration(context);
	}
}
