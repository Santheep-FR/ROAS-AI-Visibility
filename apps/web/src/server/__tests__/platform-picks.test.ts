import { describe, expect, it } from "vitest";
import { type ModelPickerState, restrictPickerToViewer } from "@/server/platform-picks";

const localOperatorState: ModelPickerState = {
	available: [
		{
			model: "chatgpt",
			webSearch: true,
			access: "scraped",
			providerName: "BrightData",
			version: "online",
			costPerRunUsd: 0.01,
		},
	],
	editable: true,
	enabledModels: ["chatgpt"],
	planLimits: null,
	upgradeOptions: [
		{
			model: "claude",
			webSearch: false,
			access: "api",
			providerName: "Anthropic API",
			costPerRunUsd: 0.01,
		},
	],
	costBasis: { enabledPrompts: 4, runsPerDay: 1, replication: 1 },
	unconfiguredPlatforms: [
		{
			model: "perplexity",
			providers: [{ id: "brightdata", name: "BrightData", access: "scraped" }],
		},
	],
};

describe("model picker payload for a local session", () => {
	it("gives a non-admin no operator-only provider information", () => {
		const customer = restrictPickerToViewer(localOperatorState, false);

		expect(customer.unconfiguredPlatforms).toEqual([]);
		expect(customer.costBasis).toBeNull();
		expect(customer.available[0]).toEqual({ model: "chatgpt", webSearch: true, access: "scraped" });
		expect(customer.available[0].providerName).toBeUndefined();
		expect(customer.available[0].costPerRunUsd).toBeUndefined();
		expect(customer.upgradeOptions[0].providerName).toBeUndefined();
		expect(customer.upgradeOptions[0].costPerRunUsd).toBeUndefined();
		expect(JSON.stringify(customer)).not.toContain("docsUrl");
		expect(customer.enabledModels).toEqual(["chatgpt"]);
		expect(customer.editable).toBe(true);
	});

	it("retains configured-provider details for an instance admin", () => {
		const admin = restrictPickerToViewer(localOperatorState, true);

		expect(admin.available[0].providerName).toBe("BrightData");
		expect(admin.available[0].costPerRunUsd).toBe(0.01);
		expect(admin.costBasis).toEqual({ enabledPrompts: 4, runsPerDay: 1, replication: 1 });
		expect(admin.unconfiguredPlatforms).toEqual(localOperatorState.unconfiguredPlatforms);
	});
});
