import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditDb } from "../db/client";
import type { ExecutionDependencies, ExecutionResult } from "./execution";
import type { ClaimedJob } from "./execution-jobs";
import { runWorkerLoop } from "./worker-loop";

const db = {} as AuditDb;
const result: ExecutionResult = { coverage: "complete", succeeded: 1, failed: 0 };
const now = new Date("2026-01-01T00:00:00.000Z");

function claim(id = "job-1"): ClaimedJob {
	return {
		job: { id, auditId: "audit-1" } as ClaimedJob["job"],
		leaseToken: `token-${id}`,
	};
}

describe("runWorkerLoop", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("sleeps while idle and stops when the signal aborts", async () => {
		const controller = new AbortController();
		const recoverReservations = vi.fn(async () => ({ released: 0, retained: 0, plansReleased: 0 }));
		const claimNextJob = vi.fn(async () => null);
		let sleeps = 0;
		const sleep = vi.fn(async () => {
			sleeps += 1;
			if (sleeps === 2) controller.abort();
		});
		const executeJob = vi.fn(async () => result);

		await runWorkerLoop(db, {
			signal: controller.signal,
			workerId: "worker-1",
			pollIntervalMs: 25,
			now: () => now,
			recoverReservations,
			claimNextJob,
			executeJob,
			sleep,
		});

		expect(recoverReservations).toHaveBeenCalledTimes(2);
		expect(recoverReservations).toHaveBeenCalledWith(db, now);
		expect(claimNextJob).toHaveBeenCalledTimes(2);
		expect(claimNextJob).toHaveBeenCalledWith(db, "worker-1", now);
		expect(sleep).toHaveBeenCalledTimes(2);
		expect(sleep).toHaveBeenCalledWith(25, controller.signal);
		expect(executeJob).not.toHaveBeenCalled();
	});

	it("executes a claimed job with a combined signal and sends heartbeats", async () => {
		const controller = new AbortController();
		const job = claim();
		const heartbeatJob = vi.fn(async () => true);
		const sleep = vi.fn(async () => controller.abort());
		let claims = 0;
		const claimNextJob = vi.fn(async () => {
			claims += 1;
			return claims === 1 ? job : null;
		});
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let started!: () => void;
		const startedGate = new Promise<void>((resolve) => {
			started = resolve;
		});
		let jobSignal: AbortSignal | undefined;
		const executeJob = vi.fn(async (_db: AuditDb, _claim: ClaimedJob, dependencies: ExecutionDependencies) => {
			jobSignal = dependencies.signal;
			started();
			await gate;
			return result;
		});

		const recoverReservations = vi.fn(async () => ({}));
		const running = runWorkerLoop(db, {
			signal: controller.signal,
			heartbeatIntervalMs: 10,
			now: () => now,
			recoverReservations,
			claimNextJob,
			heartbeatJob,
			executeJob,
			sleep,
		});
		await startedGate;
		await vi.advanceTimersByTimeAsync(10);

		expect(heartbeatJob).toHaveBeenCalledTimes(1);
		expect(heartbeatJob).toHaveBeenCalledWith(db, job.job.id, job.leaseToken, now);
		expect(jobSignal).toBeDefined();
		expect(jobSignal).not.toBe(controller.signal);
		expect(jobSignal?.aborted).toBe(false);

		release();
		await running;
		expect(executeJob).toHaveBeenCalledTimes(1);
	});

	it("aborts the job signal when a heartbeat fails", async () => {
		const controller = new AbortController();
		const job = claim();
		const heartbeatJob = vi.fn(async () => false);
		const onError = vi.fn();
		const sleep = vi.fn(async () => controller.abort());
		let claims = 0;
		const claimNextJob = vi.fn(async () => {
			claims += 1;
			return claims === 1 ? job : null;
		});
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let started!: () => void;
		const startedGate = new Promise<void>((resolve) => {
			started = resolve;
		});
		let jobSignal: AbortSignal | undefined;
		const executeJob = vi.fn(async (_db: AuditDb, _claim: ClaimedJob, dependencies: ExecutionDependencies) => {
			jobSignal = dependencies.signal;
			started();
			await gate;
			return result;
		});

		const recoverReservations = vi.fn(async () => ({}));
		const running = runWorkerLoop(db, {
			signal: controller.signal,
			heartbeatIntervalMs: 10,
			now: () => now,
			recoverReservations,
			claimNextJob,
			heartbeatJob,
			executeJob,
			sleep,
			onError,
		});
		await startedGate;
		await vi.advanceTimersByTimeAsync(10);

		expect(jobSignal?.aborted).toBe(true);
		expect(controller.signal.aborted).toBe(false);
		expect(onError).toHaveBeenCalledWith(expect.any(Error));

		release();
		await running;
	});

	it("reports execution errors and keeps claiming jobs", async () => {
		const controller = new AbortController();
		const job = claim();
		const onError = vi.fn();
		let claims = 0;
		const claimNextJob = vi.fn(async () => {
			claims += 1;
			return claims <= 2 ? job : null;
		});
		const executeJob = vi.fn(async () => {
			if (claims === 1) throw new Error("boom");
			return result;
		});
		const heartbeatJob = vi.fn(async () => true);
		const recoverReservations = vi.fn(async () => ({}));
		const sleep = vi.fn(async () => controller.abort());

		await runWorkerLoop(db, {
			signal: controller.signal,
			heartbeatIntervalMs: 10_000,
			now: () => now,
			recoverReservations,
			claimNextJob,
			heartbeatJob,
			executeJob,
			sleep,
			onError,
		});

		expect(executeJob).toHaveBeenCalledTimes(2);
		expect(onError).toHaveBeenCalledTimes(1);
		expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "boom" }));
	});

	it("does not claim another job after cancellation during execution", async () => {
		const controller = new AbortController();
		const job = claim();
		const claimNextJob = vi.fn(async () => job);
		const executeJob = vi.fn(async () => {
			controller.abort();
			return result;
		});
		const heartbeatJob = vi.fn(async () => true);
		const recoverReservations = vi.fn(async () => ({}));
		const sleep = vi.fn(async () => {});

		await runWorkerLoop(db, {
			signal: controller.signal,
			heartbeatIntervalMs: 10_000,
			recoverReservations,
			claimNextJob,
			heartbeatJob,
			executeJob,
			sleep,
		});

		expect(executeJob).toHaveBeenCalledTimes(1);
		expect(claimNextJob).toHaveBeenCalledTimes(1);
		expect(sleep).not.toHaveBeenCalled();
	});
});
