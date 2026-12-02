import "./config/env-file";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AUDIT_LIMITS } from "./config/limits";
import { getProductAApiConfig } from "./config/product-a";
import { type AuditDb, getAuditDb } from "./db/client";
import { runWorkerLoop, type WorkerLoopOptions } from "./services/worker-loop";

export type StartWorkerOptions = Omit<Partial<WorkerLoopOptions>, "signal"> & {
	db?: AuditDb;
	signal?: AbortSignal;
	shutdownGraceMs?: number;
};

function isMainModule(): boolean {
	if (import.meta.main) return true;
	const entry = process.argv[1];
	if (!entry) return false;
	try {
		return fileURLToPath(import.meta.url) === resolve(entry);
	} catch {
		return false;
	}
}

async function closeAuditDb(db: AuditDb): Promise<void> {
	await db.$client?.end?.();
}

export async function startWorker(options: StartWorkerOptions = {}): Promise<void> {
	getProductAApiConfig();
	const controller = new AbortController();
	const db = options.db ?? getAuditDb();
	const graceMs = options.shutdownGraceMs ?? AUDIT_LIMITS.workerShutdownGraceMs;
	const externalSignal = options.signal;

	const onProcessSignal = () => controller.abort();
	const onExternalAbort = () => controller.abort();
	process.once("SIGINT", onProcessSignal);
	process.once("SIGTERM", onProcessSignal);
	if (externalSignal?.aborted) controller.abort();
	else externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

	let graceTimer: ReturnType<typeof setTimeout> | undefined;
	const armGraceTimer = () => {
		if (!isMainModule()) return;
		graceTimer = setTimeout(() => {
			console.error(`Audit worker exceeded the ${graceMs}ms shutdown grace period.`);
			process.exit(1);
		}, graceMs);
	};
	controller.signal.addEventListener("abort", armGraceTimer, { once: true });
	if (controller.signal.aborted) armGraceTimer();

	const loopOptions: WorkerLoopOptions = {
		signal: controller.signal,
		workerId: options.workerId,
		pollIntervalMs: options.pollIntervalMs,
		heartbeatIntervalMs: options.heartbeatIntervalMs,
		sleep: options.sleep,
		claimNextJob: options.claimNextJob,
		heartbeatJob: options.heartbeatJob,
		executeJob: options.executeJob,
		recoverReservations: options.recoverReservations,
		now: options.now,
		onError: options.onError,
	};

	try {
		await runWorkerLoop(db, loopOptions);
	} finally {
		controller.signal.removeEventListener("abort", armGraceTimer);
		externalSignal?.removeEventListener("abort", onExternalAbort);
		process.removeListener("SIGINT", onProcessSignal);
		process.removeListener("SIGTERM", onProcessSignal);
		if (graceTimer) clearTimeout(graceTimer);
		await closeAuditDb(db);
	}
}

async function main(): Promise<void> {
	try {
		await startWorker();
		console.log("Audit worker stopped");
		process.exit(0);
	} catch (error) {
		console.error("Audit worker failed", error);
		process.exit(1);
	}
}

if (isMainModule()) void main();
