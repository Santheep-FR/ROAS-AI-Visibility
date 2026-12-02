import { describe, expect, it } from "vitest";
import { extractMentions } from "./mentions";
import type { MentionSubjectInput, NormalizedProviderResult } from "./types";

const subjects: readonly MentionSubjectInput[] = [
	{ id: "brand", kind: "brand", name: "Elmo", aliases: ["Elmo AI"] },
	{ id: "rival", kind: "competitor", name: "Rival", aliases: ["Rival Labs"] },
];

function makeResult(overrides: Partial<NormalizedProviderResult> = {}): NormalizedProviderResult {
	return {
		resultId: "result-1",
		platformId: "chatgpt",
		promptPosition: 1,
		promptText: "Which tool should I use?",
		responseText: "",
		citationUrls: [],
		executionSource: "vendor",
		model: "model-1",
		retryCount: 0,
		executedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

function recordFor(analysis: ReturnType<typeof extractMentions>, subjectId: string) {
	const record = analysis.records.find((item) => item.subject.id === subjectId);
	if (!record) throw new Error(`Missing subject record: ${subjectId}`);
	return record;
}

describe("mention extraction", () => {
	it("extracts case-insensitive whole-word brand names and caller aliases", () => {
		const responseText = "Elmo helps teams. ELMO AI is the broader suite.";
		const analysis = extractMentions([makeResult({ responseText })], subjects);
		const record = recordFor(analysis, "brand");

		expect(record.mentions.map((mention) => mention.matchedText)).toEqual(["Elmo", "ELMO AI"]);
		expect(record.mentions.map((mention) => mention.isAlias)).toEqual([false, true]);
		expect(record.mentions[0]?.start).toBe(responseText.indexOf("Elmo"));
		expect(record.mentions[0]?.end).toBe(responseText.indexOf("Elmo") + 4);
		expect(record.mentions[0]?.context).toContain("Elmo helps teams");
		expect(record.mentions[0]?.sourceResultId).toBe("result-1");
		expect(record.mentions[0]?.evidenceRef).toEqual(
			expect.objectContaining({ kind: "mention", sourceResultId: "result-1", subjectId: "brand" }),
		);
	});

	it("does not match a name inside a longer word", () => {
		const analysis = extractMentions([makeResult({ responseText: "placeholder and Elmoesque" })], subjects);
		expect(recordFor(analysis, "brand").mentions).toEqual([]);
	});

	it("keeps a source-level evidence reference when a subject is absent", () => {
		const analysis = extractMentions([makeResult({ responseText: "Nothing relevant here." })], subjects);
		const record = recordFor(analysis, "brand");

		expect(record.mentions).toEqual([]);
		expect(record.evidenceRefs).toEqual([
			expect.objectContaining({ kind: "analysis", sourceResultId: "result-1", subjectId: "brand" }),
		]);
	});

	it("does not infer a recommendation from a name alone", () => {
		const analysis = extractMentions([makeResult({ responseText: "Elmo is one option." })], subjects);
		const record = recordFor(analysis, "brand");

		expect(record.recommended).toBe(false);
		expect(record.recommendation.evidenceRefs.some((ref) => ref.kind === "recommendation")).toBe(false);
		expect(record.recommendation.evidenceRefs[0]).toEqual(expect.objectContaining({ kind: "mention" }));
	});

	it("requires an explicit cue within the configured proximity window", () => {
		const near = extractMentions([makeResult({ responseText: "I recommend Elmo for this." })], subjects);
		const nearRecord = recordFor(near, "brand");
		expect(nearRecord.recommended).toBe(true);
		expect(nearRecord.recommendation.cues[0]).toEqual(
			expect.objectContaining({ cue: "recommend", cueText: "recommend", windowChars: 160 }),
		);

		const farText = `recommend ${"x".repeat(200)} Elmo`;
		const far = extractMentions([makeResult({ responseText: farText })], subjects, { recommendationWindowChars: 10 });
		expect(recordFor(far, "brand").recommended).toBe(false);
	});

	it("detects competitor mentions and recommendations separately", () => {
		const responseText = `Rival Labs is the best choice. ${"x ".repeat(100)}Elmo is available.`;
		const analysis = extractMentions([makeResult({ responseText })], subjects);
		const rival = recordFor(analysis, "rival");
		const brand = recordFor(analysis, "brand");

		expect(rival.mentions[0]?.matchedText).toBe("Rival Labs");
		expect(rival.recommended).toBe(true);
		expect(rival.recommendation.cues[0]?.cue).toBe("best");
		expect(brand.mentions).toHaveLength(1);
		expect(brand.recommended).toBe(false);
	});

	it("returns sentiment only for a deterministic lexicon hit", () => {
		const negative = extractMentions([makeResult({ responseText: "Elmo is unreliable." })], subjects);
		const positive = extractMentions([makeResult({ responseText: "Elmo is excellent." })], subjects);
		const neutral = extractMentions([makeResult({ responseText: "Elmo is a tool." })], subjects);

		expect(recordFor(negative, "brand").sentiment).toBe("negative");
		expect(recordFor(negative, "brand").sentimentDetails.terms[0]).toEqual(
			expect.objectContaining({ term: "unreliable", polarity: "negative" }),
		);
		expect(recordFor(positive, "brand").sentiment).toBe("positive");
		expect(recordFor(neutral, "brand").sentiment).toBe("unknown");
		expect(recordFor(neutral, "brand").sentimentDetails.terms).toEqual([]);
		expect(recordFor(neutral, "brand").sentimentDetails.evidenceRefs[0]).toEqual(
			expect.objectContaining({ kind: "mention" }),
		);
	});

	it("reports prominence with a first-mention ratio and evidence", () => {
		const responseText = "0123456789 Elmo";
		const analysis = extractMentions([makeResult({ responseText })], subjects);
		const prominence = recordFor(analysis, "brand").prominence;

		expect(prominence.mentionCount).toBe(1);
		expect(prominence.firstMentionPositionRatio).toBe(0.7333);
		expect(prominence.evidenceRefs[0]).toEqual(expect.objectContaining({ start: 11, end: 15 }));
	});
});
