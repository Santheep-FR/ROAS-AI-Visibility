import { randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { brands, organization, promptRuns, prompts, usageEvents } from "@workspace/lib/db/schema";
import { failureBackoffHours } from "@workspace/lib/run-backoff";
import { eq } from "drizzle-orm";
import type { Job } from "pg-boss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import setup from "../test/integration/global-setup";
import { type ProcessPromptData, processPromptJob } from "./process-prompt";

const CADENCE_HOURS = 24;
const COUNTRIES = ["US", "GB", "AU"];

process.env.DEPLOYMENT_MODE = "local";
process.env.DISABLE_TELEMETRY = "1";
process.env.RUNS_PER_PROMPT = "1";

const provider = vi.hoisted(() => ({
	calls: [] as { model: string; country?: string }[],
	fail: false,
}));

const scheduled = vi.hoisted(() => [] as { consecutiveFailures: number; startAfter: number }[]);

vi.mock("../boss", () => ({
	getBoss: () => ({
		send: async (_name: string, data: { consecutiveFailures?: number }, options?: { startAfter?: number }) => {
			scheduled.push({
				consecutiveFailures: data.consecutiveFailures ?? 0,
				startAfter: options?.startAfter ?? 0,
			});
			return "job";
		},
		insert: async () => undefined,
	}),
}));

vi.mock("@workspace/lib/providers", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@workspace/lib/providers")>();
	return {
		...actual,
		getProvider: () => ({
			run: async (model: string, _prompt: string, options?: { country?: string }) => {
				provider.calls.push({ model, country: options?.country });
				if (provider.fail) throw new Error("provider down");
				return { rawOutput: { text: "mocked" }, webQueries: [], modelVersion: "test" };
			},
		}),
	};
});

let brandId = "";
let promptId = "";

function cadenceSeconds(consecutiveFailures: number): number {
	return Math.round(failureBackoffHours(consecutiveFailures, CADENCE_HOURS) * 60 * 60);
}

async function insertBrand(targetCountries: string[], enabledModels: string[] = ["chatgpt"]) {
	brandId = `brand-${randomUUID()}`;
	await db.insert(organization).values({ id: brandId, name: brandId, slug: brandId, createdAt: new Date() });
	await db.insert(brands).values({
		id: brandId,
		organizationId: brandId,
		name: "Acme",
		website: "https://country-worker.example",
		onboarded: true,
		targetCountries,
		enabledModels,
		delayOverrideHours: CADENCE_HOURS,
	});
	[{ id: promptId }] = await db.insert(prompts).values({ brandId, value: "best crm" }).returning({ id: prompts.id });
}

async function seedRun(country: string | null) {
	await db.insert(promptRuns).values({
		promptId,
		brandId,
		model: "chatgpt",
		provider: "brightdata",
		version: "test",
		webSearchEnabled: true,
		rawOutput: { text: "history" },
		country,
	});
}

async function savedRuns() {
	return db
		.select({ model: promptRuns.model, country: promptRuns.country })
		.from(promptRuns)
		.where(eq(promptRuns.brandId, brandId));
}

async function runJob() {
	await processPromptJob([{ data: { promptId } } as Job<ProcessPromptData>]);
}

describe("worker integration database guard", () => {
	it("is connected to the local disposable database", () => {
		const url = new URL(process.env.DATABASE_URL ?? "");
		expect(["localhost", "127.0.0.1", "[::1]"]).toContain(url.hostname);
		expect(url.port).toBe("5433");
		expect(decodeURIComponent(url.pathname.slice(1))).toBe("roas_test");
	});

	it("rejects a non-local host and a database name without the _test suffix", async () => {
		const original = process.env.TEST_DATABASE_URL;
		try {
			process.env.TEST_DATABASE_URL = "postgres://postgres:postgres@example.com:5432/roas_test";
			await expect(setup()).rejects.toThrow("Refusing to run integration tests against example.com/roas_test");
			process.env.TEST_DATABASE_URL = "postgres://postgres:postgres@localhost:5433/roas_dev";
			await expect(setup()).rejects.toThrow("Refusing to run integration tests against localhost/roas_dev");
		} finally {
			process.env.TEST_DATABASE_URL = original;
		}
	});
});

describe("country-aware prompt processing", () => {
	beforeEach(() => {
		provider.calls.length = 0;
		provider.fail = false;
		scheduled.length = 0;
		process.env.SCRAPE_TARGETS = "chatgpt:brightdata:online";
	});

	afterEach(async () => {
		if (!brandId) return;
		await db.delete(usageEvents).where(eq(usageEvents.brandId, brandId));
		await db.delete(promptRuns).where(eq(promptRuns.brandId, brandId));
		await db.delete(prompts).where(eq(prompts.brandId, brandId));
		await db.delete(brands).where(eq(brands.id, brandId));
		await db.delete(organization).where(eq(organization.id, brandId));
		brandId = "";
	});

	it("schedules a separate target for each configured country and stores that country", async () => {
		await insertBrand(COUNTRIES);
		await runJob();

		expect(provider.calls.map((call) => call.model)).toEqual(["chatgpt", "chatgpt", "chatgpt"]);
		expect(provider.calls.map((call) => call.country).sort()).toEqual(["AU", "GB", "US"]);
		const saved = await savedRuns();
		expect(saved.map((run) => run.country).sort()).toEqual(["AU", "GB", "US"]);
		expect(scheduled).toEqual([{ consecutiveFailures: 0, startAfter: cadenceSeconds(0) }]);
		expect(scheduled[0]?.startAfter).toBe(CADENCE_HOURS * 60 * 60);
	});

	it("keeps an unscoped brand on one run and stores a null country", async () => {
		await insertBrand([]);
		await runJob();

		expect(provider.calls).toEqual([{ model: "chatgpt", country: undefined }]);
		expect(await savedRuns()).toEqual([{ model: "chatgpt", country: null }]);

		provider.calls.length = 0;
		scheduled.length = 0;
		await runJob();
		expect(provider.calls).toEqual([]);
		expect(scheduled).toEqual([{ consecutiveFailures: 0, startAfter: cadenceSeconds(0) }]);
	});

	it("does not treat a fresh US run as fresh for GB or AU", async () => {
		await insertBrand(COUNTRIES);
		await seedRun("US");
		await runJob();

		expect(provider.calls.map((call) => call.country).sort()).toEqual(["AU", "GB"]);
		const saved = await savedRuns();
		expect(saved.filter((run) => run.country === "US")).toHaveLength(1);
		expect(saved.filter((run) => run.country === "GB")).toHaveLength(1);
		expect(saved.filter((run) => run.country === "AU")).toHaveLength(1);
	});

	it("does not let a historical null run satisfy a country target", async () => {
		await insertBrand(COUNTRIES);
		await seedRun(null);
		await runJob();

		expect(provider.calls.map((call) => call.country).sort()).toEqual(["AU", "GB", "US"]);
		const saved = await savedRuns();
		expect(saved.filter((run) => run.country === null)).toHaveLength(1);
		expect(saved.filter((run) => run.country === "US")).toHaveLength(1);
		expect(saved.filter((run) => run.country === "GB")).toHaveLength(1);
		expect(saved.filter((run) => run.country === "AU")).toHaveLength(1);
	});

	it("fails an unsupported country target before the provider runs and stores no successful run", async () => {
		process.env.SCRAPE_TARGETS = "chatgpt:brightdata:online,perplexity:brightdata:online";
		await insertBrand(["US"], ["chatgpt", "perplexity"]);
		await runJob();

		expect(provider.calls).toEqual([{ model: "chatgpt", country: "US" }]);
		expect(await savedRuns()).toEqual([{ model: "chatgpt", country: "US" }]);
		const events = await db
			.select({ eventType: usageEvents.eventType, model: usageEvents.model })
			.from(usageEvents)
			.where(eq(usageEvents.brandId, brandId));
		expect(events).toContainEqual({ eventType: "prompt_run", model: "chatgpt" });
		expect(events).toContainEqual({ eventType: "prompt_run_failed", model: "perplexity" });
		expect(events.filter((event) => event.model === "perplexity" && event.eventType === "prompt_run")).toHaveLength(0);
		expect(scheduled).toEqual([{ consecutiveFailures: 0, startAfter: cadenceSeconds(0) }]);
	});

	it("backs off one cycle when every country run fails, and still runs every country when there is no ceiling", async () => {
		provider.fail = true;
		await insertBrand(COUNTRIES);
		await runJob();

		expect(provider.calls).toHaveLength(COUNTRIES.length);
		expect(await savedRuns()).toEqual([]);
		expect(scheduled).toEqual([{ consecutiveFailures: 1, startAfter: cadenceSeconds(1) }]);
		expect(scheduled[0]?.startAfter).toBe(Math.round(0.25 * 60 * 60));
		const failed = await db
			.select({ eventType: usageEvents.eventType })
			.from(usageEvents)
			.where(eq(usageEvents.brandId, brandId));
		expect(failed).toHaveLength(COUNTRIES.length);
		expect(failed.every((event) => event.eventType === "prompt_run_failed")).toBe(true);
	});
});
