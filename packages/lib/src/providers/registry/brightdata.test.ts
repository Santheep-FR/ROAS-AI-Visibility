import { afterEach, describe, expect, it, vi } from "vitest";
import { extractRun } from "../../text-extraction";
import { brightdata, extractWebQueries, readAnswer, storedRecord } from "./brightdata";

const { cancelSnapshot, fetchSnapshot } = vi.hoisted(() => ({
	cancelSnapshot: vi.fn(),
	fetchSnapshot: vi.fn(),
}));

vi.mock("@brightdata/sdk", () => ({
	bdclient: class {
		scrape = { snapshot: { cancel: cancelSnapshot, fetch: fetchSnapshot } };
		close = vi.fn().mockResolvedValue(undefined);
	},
}));

afterEach(() => {
	vi.clearAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("extractWebQueries", () => {
	it("reports the queries a run expanded the prompt into", () => {
		expect(
			extractWebQueries({
				web_search_query: ["best running shoes", "running shoe reviews"],
			}),
		).toEqual(["best running shoes", "running shoe reviews"]);
	});

	it("keeps queries on a run that reports web_search_triggered false", () => {
		// Real ChatGPT runs mostly carry `false` here while still reporting a query
		// derived from the prompt, so the flag cannot be used to discard them —
		// doing so drops the bulk of genuine fan-out data.
		expect(
			extractWebQueries({
				web_search_triggered: false,
				web_search_query: ["test 1 meaning"],
			}),
		).toEqual(["test 1 meaning"]);
	});

	it("reads ChatGPT's nested query shape", () => {
		expect(
			extractWebQueries({ metadata: { search_model_queries: { queries: ["trail shoes", "hiking boots"] } } }),
		).toEqual(["trail shoes", "hiking boots"]);
	});

	it("drops blanks and non-strings rather than recording them as searches", () => {
		expect(extractWebQueries({ web_search_query: ["ok", "", "   ", null, 7] })).toEqual(["ok"]);
	});

	it("reports nothing when the payload carries no query fields", () => {
		expect(extractWebQueries({ answer_text: "hello" })).toEqual([]);
	});
});

describe("storedRecord", () => {
	it("drops the HTML when the answer lives in a structured field", () => {
		const stored = storedRecord({ answer_text: "Acme leads.", answer_html: "<p>Acme leads.</p>", response_raw: "raw" });
		expect(stored).toEqual({ answer_text: "Acme leads." });
	});

	it("keeps response_raw when it is the only answer, so a replay still finds the text", () => {
		const stored = storedRecord({ response_raw: "Acme leads.", answer_html: "<p>Acme leads.</p>" });
		expect(extractRun(stored, "brightdata").textContent).toBe("Acme leads.");
	});
});

describe("readAnswer", () => {
	it("reads the answer the chatbot gave, preferring the markdown form", () => {
		expect(readAnswer({ answer_text_markdown: "  **Yes**  ", answer_text: "Yes" }, "chatgpt snapshot sd_1")).toBe(
			"**Yes**",
		);
	});

	it("fails a run BrightData could not collect, naming the reason it gave", () => {
		const record = {
			timestamp: "2026-09-06T10:37:52.406Z",
			input: { url: "https://www.perplexity.ai/", prompt: "best speakers", index: 1 },
			error: "Crawler error: Unexpected Status 502 (no_peer)",
			error_code: "no_peers",
		};
		expect(() => readAnswer(record, "perplexity snapshot sd_2")).toThrow(
			/perplexity snapshot sd_2 .*Crawler error: Unexpected Status 502 \(no_peer\).*no_peers/,
		);
	});

	it("fails a row with no answer rather than passing the payload off as one", () => {
		expect(() => readAnswer({ input: { prompt: "best speakers" } }, "gemini snapshot sd_3")).toThrow(
			/gemini snapshot sd_3/,
		);
	});

	it("keeps an answer that arrived alongside an error field", () => {
		expect(readAnswer({ answer_text: "Yes", error: "partial page load" }, "copilot snapshot sd_4")).toBe("Yes");
	});

	it("treats an empty error field as no error at all", () => {
		expect(() => readAnswer({ error: "", error_code: null }, "chatgpt snapshot sd_5")).toThrow(/no answer/);
	});
});

describe("brightdata polling", () => {
	it("cancels a snapshot it gave up waiting on, so it stops counting against the running-jobs cap", async () => {
		vi.useFakeTimers();
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "test-token");
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockImplementation((url: string) =>
					Promise.resolve(
						url.includes("/trigger") ? jsonResponse({ snapshot_id: "sd_stuck" }) : jsonResponse({ status: "running" }),
					),
				),
		);

		const promise = brightdata.run("perplexity", "What is a well-reviewed speaker?", { webSearch: true });
		const settled: Promise<Error> = promise.then(
			() => {
				throw new Error("expected the run to reject");
			},
			(e: unknown) => e as Error,
		);
		await vi.runAllTimersAsync();
		const error = await settled;

		expect(error.message).toMatch(/sd_stuck timed out/);
		expect(cancelSnapshot).toHaveBeenCalledWith("sd_stuck");
	});

	it("reads a snapshot that finished as the poller gave up instead of triggering it again", async () => {
		vi.useFakeTimers();
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "test-token");
		const deadline = Date.now() + 12 * 60 * 1000;
		const fetchMock = vi.fn(async (url: string) => {
			if (String(url).includes("/trigger")) return jsonResponse({ snapshot_id: "sd_late" });
			return jsonResponse({ status: Date.now() >= deadline ? "ready" : "running" });
		});
		vi.stubGlobal("fetch", fetchMock);
		fetchSnapshot.mockResolvedValue({ answer_text: "Late answer" });

		const pending = brightdata.run("perplexity", "What is a well-reviewed speaker?", {
			webSearch: true,
			recoverOnTimeout: true,
		});
		await vi.runAllTimersAsync();
		const result = await pending;

		expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/trigger"))).toHaveLength(1);
		expect(fetchSnapshot).toHaveBeenCalledWith("sd_late", { format: "json" });
		expect(cancelSnapshot).not.toHaveBeenCalled();
		expect(result.rawOutput).toEqual({ answer_text: "Late answer" });
	});
});

const TRIGGER = "https://api.brightdata.com/datasets/v3/trigger";
const DATASET_IDS = {
	chatgpt: "gd_m7aof0k82r803d5bjm",
	gemini: "gd_mbz66arm2mf9cu856y",
	"google-ai-mode": "gd_mcswdt6z2elth3zqr2",
} as const;

function installCollector() {
	vi.stubEnv("BRIGHTDATA_API_TOKEN", "test-token");
	fetchSnapshot.mockResolvedValue({ answer_text: "Answer" });
	const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
		const target = String(url);
		if (target.includes("/datasets/v3/trigger")) return jsonResponse({ snapshot_id: "sd_country" });
		if (target.includes("/datasets/v3/progress/")) return jsonResponse({ status: "ready" });
		if (target === "https://api.brightdata.com/request") return jsonResponse({ ai_overview: {} });
		return jsonResponse({ status: "ready" });
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function triggerCall(fetchMock: ReturnType<typeof installCollector>) {
	const call = fetchMock.mock.calls.find(([url]) => String(url).includes("/datasets/v3/trigger"));
	if (!call) throw new Error("expected a dataset trigger");
	return { url: String(call[0]), body: JSON.parse(String(call[1]?.body)) as unknown[] };
}

describe("brightdata country", () => {
	it("sends the country to ChatGPT, Gemini and Google AI Mode and keeps the snapshot flow", async () => {
		const fetchMock = installCollector();

		await brightdata.run("chatgpt", "best speakers", { webSearch: true, country: "gb" });
		await brightdata.run("gemini", "best speakers", { webSearch: true, country: "GB" });
		await brightdata.run("google-ai-mode", "best speakers", { webSearch: true, country: "AU" });

		const triggers = fetchMock.mock.calls.filter(([url]) => String(url).includes("/datasets/v3/trigger"));
		expect(triggers.map(([url]) => String(url))).toEqual([
			`${TRIGGER}?dataset_id=${DATASET_IDS.chatgpt}&notify=false&include_errors=true&format=json`,
			`${TRIGGER}?dataset_id=${DATASET_IDS.gemini}&notify=false&include_errors=true&format=json`,
			`${TRIGGER}?dataset_id=${DATASET_IDS["google-ai-mode"]}&notify=false&include_errors=true&format=json`,
		]);
		expect(triggers.every(([, init]) => init?.method === "POST")).toBe(true);
		expect(triggers.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
			[{ url: "https://chatgpt.com/", prompt: "best speakers", index: 1, web_search: true, country: "GB" }],
			[{ url: "https://gemini.google.com/", prompt: "best speakers", index: 1, country: "GB" }],
			[{ url: "https://google.com/aimode", prompt: "best speakers", index: 1, country: "AU" }],
		]);
		const progressCalls = fetchMock.mock.calls.filter(([url]) =>
			String(url).includes("/datasets/v3/progress/sd_country"),
		);
		expect(progressCalls).toHaveLength(3);
		expect(fetchSnapshot).toHaveBeenCalledTimes(3);
		expect(fetchSnapshot).toHaveBeenCalledWith("sd_country", { format: "json" });
		expect(cancelSnapshot).not.toHaveBeenCalled();
	});

	it("leaves the trigger payload unchanged when the run has no country", async () => {
		const fetchMock = installCollector();

		await brightdata.run("chatgpt", "best speakers", { webSearch: true });
		await brightdata.run("gemini", "best speakers", { webSearch: true, country: "  " });
		await brightdata.run("google-ai-mode", "best speakers", { webSearch: true, country: "" });

		expect(triggerCall(fetchMock).body).toEqual([
			{ url: "https://chatgpt.com/", prompt: "best speakers", index: 1, web_search: true },
		]);
		const bodies = fetchMock.mock.calls
			.filter(([url]) => String(url).includes("/datasets/v3/trigger"))
			.map(([, init]) => JSON.parse(String(init?.body)));
		expect(bodies[1]).toEqual([{ url: "https://gemini.google.com/", prompt: "best speakers", index: 1 }]);
		expect(bodies[2]).toEqual([{ url: "https://google.com/aimode", prompt: "best speakers", index: 1 }]);
		expect(JSON.stringify(bodies)).not.toContain("country");
	});

	it("rejects an invalid country before triggering, instead of collecting an unscoped answer", async () => {
		const fetchMock = installCollector();

		await expect(brightdata.run("chatgpt", "best speakers", { webSearch: true, country: "UK" })).rejects.toThrow(
			/Invalid country code: UK/,
		);
		await expect(brightdata.run("gemini", "best speakers", { webSearch: true, country: "USA" })).rejects.toThrow(
			/Invalid country code: USA/,
		);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(fetchSnapshot).not.toHaveBeenCalled();
	});

	it("does not drop the country when the trigger fails", async () => {
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "test-token");
		const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
			if (String(url).includes("/datasets/v3/trigger")) return jsonResponse({ error: "no" }, 500);
			return jsonResponse({ status: "ready" });
		});
		vi.stubGlobal("fetch", fetchMock);

		await expect(brightdata.run("chatgpt", "best speakers", { webSearch: true, country: "GB" })).rejects.toThrow(
			/trigger failed/,
		);
		expect(triggerCall(fetchMock).body).toEqual([
			{ url: "https://chatgpt.com/", prompt: "best speakers", index: 1, web_search: true, country: "GB" },
		]);
		expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/datasets/v3/trigger"))).toHaveLength(1);
	});

	it("refuses a country-targeted Perplexity or Copilot run before any request", async () => {
		const fetchMock = installCollector();

		await expect(brightdata.run("perplexity", "best speakers", { webSearch: true, country: "GB" })).rejects.toThrow(
			/perplexity:brightdata cannot collect a country-targeted run/,
		);
		await expect(brightdata.run("copilot", "best speakers", { webSearch: true, country: "GB" })).rejects.toThrow(
			/copilot:brightdata cannot collect a country-targeted run/,
		);
		expect(fetchMock).not.toHaveBeenCalled();

		await brightdata.run("perplexity", "best speakers", { webSearch: true });
		expect(triggerCall(fetchMock).body).toEqual([
			{ url: "https://www.perplexity.ai/", prompt: "best speakers", index: 1 },
		]);
	});

	it("refuses a country-targeted Google AI Overview and keeps an unscoped one on gl=us", async () => {
		const fetchMock = installCollector();

		await expect(
			brightdata.run("google-ai-overview", "best speakers", { webSearch: true, country: "GB" }),
		).rejects.toThrow(/google-ai-overview:brightdata cannot collect a country-targeted run/);
		expect(fetchMock).not.toHaveBeenCalled();

		await brightdata.run("google-ai-overview", "best speakers", { webSearch: true });
		const urls = fetchMock.mock.calls
			.filter(([url]) => String(url) === "https://api.brightdata.com/request")
			.map(([, init]) => JSON.parse(String(init?.body)).url as string);
		expect(urls).toEqual([expect.stringContaining("gl=us&hl=en")]);
		expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/datasets/v3/trigger"))).toBe(false);
	});
});
