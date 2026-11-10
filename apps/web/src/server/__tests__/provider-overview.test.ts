import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/admin-guard.server", () => ({
	requireAdmin: vi.fn(),
}));

import { requireAdmin } from "@/server/admin-guard.server";
import { loadProviderOverview } from "@/server/provider-overview.server";

afterEach(() => {
	vi.unstubAllEnvs();
	vi.mocked(requireAdmin).mockReset();
});

describe("admin provider overview loader", () => {
	it("calls requireAdmin before reading targets", async () => {
		vi.mocked(requireAdmin).mockRejectedValue(new Error("Unauthorized: Admin access required"));
		vi.stubEnv("SCRAPE_TARGETS", "");

		await expect(loadProviderOverview()).rejects.toThrow(/Admin access required/);
		expect(requireAdmin).toHaveBeenCalledOnce();
	});

	it("returns configured targets, access, and cost for an instance admin", async () => {
		vi.mocked(requireAdmin).mockResolvedValue({ user: { id: "admin", role: "admin" } } as never);
		vi.stubEnv("SCRAPE_TARGETS", "chatgpt:brightdata:online,claude:anthropic-api:claude-haiku-5-5:online");

		const overview = await loadProviderOverview();
		const serialized = JSON.stringify(overview);

		expect(overview.configured).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					model: "chatgpt",
					providerId: "brightdata",
					providerName: "BrightData",
					access: "scraped",
					webSearch: true,
					costPerRunUsd: 0.01,
				}),
				expect.objectContaining({
					model: "claude",
					providerId: "anthropic-api",
					providerName: "Anthropic API",
					access: "api",
					webSearch: true,
					costPerRunUsd: 0.02,
				}),
			]),
		);
		const perplexity = overview.unconfigured.find((platform) => platform.model === "perplexity");
		expect(
			perplexity?.providers.some((provider) => provider.access === "scraped" && provider.name === "BrightData"),
		).toBe(true);
		expect(perplexity?.providers.some((provider) => provider.access === "api")).toBe(true);
		expect(serialized).not.toContain("elmohq.com");
		expect(serialized).not.toContain("docsUrl");
		expect(overview.productionApiBaseUrl).toBe("https://visibility.roas.in/api/v1");
		expect(overview.productionExamples.map((example) => example.code).join("\n")).toContain(
			"Authorization: Bearer elmo_",
		);
	});
});
