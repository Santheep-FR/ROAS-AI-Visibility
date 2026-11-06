import type { PromptRunPlan, TargetPlan } from "@workspace/lib/run-policy";
import { targetKey } from "@workspace/lib/run-policy";
import { describe, expect, it } from "vitest";
import { lastRunsByPromptId, type PromptLastRunRow, targetColumnsFor, targetFreshness } from "@/server/admin-freshness";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-11-05T12:00:00.000Z");
const chatgpt = { model: "chatgpt", provider: "brightdata", webSearch: true };

function target(country: string | null): TargetPlan {
	return { config: chatgpt, intervalHours: 24, replication: 1, country };
}

function row(country: string | null, hoursAgo: number): PromptLastRunRow {
	return {
		promptId: "p1",
		model: chatgpt.model,
		provider: chatgpt.provider,
		webSearchEnabled: chatgpt.webSearch,
		country,
		lastRunAt: new Date(NOW - hoursAgo * HOUR),
	};
}

function freshness(targets: TargetPlan[], rows: PromptLastRunRow[]) {
	const prompt = { enabled: true, createdAt: new Date(NOW - 30 * 24 * HOUR) };
	const lastRuns = lastRunsByPromptId(rows).get("p1") ?? new Map<string, Date>();
	return targetFreshness(prompt, targets, lastRuns, NOW);
}

describe("admin freshness by country", () => {
	it("does not let a recent US run make the unscoped target fresh", () => {
		const status = freshness([target(null)], [row("US", 1)]);
		const unscoped = status[targetKey(chatgpt)];

		expect(unscoped?.lastRunAt).toBeNull();
		expect(unscoped?.isOverdue).toBe(true);
		expect(status[targetKey(chatgpt, "US")]).toBeUndefined();
	});

	it("does not let a recent unscoped run make the US target fresh", () => {
		const status = freshness([target("US")], [row(null, 1)]);
		const us = status[targetKey(chatgpt, "US")];

		expect(us?.lastRunAt).toBeNull();
		expect(us?.isOverdue).toBe(true);
		expect(status[targetKey(chatgpt)]).toBeUndefined();
	});

	it("keeps US, GB and AU freshness independent", () => {
		const status = freshness([target("US"), target("GB"), target("AU")], [row("US", 1), row("GB", 48), row("AU", 2)]);

		expect(status[targetKey(chatgpt, "US")]).toMatchObject({ isOverdue: false, lastRunAt: new Date(NOW - HOUR) });
		expect(status[targetKey(chatgpt, "GB")]?.isOverdue).toBe(true);
		expect(status[targetKey(chatgpt, "GB")]?.lastRunAt).toEqual(new Date(NOW - 48 * HOUR));
		expect(status[targetKey(chatgpt, "AU")]).toMatchObject({ isOverdue: false, lastRunAt: new Date(NOW - 2 * HOUR) });
	});

	it("uses the latest run when one country has several", () => {
		const status = freshness([target("US"), target("GB")], [row("US", 10), row("us", 2), row("GB", 1), row("US", 6)]);
		expect(status[targetKey(chatgpt, "US")]?.lastRunAt).toEqual(new Date(NOW - 2 * HOUR));
		expect(status[targetKey(chatgpt, "GB")]?.lastRunAt).toEqual(new Date(NOW - HOUR));
	});

	it("keeps an unscoped-only target on the historical key", () => {
		const status = freshness([target(null)], [row(null, 5), row(null, 1)]);
		const key = targetKey(chatgpt);

		expect(Object.keys(status)).toEqual([key]);
		expect(status[key]?.lastRunAt).toEqual(new Date(NOW - HOUR));
		expect(status[key]?.isOverdue).toBe(false);

		const columns = targetColumnsFor([{ targets: [target(null)] } as PromptRunPlan]);
		expect(columns).toEqual([{ key, label: "ChatGPT (web)" }]);
	});

	it("gives each country its own column without renaming the unscoped one", () => {
		const columns = targetColumnsFor([
			{ targets: [target(null), target("US"), target("GB"), target("AU")] } as PromptRunPlan,
		]);

		expect(columns.map((column) => column.key)).toEqual([
			targetKey(chatgpt),
			targetKey(chatgpt, "US"),
			targetKey(chatgpt, "GB"),
			targetKey(chatgpt, "AU"),
		]);
		expect(columns.map((column) => column.label)).toEqual([
			"ChatGPT (web)",
			"ChatGPT (web) · US",
			"ChatGPT (web) · GB",
			"ChatGPT (web) · AU",
		]);
	});
});
