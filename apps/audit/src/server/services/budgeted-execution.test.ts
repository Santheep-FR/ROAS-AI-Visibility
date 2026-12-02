import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditDb } from "../db/client";
import { type ProviderOutcome, ProviderRequestError } from "../providers/types";
import * as budget from "./budget";
import {
	runBudgetedProviderAttempt,
	runBudgetedProviderTrigger,
	settleBudgetedProviderTrigger,
} from "./budgeted-execution";
import { BudgetExhaustedError, ReservationConflictError, SettlementError } from "./errors";

vi.mock("./budget", () => ({
	reserveBudget: vi.fn(),
	consumeReservation: vi.fn(),
	hasValidSettlement: vi.fn(),
}));

const db = {} as AuditDb;

const input = {
	auditId: "audit-1",
	configId: "config-1",
	jobId: "job-1",
	logicalOperationKey: "answer:chatgpt:1:1",
	operationType: "answer" as const,
	provider: "chatgpt",
	httpAttemptNumber: 1,
};

function outcome(status: ProviderOutcome["status"] = "succeeded"): ProviderOutcome {
	const now = new Date();
	return {
		status,
		executionSource: "test:provider",
		responseText: status === "succeeded" ? "answer" : null,
		citationUrls: [],
		usage: { totalTokens: 1 },
		model: "test-model",
		retryable: false,
		providerMetadata: {},
		startedAt: now,
		finishedAt: now,
	};
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("budgeted provider attempts", () => {
	it("does not call the provider when the reservation fails", async () => {
		vi.mocked(budget.reserveBudget).mockRejectedValue(new BudgetExhaustedError());
		const execute = vi.fn();

		await expect(runBudgetedProviderAttempt(db, input, execute)).rejects.toBeInstanceOf(BudgetExhaustedError);
		expect(execute).not.toHaveBeenCalled();
		expect(budget.consumeReservation).not.toHaveBeenCalled();
	});

	it("reserves before execution and consumes the reservation afterward", async () => {
		const order: string[] = [];
		vi.mocked(budget.reserveBudget).mockImplementation(async () => {
			order.push("reserve");
			return { id: "reservation-1" } as Awaited<ReturnType<typeof budget.reserveBudget>>;
		});
		vi.mocked(budget.consumeReservation).mockImplementation(async () => {
			order.push("consume");
			return {} as Awaited<ReturnType<typeof budget.consumeReservation>>;
		});

		const result = await runBudgetedProviderAttempt(db, input, async () => {
			order.push("execute");
			return outcome();
		});

		expect(result.status).toBe("succeeded");
		expect(order).toEqual(["reserve", "execute", "consume"]);
		expect(budget.consumeReservation).toHaveBeenCalledWith(
			db,
			"reservation-1",
			expect.objectContaining({ success: true }),
		);
	});

	it("records failed usage when a provider request fails", async () => {
		vi.mocked(budget.reserveBudget).mockResolvedValue({ id: "reservation-2" } as Awaited<
			ReturnType<typeof budget.reserveBudget>
		>);
		vi.mocked(budget.consumeReservation).mockResolvedValue({} as Awaited<ReturnType<typeof budget.consumeReservation>>);

		await expect(
			runBudgetedProviderAttempt(db, input, async () => {
				throw new ProviderRequestError("rate_limit", "Retry later.", true, 429);
			}),
		).rejects.toBeInstanceOf(ProviderRequestError);

		expect(budget.consumeReservation).toHaveBeenCalledWith(
			db,
			"reservation-2",
			expect.objectContaining({ success: false, errorCode: "rate_limit", httpStatus: 429 }),
		);
	});

	it("does not reserve or execute after cancellation", async () => {
		const controller = new AbortController();
		controller.abort();
		const execute = vi.fn();

		await expect(
			runBudgetedProviderAttempt(db, { ...input, signal: controller.signal }, execute),
		).rejects.toBeInstanceOf(BudgetExhaustedError);
		expect(budget.reserveBudget).not.toHaveBeenCalled();
		expect(execute).not.toHaveBeenCalled();
	});
});

describe("budgeted staged provider triggers", () => {
	const trigger = {
		snapshotId: "sd_test",
		startedAt: new Date("2026-01-01T00:00:00.000Z"),
		finishedAt: new Date("2026-01-01T00:00:01.000Z"),
	};

	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(budget.hasValidSettlement).mockResolvedValue(true);
		vi.mocked(budget.consumeReservation).mockResolvedValue({} as Awaited<ReturnType<typeof budget.consumeReservation>>);
	});

	it("reserves before the trigger and leaves settlement to the collection phase", async () => {
		const order: string[] = [];
		vi.mocked(budget.reserveBudget).mockImplementation(async () => {
			order.push("reserve");
			return { id: "reservation-3" } as Awaited<ReturnType<typeof budget.reserveBudget>>;
		});

		const result = await runBudgetedProviderTrigger(db, input, async () => {
			order.push("trigger");
			return trigger;
		});

		expect(result).toEqual({ reservationId: "reservation-3", trigger });
		expect(order).toEqual(["reserve", "trigger"]);
		expect(budget.consumeReservation).not.toHaveBeenCalled();
	});

	it("settles a trigger once and treats a conflict as an already-settled attempt", async () => {
		vi.mocked(budget.consumeReservation)
			.mockResolvedValueOnce({} as Awaited<ReturnType<typeof budget.consumeReservation>>)
			.mockRejectedValueOnce(new ReservationConflictError("already_consumed"));

		const usage = {
			success: true,
			vendorRequestId: "sd_test",
			startedAt: trigger.startedAt,
			finishedAt: trigger.finishedAt,
			actualCostCents: null,
		};

		await expect(settleBudgetedProviderTrigger(db, "reservation-4", usage)).resolves.toEqual({
			applied: true,
			alreadySettled: false,
		});
		await expect(settleBudgetedProviderTrigger(db, "reservation-4", usage)).resolves.toEqual({
			applied: false,
			alreadySettled: true,
		});
		expect(budget.consumeReservation).toHaveBeenCalledTimes(2);
		expect(budget.hasValidSettlement).toHaveBeenCalledWith(db, "reservation-4");
	});

	it("rejects a consumed reservation that has no complete usage settlement", async () => {
		vi.mocked(budget.consumeReservation).mockRejectedValue(new ReservationConflictError("already_consumed"));
		vi.mocked(budget.hasValidSettlement).mockResolvedValue(false);

		await expect(
			settleBudgetedProviderTrigger(db, "reservation-invalid", {
				success: true,
				deliveredRecords: 1,
				actualCostCents: null,
			}),
		).rejects.toBeInstanceOf(SettlementError);
	});

	it("records failed usage when the trigger itself fails", async () => {
		vi.mocked(budget.reserveBudget).mockResolvedValue({ id: "reservation-5" } as Awaited<
			ReturnType<typeof budget.reserveBudget>
		>);
		vi.mocked(budget.consumeReservation).mockResolvedValue({} as Awaited<ReturnType<typeof budget.consumeReservation>>);

		await expect(
			runBudgetedProviderTrigger(db, input, async () => {
				throw new ProviderRequestError("rate_limit", "Retry later.", true, 429);
			}),
		).rejects.toBeInstanceOf(ProviderRequestError);

		expect(budget.consumeReservation).toHaveBeenCalledWith(
			db,
			"reservation-5",
			expect.objectContaining({ success: false, errorCode: "rate_limit", httpStatus: 429 }),
		);
	});
});
