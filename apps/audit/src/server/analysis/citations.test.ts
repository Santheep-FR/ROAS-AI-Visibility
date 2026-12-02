import { describe, expect, it } from "vitest";
import { extractCitations } from "./citations";
import type { CitationSource } from "./types";

const classification = {
	officialHosts: ["example.com"],
	competitorHosts: ["rival.com"],
};

describe("citation extraction", () => {
	it("extracts metadata and response URLs with deduplicated normalized records", () => {
		const responseText = "See https://www.example.com/docs/?a=1&b=2 and https://rival.com/x).";
		const source: CitationSource = {
			resultId: "result-1",
			citationUrls: ["https://www.example.com/docs/?b=2&a=1", "https://example.com/docs/?a=1&b=2#section", "not a url"],
			responseText,
		};

		const analysis = extractCitations([source], classification);
		expect(analysis.records).toHaveLength(2);

		const official = analysis.records[0];
		expect(official).toEqual(
			expect.objectContaining({
				normalizedUrl: "https://example.com/docs?a=1&b=2",
				hostname: "example.com",
				domain: "example.com",
				classification: "official",
			}),
		);
		expect(official?.occurrences).toHaveLength(3);
		expect(official?.occurrences.map((occurrence) => occurrence.origin)).toEqual([
			"metadata",
			"metadata",
			"response_text",
		]);
		expect(official?.occurrences[2]?.start).toBe(responseText.indexOf("https://www.example.com/docs/?a=1&b=2"));
		expect(official?.occurrences[2]?.matchedText).toBe("https://www.example.com/docs/?a=1&b=2");
		expect(official?.occurrences[2]?.context).toContain("See https://www.example.com");
		expect(official?.occurrences[0]?.start).toBeNull();
		expect(official?.occurrences[0]?.sourceUrl).toBe("https://www.example.com/docs/?b=2&a=1");
	});

	it("classifies exact hosts, registrable domains, and third parties", () => {
		const source: CitationSource = {
			resultId: "result-2",
			citationUrls: [
				"https://example.com",
				"https://blog.example.com/guide",
				"https://www.rival.com/product",
				"https://news.example.org/story",
			],
		};

		const analysis = extractCitations([source], classification);
		expect(analysis.records.map((record) => record.classification)).toEqual([
			"official",
			"official",
			"competitor",
			"third_party",
		]);
		expect(analysis.records[1]).toEqual(
			expect.objectContaining({ hostname: "blog.example.com", domain: "example.com" }),
		);
	});

	it("uses caller-provided public suffixes for multi-label domains", () => {
		const analysis = extractCitations(
			[
				{
					resultId: "result-3",
					citationUrls: ["https://shop.example.co.uk", "https://other.co.uk"],
				},
			],
			{ officialHosts: ["example.co.uk"], competitorHosts: [], publicSuffixes: ["co.uk"] },
		);

		expect(analysis.records.map((record) => record.classification)).toEqual(["official", "third_party"]);
		expect(analysis.records[0]).toEqual(
			expect.objectContaining({ hostname: "shop.example.co.uk", domain: "example.co.uk" }),
		);
	});

	it("keeps Australian registrable domains distinct and groups tracking variants", () => {
		const analysis = extractCitations(
			[
				{
					resultId: "result-au",
					citationUrls: [
						"https://buildinglink.io?utm_source=chatgpt.com",
						"https://www.buildinglink.io/?utm_source=chatgpt.com",
						"https://mybos.com.au/?utm_source=chatgpt.com",
						"https://mybos.com.au?utm_source=chatgpt.com",
						"https://onsite.com.au/?utm_source=chatgpt.com",
						"https://www.towerdesk.com.au/best-strata-management-software-australia.html?utm_source=chatgpt.com",
						"https://towerdesk.com.au/best-strata-management-software-australia.html?utm_source=chatgpt.com",
						"https://www.arcsite.com.au/?utm_source=chatgpt.com",
					],
				},
			],
			{ officialHosts: ["arcsite.com.au"], competitorHosts: ["mybos.com", "onsite.fm"] },
		);

		expect(analysis.records).toHaveLength(5);
		expect(analysis.records.map((record) => record.domain)).toEqual([
			"buildinglink.io",
			"mybos.com.au",
			"onsite.com.au",
			"towerdesk.com.au",
			"arcsite.com.au",
		]);
		expect(analysis.records.map((record) => record.classification)).toEqual([
			"third_party",
			"competitor",
			"competitor",
			"third_party",
			"official",
		]);
		expect(analysis.records[0]?.normalizedUrl).toBe("https://buildinglink.io");
		expect(analysis.records[0]?.occurrences).toHaveLength(2);
		expect(analysis.records[1]?.normalizedUrl).toBe("https://mybos.com.au");
		expect(analysis.records[3]?.normalizedUrl).toBe(
			"https://towerdesk.com.au/best-strata-management-software-australia.html",
		);
		expect(analysis.records.every((record) => record.domain !== "com.au")).toBe(true);
	});

	it("attaches source result and URL evidence to every citation", () => {
		const analysis = extractCitations(
			[{ resultId: "result-4", citationUrls: ["https://example.com/pricing"], responseText: "Read https://rival.com" }],
			classification,
		);

		for (const record of analysis.records) {
			expect(record.evidenceRefs.length).toBeGreaterThan(0);
			for (const ref of record.evidenceRefs) {
				expect(ref).toEqual(
					expect.objectContaining({
						kind: "citation",
						analysisId: record.analysisId,
						sourceResultId: "result-4",
						normalizedUrl: record.normalizedUrl,
					}),
				);
				expect(ref.kind === "citation" && typeof ref.sourceUrl === "string").toBe(true);
			}
		}
	});
});
