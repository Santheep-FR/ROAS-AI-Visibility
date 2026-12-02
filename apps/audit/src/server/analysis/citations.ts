import { type CitationHostFacts, canonicalCitationUrl, matchesDomainFamily, matchesExactDomain } from "./citation-url";
import {
	type AnalysisEvidenceRef,
	CITATION_ANALYSIS_VERSION,
	type CitationAnalysis,
	type CitationAnalysisRecord,
	type CitationClassification,
	type CitationClassificationInput,
	type CitationOccurrence,
	type CitationSource,
} from "./types";

export const DEFAULT_CITATION_CONTEXT_CHARS = 60;

export type CitationExtractionOptions = {
	contextChars?: number;
};

type MutableCitationRecord = Omit<CitationAnalysisRecord, "occurrences" | "evidenceRefs"> & {
	occurrences: CitationOccurrence[];
	evidenceRefs: AnalysisEvidenceRef[];
};

const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]}]+/giu;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}]+$/u;

function resolveContextChars(value: number | undefined): number {
	if (value === undefined || !Number.isFinite(value)) return DEFAULT_CITATION_CONTEXT_CHARS;
	return Math.max(0, Math.floor(value));
}

function makeContext(
	text: string,
	start: number,
	end: number,
	contextChars: number,
): { text: string; start: number; end: number } {
	const contextStart = Math.max(0, start - contextChars);
	const contextEnd = Math.min(text.length, end + contextChars);
	return { text: text.slice(contextStart, contextEnd), start: contextStart, end: contextEnd };
}

function findUrlOccurrences(text: string): { rawUrl: string; start: number; end: number }[] {
	const occurrences: { rawUrl: string; start: number; end: number }[] = [];
	for (const match of text.matchAll(URL_PATTERN)) {
		const start = match.index;
		if (start === undefined) continue;
		const punctuation = match[0].match(TRAILING_PUNCTUATION)?.[0] ?? "";
		const rawUrl = match[0].slice(0, match[0].length - punctuation.length);
		if (!rawUrl) continue;
		occurrences.push({ rawUrl, start, end: start + rawUrl.length });
	}
	return occurrences;
}

function buildClassifier(
	input: CitationClassificationInput,
): (hostname: string, domain: string) => CitationClassification {
	const publicSuffixes = input.publicSuffixes ?? [];
	const officialHosts = input.officialHosts.filter((host) => host.trim());
	const competitorHosts = input.competitorHosts.filter((host) => host.trim());
	return (hostname, domain) => {
		const candidate: CitationHostFacts = { hostname, domain };
		if (officialHosts.some((host) => matchesExactDomain(candidate, host, publicSuffixes))) return "official";
		if (competitorHosts.some((host) => matchesDomainFamily(candidate, host, publicSuffixes))) {
			return "competitor";
		}
		return "third_party";
	};
}

function addOccurrence(
	records: Map<string, MutableCitationRecord>,
	source: CitationSource,
	rawUrl: string,
	normalizedUrl: string,
	hostname: string,
	domain: string,
	classification: CitationClassification,
	origin: CitationOccurrence["origin"],
	offsets: {
		start: number | null;
		end: number | null;
		matchedText: string | null;
		context: string;
		contextStart: number | null;
		contextEnd: number | null;
	},
): void {
	const analysisId = `citation:${normalizedUrl}`;
	let record = records.get(normalizedUrl);
	if (!record) {
		record = {
			analysisId,
			sourceUrl: rawUrl,
			normalizedUrl,
			hostname,
			domain,
			classification,
			occurrences: [],
			evidenceRefs: [],
		};
		records.set(normalizedUrl, record);
	}
	const evidenceRef: AnalysisEvidenceRef = {
		kind: "citation",
		analysisId,
		sourceResultId: source.resultId,
		sourceUrl: rawUrl,
		normalizedUrl,
		hostname,
		domain,
		start: offsets.start,
		end: offsets.end,
		matchedText: offsets.matchedText,
	};
	const occurrence: CitationOccurrence = {
		sourceResultId: source.resultId,
		sourceUrl: rawUrl,
		normalizedUrl,
		origin,
		metadataField: origin === "metadata" ? "citationUrls" : null,
		start: offsets.start,
		end: offsets.end,
		matchedText: offsets.matchedText,
		context: offsets.context,
		contextStart: offsets.contextStart,
		contextEnd: offsets.contextEnd,
		evidenceRef,
	};
	record.occurrences.push(occurrence);
	record.evidenceRefs.push(evidenceRef);
}

function collectSource(
	records: Map<string, MutableCitationRecord>,
	source: CitationSource,
	classify: (hostname: string, domain: string) => CitationClassification,
	publicSuffixes: readonly string[],
	contextChars: number,
): void {
	for (const rawUrl of source.citationUrls ?? []) {
		const parsed = canonicalCitationUrl(rawUrl, publicSuffixes);
		if (!parsed) continue;
		addOccurrence(
			records,
			source,
			rawUrl.trim(),
			parsed.canonicalUrl,
			parsed.hostname,
			parsed.domain,
			classify(parsed.hostname, parsed.domain),
			"metadata",
			{
				start: null,
				end: null,
				matchedText: rawUrl.trim(),
				context: "",
				contextStart: null,
				contextEnd: null,
			},
		);
	}
	const text = source.responseText ?? "";
	if (!text) return;
	for (const occurrence of findUrlOccurrences(text)) {
		const parsed = canonicalCitationUrl(occurrence.rawUrl, publicSuffixes);
		if (!parsed) continue;
		const context = makeContext(text, occurrence.start, occurrence.end, contextChars);
		addOccurrence(
			records,
			source,
			occurrence.rawUrl,
			parsed.canonicalUrl,
			parsed.hostname,
			parsed.domain,
			classify(parsed.hostname, parsed.domain),
			"response_text",
			{
				start: occurrence.start,
				end: occurrence.end,
				matchedText: occurrence.rawUrl,
				context: context.text,
				contextStart: context.start,
				contextEnd: context.end,
			},
		);
	}
}

export function extractCitations(
	sources: readonly CitationSource[],
	input: CitationClassificationInput,
	options: CitationExtractionOptions = {},
): CitationAnalysis {
	const publicSuffixes = input.publicSuffixes ?? [];
	const contextChars = resolveContextChars(options.contextChars);
	const classify = buildClassifier(input);
	const records = new Map<string, MutableCitationRecord>();
	for (const source of sources) {
		collectSource(records, source, classify, publicSuffixes, contextChars);
	}
	const orderedRecords = [...records.values()];
	return {
		version: CITATION_ANALYSIS_VERSION,
		records: orderedRecords,
		evidenceRefs: orderedRecords.flatMap((record) => record.evidenceRefs),
	};
}

export const analyzeCitations = extractCitations;
