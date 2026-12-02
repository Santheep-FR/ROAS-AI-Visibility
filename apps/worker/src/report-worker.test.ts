import type { ModelConfig } from "@workspace/config/scrape-targets";
import { getProvider } from "@workspace/lib/providers";
import { extractRun } from "@workspace/lib/text-extraction";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@workspace/lib/db/db", () => ({ db: {} }));
vi.mock("@workspace/lib/onboarding", () => ({ analyzeBrand: vi.fn() }));
vi.mock("./mention-judge/analyze", () => ({ mentionAnalyzer: vi.fn() }));
vi.mock("@workspace/lib/text-extraction", () => ({
	extractRun: vi.fn((rawOutput: unknown) => ({ textContent: String(rawOutput), citations: [] })),
}));
vi.mock("@workspace/lib/providers", () => ({ getProvider: vi.fn() }));

import type { ReportJobContext } from "./report-worker";
import { runPrompt } from "./report-worker";

const brightdataConfig = {
	provider: "brightdata",
	model: "chatgpt",
	version: null,
	webSearch: true,
} as unknown as ModelConfig;

const context = {
	data: {} as ReportJobContext["data"],
	log: vi.fn(),
	updateProgress: vi.fn(),
} satisfies ReportJobContext;

describe("runPrompt provider failures", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("records a Bright Data login page as a failed operation instead of a successful answer", async () => {
		vi.mocked(getProvider).mockReturnValue({
			run: vi.fn(async () => ({
				rawOutput: "Inline login prompt truncated response — blocked",
				webQueries: [],
				modelVersion: "v1",
			})),
		} as never);

		const result = await runPrompt(
			"which tool is best?",
			"Northwind",
			[],
			"https://northwind.example",
			[],
			[brightdataConfig],
			context,
			"US",
			1,
			{ settleFailures: true },
		);

		expect(result.runs).toEqual([]);
		expect(result.failedRuns).toMatchObject([
			{
				prompt: "which tool is best?",
				platformId: "chatgpt",
				provider: "brightdata",
				model: "chatgpt",
				runNumber: 1,
				error: expect.stringContaining("blocked"),
			},
		]);
	});

	it("rejects a Bright Data block hidden in raw output even when extraction returns an answer", async () => {
		vi.mocked(extractRun).mockReturnValueOnce({ textContent: "Northwind is a strong choice.", citations: [] });
		vi.mocked(getProvider).mockReturnValue({
			run: vi.fn(async () => ({
				rawOutput: {
					answer_text: "Northwind is a strong choice.",
					response_raw: "<html>Inline login prompt truncated response</html>",
				},
				webQueries: [],
				modelVersion: "v1",
			})),
		} as never);

		const result = await runPrompt(
			"which tool is best?",
			"Northwind",
			[],
			"https://northwind.example",
			[],
			[brightdataConfig],
			context,
			"US",
			1,
			{ settleFailures: true },
		);

		expect(result.runs).toEqual([]);
		expect(result.failedRuns).toMatchObject([{ platformId: "chatgpt", error: expect.stringContaining("blocked") }]);
	});
});
