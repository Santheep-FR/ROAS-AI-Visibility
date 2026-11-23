import { describe, expect, it } from "vitest";
import {
	buildOurPageAnalysis,
	isOwnedCitation,
	type OurPageCitationInput,
	type OurPageRunInput,
	shortenUrl,
	statusForAnswer,
} from "@/lib/our-pages-analysis";

const citation = (id: string, url: string, domain: string, citationIndex = 0): OurPageCitationInput => ({
	id,
	url,
	domain,
	citationIndex,
	title: null,
});

const run = (
	overrides: Partial<OurPageRunInput> & Pick<OurPageRunInput, "runId" | "promptId" | "model">,
): OurPageRunInput => ({
	question: "Question",
	provider: "openai-api",
	createdAt: "2026-11-01T10:00:00.000Z",
	brandMentioned: false,
	answerText: "Answer",
	competitorsMentioned: [],
	citations: [],
	...overrides,
});

describe("isOwnedCitation", () => {
	it("matches the brand domain and its subdomains, but not third-party or suffix-lookalike domains", () => {
		const domains = ["example.com", "docs.example.org"];
		expect(isOwnedCitation(citation("1", "https://example.com/a", "example.com"), domains)).toBe(true);
		expect(isOwnedCitation(citation("2", "https://shop.example.com/a", "shop.example.com"), domains)).toBe(true);
		expect(isOwnedCitation(citation("3", "https://docs.example.org/x", "docs.example.org"), domains)).toBe(true);
		expect(isOwnedCitation(citation("4", "https://notexample.com/a", "notexample.com"), domains)).toBe(false);
		expect(
			isOwnedCitation(citation("5", "https://example.com.attacker.net/a", "example.com.attacker.net"), domains),
		).toBe(false);
		expect(isOwnedCitation(citation("6", "https://competitor.com/a", "competitor.com"), domains)).toBe(false);
	});
});

describe("statusForAnswer", () => {
	it("treats an owned link as the highest-status result even when the brand is not named", () => {
		expect(statusForAnswer({ ownedUrls: ["https://example.com/a"], brandMentioned: false })).toBe("linked");
		expect(statusForAnswer({ ownedUrls: [], brandMentioned: true })).toBe("named_no_link");
		expect(statusForAnswer({ ownedUrls: [], brandMentioned: false })).toBe("not_named");
		expect(statusForAnswer({ ownedUrls: [], brandMentioned: null })).toBe("unknown");
	});
});

describe("buildOurPageAnalysis", () => {
	const brandDomains = ["example.com"];

	it("computes answer-level and question-level denominators from the same runs", () => {
		const runs = [
			run({
				runId: "r1",
				promptId: "p1",
				model: "chatgpt",
				brandMentioned: true,
				citations: [citation("c1", "https://example.com/a", "example.com")],
			}),
			run({ runId: "r2", promptId: "p1", model: "gemini", brandMentioned: true }),
			run({
				runId: "r3",
				promptId: "p2",
				model: "chatgpt",
				citations: [citation("c2", "https://third-party.com/a", "third-party.com")],
			}),
			run({ runId: "r4", promptId: "p2", model: "gemini" }),
		];

		const result = buildOurPageAnalysis({ runs, promptIds: ["p1", "p2", "p3"], brandDomains });

		expect(result.summary.totalAnswers).toBe(4);
		expect(result.summary.answersLinkingOwnedPages).toBe(1);
		expect(result.summary.answersNamingBrand).toBe(2);
		expect(result.summary.totalQuestions).toBe(2);
		expect(result.summary.questionsWithoutOwnedCitations).toBe(1);
		expect(result.summary.trackedQuestions).toBe(3);
		expect(result.models).toEqual(["chatgpt", "gemini"]);
	});

	it("keeps multiple owned URLs and excludes third-party links from the linked count", () => {
		const result = buildOurPageAnalysis({
			runs: [
				run({
					runId: "r1",
					promptId: "p1",
					model: "chatgpt",
					brandMentioned: true,
					citations: [
						citation("c2", "https://example.com/b", "example.com", 1),
						citation("c1", "https://shop.example.com/a", "shop.example.com", 0),
						citation("c3", "https://third-party.com/x", "third-party.com", 2),
					],
				}),
			],
			promptIds: ["p1"],
			brandDomains,
		});

		const cell = result.rows[0].cells.chatgpt;
		expect(cell.status).toBe("linked");
		expect(cell.ownedUrls).toEqual(["https://shop.example.com/a", "https://example.com/b"]);
		expect(cell.otherUrls).toEqual(["https://third-party.com/x"]);
		expect(result.answers[0].citations.map((item) => item.owned)).toEqual([true, true, false]);
	});

	it("identifies questions where every model answered but none linked an owned page", () => {
		const result = buildOurPageAnalysis({
			runs: [
				run({ runId: "r1", promptId: "p1", model: "chatgpt", brandMentioned: true }),
				run({ runId: "r2", promptId: "p1", model: "gemini" }),
				run({ runId: "r3", promptId: "p2", model: "gemini" }),
			],
			promptIds: ["p1", "p2"],
			brandDomains,
		});
		const p1 = result.rows.find((row) => row.promptId === "p1");
		const p2 = result.rows.find((row) => row.promptId === "p2");
		expect(p1?.isGap).toBe(true);
		expect(p1?.allModelsFailed).toBe(true);
		expect(p2?.isGap).toBe(true);
		expect(p2?.allModelsFailed).toBe(false);
		expect(p2?.cells.chatgpt.status).toBe("no_answer");
		expect(result.gaps).toHaveLength(2);
	});

	it("groups runs by prompt and keeps per-model cells independent", () => {
		const result = buildOurPageAnalysis({
			runs: [
				run({
					runId: "r1",
					promptId: "p1",
					model: "chatgpt",
					citations: [citation("c1", "https://example.com/a", "example.com")],
				}),
				run({ runId: "r2", promptId: "p1", model: "gemini", brandMentioned: true }),
				run({ runId: "r3", promptId: "p2", model: "chatgpt", brandMentioned: true }),
			],
			promptIds: ["p1", "p2"],
			brandDomains,
		});
		expect(result.rows).toHaveLength(2);
		expect(result.rows.find((row) => row.promptId === "p1")?.cells.chatgpt.status).toBe("linked");
		expect(result.rows.find((row) => row.promptId === "p1")?.cells.gemini.status).toBe("named_no_link");
		expect(result.rows.find((row) => row.promptId === "p2")?.cells.chatgpt.status).toBe("named_no_link");
		expect(result.rows.find((row) => row.promptId === "p2")?.cells.gemini.status).toBe("no_answer");
	});
});

describe("shortenUrl", () => {
	it("keeps readable host and path, truncating long paths", () => {
		expect(shortenUrl("https://www.example.com/ pricing".replace(" ", ""))).toBe("example.com/pricing");
		expect(shortenUrl("https://example.com/a/very/long/path", 20)).toBe("example.com/a/very/…");
	});
});
