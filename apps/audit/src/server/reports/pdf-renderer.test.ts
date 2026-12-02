import { describe, expect, it } from "vitest";
import { generateReportPdf, safeReportFilename } from "./pdf-renderer";
import type { ReportCitationSource, ReportData, ReportPromptResult, ReportRecommendation } from "./types";

const PLATFORMS = [
	{ id: "chatgpt", label: "ChatGPT" },
	{ id: "google-ai-mode", label: "Google AI Mode" },
	{ id: "gemini", label: "Gemini" },
] as const;

function promptText(index: number): string {
	return `Which analytics platform should a mid-market team choose for scenario ${index}?`;
}

function source(
	url: string,
	domain: string,
	sourceType: ReportCitationSource["sourceType"],
	count: number,
	position: number | null,
	platformId = "chatgpt",
): ReportCitationSource {
	return {
		url,
		canonicalUrl: url,
		sourceUrls: [url],
		domain,
		sourceType,
		count,
		platforms: [platformId],
		position,
	};
}

function referenceSources(): ReportCitationSource[] {
	return [
		source("https://northstar.example.com/product", "northstar.example.com", "official", 3, 2),
		source("https://docs.example.org/analytics-guide", "docs.example.org", "third_party", 4, 3, "google-ai-mode"),
		source("https://acme.example.net/compare", "acme.example.net", "competitor", 3, 2),
		source("https://vertex.example.net/solutions", "vertex.example.net", "competitor", 2, 4, "google-ai-mode"),
		source("https://reviews.example.org/best-analytics", "reviews.example.org", "third_party", 2, null),
		source("https://northstar.example.com/blog/measurement", "northstar.example.com", "official", 1, 5),
	];
}

function makePrompt(index: number, sources: readonly ReportCitationSource[]): ReportPromptResult {
	const platform = PLATFORMS[(index - 1) % PLATFORMS.length];
	const notRun = platform.id === "gemini" && index > 3;
	const cited = notRun ? [] : [sources[(index - 1) % sources.length]];
	const citationCount = notRun ? null : cited.reduce((sum, item) => sum + item.count, 0);
	const brandMentioned = index !== 4;
	return {
		promptText: promptText(index),
		promptPosition: index,
		platformId: platform.id,
		platformLabel: platform.label,
		executionStatus: notRun ? "not_run" : "succeeded",
		runCount: notRun ? 0 : 2,
		successfulRuns: notRun ? 0 : 2,
		failedRuns: 0,
		brandMentioned: notRun ? null : brandMentioned,
		competitors: [
			{ name: "Acme Rival", mentioned: notRun ? null : index !== 2, recommended: index === 1 },
			{ name: "Vertex Rival", mentioned: notRun ? null : index === 5, recommended: false },
		],
		citationCount,
		citedSources: cited,
		answerExcerpt: notRun ? null : `Scenario ${index} compares analytics options with recorded evidence.`,
		observation: notRun
			? "No result was recorded for this platform and prompt."
			: `Brand ${brandMentioned ? "was" : "was not"} mentioned; ${citationCount} citation occurrence(s) recorded.`,
	};
}

function recommendation(
	priority: ReportRecommendation["priority"],
	title: string,
	evidence: string,
	action: string,
	impact: string,
): ReportRecommendation {
	return { priority, title, evidence, action, impact };
}

function reportData(): ReportData {
	const sources = referenceSources();
	const prompts = Array.from({ length: 6 }, (_, index) => makePrompt(index + 1, sources));
	const [brandSource, thirdPartySource, competitorSource, otherCompetitorSource, , secondBrandSource] = sources;
	return {
		meta: {
			title: "AI Visibility Analysis",
			brandName: "Northstar Analytics",
			brandWebsite: "https://northstar.example.com",
			targetCountry: "United States",
			category: "Analytics Software",
			brandProfile: {
				description: "A mid-market analytics platform.",
				products: ["Insights Suite"],
				services: ["Measurement review"],
			},
			reportDate: "27 Nov 2026",
			reportingPeriodStart: "01 Nov 2026",
			reportingPeriodEnd: "27 Nov 2026",
			reference: "audit-ref-5001",
			competitors: ["Acme Rival", "Vertex Rival"],
			platforms: PLATFORMS.map((platform) => platform.label),
			prompts: prompts.map((row) => row.promptText),
			expectedRuns: 18,
			successfulRuns: 7,
			failedRuns: 1,
			missingRuns: 10,
			coverage: "partial",
		},
		score: {
			overall: 68.4,
			version: "scoring-v1",
			metrics: [
				{ key: "mentionRate", label: "Mention rate", score: 72, evidence: "Persisted mention analyses" },
				{
					key: "shareOfVoice",
					label: "Share of voice",
					score: 64.5,
					evidence: "Relative presence against two configured competitors from analyzed runs",
				},
				{ key: "citationPresence", label: "Citation presence", score: 58, evidence: "Persisted citations" },
			],
		},
		overview: [
			{ label: "Overall visibility score", value: "68.4 / 100", note: "Scoring model: scoring-v1", kind: "calculated" },
			{ label: "Brand citation share", value: "26.7%", note: "4 of 15 citations", kind: "calculated" },
			{ label: "Unique cited domains", value: "5", note: "Distinct domains", kind: "observed" },
			{ label: "Successful runs", value: "7 / 18", note: "1 failed, 10 missing", kind: "observed" },
		],
		executive: {
			summary: [
				"The audit covered 6 prompts across 3 platforms with 7 successful runs.",
				"Overall AI visibility score is 68.4 of 100 (scoring-v1).",
				"Brand citation share is 26.7% from 4 of 15 recorded citation occurrences.",
			],
			strengths: ["The brand was cited in 4 recorded occurrences."],
			weaknesses: [
				"1 failed run and 10 missing runs were recorded; these are data gaps, not zero visibility.",
				"40.0% of recorded citation occurrences went to third-party sources.",
				"Some successful answers mention competitors without mentioning the brand.",
			],
			recommendations: ["Complete the measurement baseline", "Prioritize recurring third-party sources"],
		},
		citations: {
			total: 15,
			uniqueDomains: 5,
			brandCount: 4,
			brandShare: 26.7,
			competitorCount: 5,
			competitorShare: 33.3,
			thirdPartyCount: 6,
			thirdPartyShare: 40,
			domains: [
				{ domain: "northstar.example.com", count: 4, share: 26.7, classifications: ["official"] },
				{ domain: "docs.example.org", count: 4, share: 26.7, classifications: ["third_party"] },
				{ domain: "acme.example.net", count: 3, share: 20, classifications: ["competitor"] },
				{ domain: "vertex.example.net", count: 2, share: 13.3, classifications: ["competitor"] },
				{ domain: "reviews.example.org", count: 2, share: 13.3, classifications: ["third_party"] },
			],
			sources,
			brandOwned: [brandSource, secondBrandSource],
			competitorOwned: [competitorSource, otherCompetitorSource],
			thirdParty: [thirdPartySource, sources[4]],
		},
		platforms: [
			{
				id: "chatgpt",
				label: "ChatGPT",
				configured: true,
				expectedRuns: 6,
				successfulRuns: 4,
				failedRuns: 0,
				missingRuns: 2,
				status: "available",
				brandMentions: 4,
				analyzedRuns: 4,
				mentionRate: 100,
				brandCitations: 4,
				brandCitationShare: 26.7,
				totalCitations: 15,
				visibilityObservation: "100.0% brand mention rate across 4 analyzed runs.",
			},
			{
				id: "google-ai-mode",
				label: "Google AI Mode",
				configured: true,
				expectedRuns: 6,
				successfulRuns: 3,
				failedRuns: 1,
				missingRuns: 2,
				status: "available",
				brandMentions: 2,
				analyzedRuns: 3,
				mentionRate: 66.7,
				brandCitations: 4,
				brandCitationShare: 26.7,
				totalCitations: 15,
				visibilityObservation: "66.7% brand mention rate across 3 analyzed runs.",
			},
			{
				id: "gemini",
				label: "Gemini",
				configured: true,
				expectedRuns: 6,
				successfulRuns: 0,
				failedRuns: 0,
				missingRuns: 6,
				status: "missing",
				brandMentions: null,
				analyzedRuns: 0,
				mentionRate: null,
				brandCitations: null,
				brandCitationShare: null,
				totalCitations: null,
				visibilityObservation: "No successful runs were recorded.",
			},
		],
		competitors: [
			{
				name: "Northstar Analytics",
				domain: "northstar.example.com",
				mentionCount: 6,
				analyzedRuns: 7,
				mentionRate: 85.7,
				recommendedCount: 2,
				citationCount: 4,
				citationShare: 26.7,
			},
			{
				name: "Acme Rival",
				domain: "acme.example.net",
				mentionCount: 5,
				analyzedRuns: 7,
				mentionRate: 71.4,
				recommendedCount: 3,
				citationCount: 3,
				citationShare: 20,
			},
			{
				name: "Vertex Rival",
				domain: "vertex.example.net",
				mentionCount: 4,
				analyzedRuns: 7,
				mentionRate: 57.1,
				recommendedCount: 1,
				citationCount: 2,
				citationShare: 13.3,
			},
		],
		competitorCitations: [
			{
				name: "Acme Rival",
				domain: "acme.example.net",
				citationCount: 3,
				citationShare: 20,
				pages: [competitorSource],
			},
			{
				name: "Vertex Rival",
				domain: "vertex.example.net",
				citationCount: 2,
				citationShare: 13.3,
				pages: [otherCompetitorSource],
			},
		],
		prompts,
		gaps: [
			{
				title: "Brand citation share trails the leading competitor",
				evidence: "Brand share is 26.7% against 33.3% for Acme Rival.",
				opportunity: "Review sources that already cite the leading competitor and measure inclusion at the next audit.",
			},
			{
				title: "Content coverage for scenario comparisons",
				evidence: "Scenario 4 mentioned Acme Rival without mentioning the brand.",
				opportunity: "Publish a comparison page that answers the scenario keywords with verifiable product facts.",
			},
			{
				title: "Incomplete platform coverage",
				evidence: "Gemini has no successful sample in this audit.",
				opportunity: "Complete a new authorized audit run before comparing that platform.",
			},
		],
		recommendations: [
			recommendation(
				"P2",
				"Improve scenario comparison pages",
				"Scenario 4 answered without the brand.",
				"Add a comparison page for that scenario.",
				"Closes an observed content gap.",
			),
			recommendation(
				"P3",
				"Publish a measurement guide",
				"Third-party guides are cited repeatedly.",
				"Write a guide with verifiable measurement steps.",
				"Supports answer-level evidence.",
			),
			recommendation(
				"P1",
				"Complete the measurement baseline",
				"Gemini has no successful sample.",
				"Run an authorized audit for the missing platform.",
				"Prevents missing data being read as zero visibility.",
			),
			recommendation(
				"P2",
				"Restore coverage for failed runs",
				"Google AI Mode recorded one failed run.",
				"Re-run the affected prompt set.",
				"Stabilizes the analyzed sample.",
			),
			recommendation(
				"P1",
				"Prioritize recurring third-party sources",
				"docs.example.org and reviews.example.org were cited repeatedly.",
				"Verify brand listings on those sources.",
				"Focuses off-site work on observed citations.",
			),
			recommendation(
				"P1",
				"Close the citation-share gap with competitor sources",
				"Brand share is 26.7% against 33.3% for Acme Rival.",
				"Review competitor-cited pages for accurate brand data.",
				"Targets sources already present in answers.",
			),
		],
		roadmap: [
			{
				window: "30 days",
				action: "Run an authorized audit for the missing platform.",
				owner: "ROAS + team",
				evidence: "Gemini has no successful sample.",
			},
			{
				window: "30 days",
				action: "Verify brand listings on recurring third-party sources.",
				owner: "ROAS + team",
				evidence: "docs.example.org was cited 4 times.",
			},
			{
				window: "60 days",
				action: "Publish the scenario comparison and measurement guide.",
				owner: "Content team",
				evidence: "Scenario 4 answered without the brand.",
			},
			{
				window: "60 days",
				action: "Re-measure the same prompt and platform set.",
				owner: "ROAS",
				evidence: "Baseline metrics are recorded in this report.",
			},
		],
		kpis: [
			{
				name: "Overall AI visibility score",
				baseline: "68.4 / 100",
				proposedTarget: "Baseline +10 points",
				note: "Proposed target only.",
			},
			{
				name: "Brand citation share",
				baseline: "26.7%",
				proposedTarget: "Baseline +10 points",
				note: "Occurrence-based denominator.",
			},
			{
				name: "Brand mention rate",
				baseline: "85.7%",
				proposedTarget: "Baseline +10 points",
				note: "From persisted mention analyses.",
			},
			{
				name: "Unique cited domains",
				baseline: "5",
				proposedTarget: "Maintain or increase",
				note: "Proposed tracking goal.",
			},
			{
				name: "Successful run coverage",
				baseline: "7 of 18",
				proposedTarget: "18 of 18",
				note: "Missing runs are not zero visibility.",
			},
		],
		methodology: {
			notes: [
				"Observed findings come from persisted audit configuration, result, analysis, citation, scoring and progress records.",
				"Citation share uses deduplicated citation occurrences as the denominator for the brand and every competitor.",
				"Successful, analyzed and missing runs are reported separately; missing results are never zero visibility.",
				"Calculated metrics are derived from persisted records; proposed actions and targets are recommendations.",
			],
			limitations: [
				"The report does not evaluate page-content quality because Product B persists source URLs, not page content.",
				"Citation positions are shown only where a value above one was persisted.",
				"Small samples can produce unstable percentages.",
			],
			sources: [
				"Product B frozen execution configuration",
				"Product B provider result records",
				"Product B brand and competitor analysis records",
				"Product B citation records",
				"Product B scoring records",
				"Product B execution progress records",
				"https://docs.example.org/analytics-guide",
			],
		},
		readiness: { ready: true, reasons: [] },
	};
}

type ParsedPage = {
	text: string;
	positions: { x: number; y: number }[];
	width: number;
	height: number;
};

function decodeHex(value: string): string {
	let decoded = "";
	for (let index = 0; index + 1 < value.length; index += 2) {
		decoded += String.fromCharCode(Number.parseInt(value.slice(index, index + 2), 16));
	}
	return decoded;
}

function normalized(value: string): string {
	return value.replace(/\s+/g, "");
}

function parsePdf(bytes: Buffer): ParsedPage[] {
	const raw = bytes.toString("latin1");
	const objects = new Map<number, string>();
	for (const match of raw.matchAll(/(\d+)\s+0\s+obj\s*([\s\S]*?)\bendobj\b/g)) {
		objects.set(Number(match[1]), match[2]);
	}

	const pageIds = new Map<number, { contents: number; width: number; height: number }>();
	for (const [id, body] of objects) {
		if (!/\/Type\s*\/Page\b/.test(body)) continue;
		const contents = Number(body.match(/\/Contents\s+(\d+)\s+0\s+R/)?.[1] ?? -1);
		const box = body.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
		pageIds.set(id, {
			contents,
			width: box ? Number(box[1]) : 595.28,
			height: box ? Number(box[2]) : 841.89,
		});
	}

	const pagesObject = [...objects.values()].find((body) => /\/Type\s*\/Pages\b/.test(body)) ?? "";
	const kids = pagesObject.match(/\/Kids\s*\[([\s\S]*?)\]/)?.[1] ?? "";
	const order = [...kids.matchAll(/(\d+)\s+0\s+R/g)].map((match) => Number(match[1]));

	return order.map((id) => {
		const page = pageIds.get(id);
		if (!page) throw new Error(`Missing page object ${id}`);
		const stream = objects.get(page.contents)?.match(/stream\r?\n([\s\S]*?)\r?\nendstream/)?.[1] ?? "";
		return {
			text: [...stream.matchAll(/<([0-9A-Fa-f]+)>/g)].map((match) => decodeHex(match[1])).join(""),
			positions: [
				...stream.matchAll(/(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm/g),
			].map((match) => ({ x: Number(match[5]), y: Number(match[6]) })),
			width: page.width,
			height: page.height,
		};
	});
}

const EXPECTED_SECTIONS: readonly (readonly string[])[] = [
	[
		"PREPARED BY ROAS DIGITAL",
		"1. Executive summary",
		"Share of voice",
		"What is holding visibility back",
		"Recommended actions",
		"Prompt performance snapshot",
		"Report metadata",
	],
	[
		"2. Cited URLs and citation evidence",
		"Cited URLs, counts and average positions",
		"Top cited domains",
		"Why cited pages are cited",
		"Cited-page comparison",
	],
	[
		"3. Competitor and gap analysis",
		"Competitor and page comparison",
		"Content and keyword gaps",
		"Citation evidence by platform",
		"Prompt-level citation evidence",
		"Gaps and opportunities",
	],
	[
		"4. Recommendations",
		"On-page and content recommendations",
		"Technical and site recommendations",
		"Off-site citation plan",
	],
	[
		"5. Next steps and KPIs",
		"Next steps and timeline",
		"KPI baseline and targets",
		"Measurement recommendations",
		"Sources",
	],
];

describe("generateReportPdf", () => {
	it("renders the reference-sized dataset in exactly five organized pages", async () => {
		const bytes = await generateReportPdf(reportData());
		const pages = parsePdf(bytes);

		expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
		expect(bytes.subarray(-6).toString()).toContain("%%EOF");
		expect(pages).toHaveLength(5);

		pages.forEach((page, index) => {
			for (const section of EXPECTED_SECTIONS[index]) {
				expect(normalized(page.text), `page ${index + 1} is missing ${section}`).toContain(normalized(section));
			}
			expect(normalized(page.text)).toContain(normalized(`Page ${index + 1} of 5`));
		});
	});

	it("keeps every text block inside the page bounds", async () => {
		const pages = parsePdf(await generateReportPdf(reportData()));
		for (const [index, page] of pages.entries()) {
			expect(page.positions.length, `page ${index + 1} has no text`).toBeGreaterThan(0);
			for (const position of page.positions) {
				expect(position.x, `page ${index + 1} x=${position.x}`).toBeGreaterThanOrEqual(-0.5);
				expect(position.x, `page ${index + 1} x=${position.x}`).toBeLessThanOrEqual(page.width + 0.5);
				expect(position.y, `page ${index + 1} y=${position.y}`).toBeGreaterThanOrEqual(-0.5);
				expect(position.y, `page ${index + 1} y=${position.y}`).toBeLessThanOrEqual(page.height + 0.5);
			}
		}
	});

	it("derives the share of voice visual from score metrics", async () => {
		const data = reportData();
		const pages = parsePdf(await generateReportPdf(data));
		expect(normalized(pages[0].text)).toContain(normalized("Share of voice"));
		expect(normalized(pages[0].text)).toContain(normalized("64.5 / 100"));
		expect(normalized(pages[0].text)).toContain(normalized("Relative presence against two configured competitors"));

		data.score.metrics = data.score.metrics.map((metric) =>
			metric.key === "shareOfVoice" ? { ...metric, score: 41.2 } : metric,
		);
		const updated = parsePdf(await generateReportPdf(data));
		expect(normalized(updated[0].text)).toContain(normalized("41.2 / 100"));
		expect(normalized(updated[0].text)).not.toContain(normalized("64.5 / 100"));
	});

	it("renders dynamic report values instead of fixed sample content", async () => {
		const data = reportData();
		const pages = parsePdf(await generateReportPdf(data));
		const text = normalized(pages.map((page) => page.text).join("\n"));

		expect(text).toContain(normalized(data.meta.brandName));
		expect(text).toContain(normalized(data.meta.reportDate));
		expect(text).toContain(normalized(promptText(1)));
		expect(text).toContain(normalized("https://docs.example.org/analytics-guide"));
		expect(text).toContain(normalized("68.4 / 100"));
		expect(text).toContain(normalized("7 / 18"));
	});

	it("uses overflow pages for larger datasets without dropping evidence", async () => {
		const data = reportData();
		const extraSources = Array.from({ length: 10 }, (_, index) =>
			source(`https://extra.example.org/source-${index + 1}`, "extra.example.org", "third_party", 1, null, "chatgpt"),
		);
		const extraPrompts = Array.from({ length: 18 }, (_, index) => {
			const prompt = makePrompt(index + 7, extraSources);
			return { ...prompt, promptText: `Additional scenario ${index + 7} for analytics selection?` };
		});
		data.citations.sources = [...data.citations.sources, ...extraSources];
		data.prompts = [...data.prompts, ...extraPrompts];

		const pages = parsePdf(await generateReportPdf(data));
		const text = normalized(pages.map((page) => page.text).join("\n"));

		expect(pages.length).toBeGreaterThan(5);
		expect(text).toContain(normalized("Additional scenario 24 for analytics selection?"));
		expect(text).toContain(normalized("https://extra.example.org/source-10"));
		pages.forEach((page, index) => {
			expect(normalized(page.text)).toContain(normalized(`Page ${index + 1} of ${pages.length}`));
		});
	});

	it("creates a safe download filename from the brand name", () => {
		const filename = safeReportFilename(reportData());
		expect(filename).toMatch(/^ai-visibility-analysis-northstar-analytics-\d{4}-\d{2}-\d{2}\.pdf$/);
	});
});
