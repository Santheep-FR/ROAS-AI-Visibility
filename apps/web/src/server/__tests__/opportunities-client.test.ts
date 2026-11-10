/**
 * Clients must read a stored Opportunities report and must never start a new
 * generation. Members keep the existing generate path.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	reader: { kind: "client" as "client" | "member", clientId: "client-1", userId: "user-1" },
	calls: [] as Array<{ brandId: string; generate?: boolean }>,
	handler: null as null | ((args: { data: { brandId: string; timezone?: string; country?: string; market?: string } }) => Promise<unknown>),
}));

vi.mock("@tanstack/react-start", () => ({
	createServerFn: () => ({
		validator: () => ({
			handler: (fn: typeof state.handler) => {
				state.handler = fn;
				return fn;
			},
		}),
	}),
}));

vi.mock("@/server/brand-reader.server", () => ({
	requireBrandReader: async () =>
		state.reader.kind === "client"
			? { kind: "client", clientId: state.reader.clientId }
			: { kind: "member", userId: state.reader.userId },
}));

vi.mock("@/server/country-filter", () => ({
	resolveRequestedLocation: async () => null,
}));

vi.mock("@workspace/lib/markets", () => ({
	marketById: () => undefined,
}));

vi.mock("@/server/opportunities", () => ({
	resolveOpportunities: async (
		brandId: string,
		_tz: string,
		_country: unknown,
		_market: unknown,
		options?: { generate?: boolean },
	) => {
		state.calls.push({ brandId, generate: options?.generate });
		return {
			report: options?.generate === false ? null : { summary: "fresh" },
			reason: options?.generate === false ? "not-generated" : null,
			generatedFor: null,
			lastEvaluatedAt: null,
			model: null,
		};
	},
}));

await import("@/server/opportunities-fn");

beforeEach(() => {
	state.reader = { kind: "client", clientId: "client-1", userId: "user-1" };
	state.calls = [];
});

describe("getOpportunitiesFn", () => {
	it("does not generate a report for a client", async () => {
		const result = await state.handler!({ data: { brandId: "default", timezone: "UTC" } });
		expect(state.calls).toEqual([{ brandId: "default", generate: false }]);
		expect(result).toMatchObject({ reason: "not-generated", report: null });
	});

	it("still allows a member to generate", async () => {
		state.reader = { kind: "member", clientId: "client-1", userId: "user-1" };
		const result = await state.handler!({ data: { brandId: "default", timezone: "UTC" } });
		expect(state.calls).toEqual([{ brandId: "default", generate: true }]);
		expect(result).toMatchObject({ reason: null, report: { summary: "fresh" } });
	});
});
