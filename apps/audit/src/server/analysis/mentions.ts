import {
	type AnalysisEvidenceRef,
	MENTION_ANALYSIS_VERSION,
	type MentionAnalysis,
	type MentionMatch,
	type MentionSubject,
	type MentionSubjectInput,
	type NormalizedProviderResult,
	type RecommendationEvidence,
	type SentimentEvidence,
	type SubjectMentionAnalysis,
} from "./types";

export const DEFAULT_RECOMMENDATION_WINDOW_CHARS = 160;
export const DEFAULT_SENTIMENT_WINDOW_CHARS = 120;
export const DEFAULT_MENTION_CONTEXT_CHARS = 80;

export type MentionExtractionOptions = {
	recommendationWindowChars?: number;
	sentimentWindowChars?: number;
	contextChars?: number;
};

const WORD_CHAR = String.raw`[\p{L}\p{N}]`;

const RECOMMENDATION_CUES = [
	{ cue: "recommend", pattern: String.raw`recommend(?:ed|s|ing|ation)?` },
	{ cue: "best", pattern: String.raw`best` },
	{ cue: "top choice", pattern: String.raw`top\s+choice` },
	{ cue: "should use", pattern: String.raw`should\s+use` },
	{ cue: "prefer", pattern: String.raw`prefer(?:red|s|ring)?` },
	{ cue: "go with", pattern: String.raw`go(?:es)?\s+with|going\s+with|went\s+with` },
] as const;

const SENTIMENT_LEXICON = [
	{ term: "excellent", polarity: "positive" },
	{ term: "great", polarity: "positive" },
	{ term: "leading", polarity: "positive" },
	{ term: "strong", polarity: "positive" },
	{ term: "reliable", polarity: "positive" },
	{ term: "innovative", polarity: "positive" },
	{ term: "poor", polarity: "negative" },
	{ term: "weak", polarity: "negative" },
	{ term: "overrated", polarity: "negative" },
	{ term: "unreliable", polarity: "negative" },
	{ term: "expensive", polarity: "negative" },
	{ term: "worst", polarity: "negative" },
	{ term: "avoid", polarity: "negative" },
] as const;

type Term = {
	text: string;
	isAlias: boolean;
};

type MentionCandidate = Term & {
	subject: MentionSubject;
	termIndex: number;
	priority: number;
	start: number;
	end: number;
	matchedText: string;
};

type TextSpan = {
	start: number;
	end: number;
};

type TextWithSpan = TextSpan & {
	text: string;
};

type CueMatch = TextWithSpan & {
	cue: string;
};

type LexiconMatch = TextWithSpan & {
	term: string;
	polarity: "positive" | "negative";
};

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wholeWordPattern(value: string): RegExp {
	return new RegExp(`(?<!${WORD_CHAR})${escapeRegExp(value)}(?!${WORD_CHAR})`, "giu");
}

function phrasePattern(value: string): RegExp {
	return new RegExp(`(?<!${WORD_CHAR})(?:${value})(?!${WORD_CHAR})`, "giu");
}

function resolveWindow(value: number | undefined, fallback: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.max(0, Math.floor(value));
}

function makeAnalysisId(sourceResultId: string, subjectId: string): string {
	return `mention:${sourceResultId}:${subjectId}`;
}

function makeContext(text: string, start: number, end: number, contextChars: number): TextWithSpan {
	const contextStart = Math.max(0, start - contextChars);
	const contextEnd = Math.min(text.length, end + contextChars);
	return { text: text.slice(contextStart, contextEnd), start: contextStart, end: contextEnd };
}

function roundRatio(value: number): number {
	return Math.round(value * 10_000) / 10_000;
}

function normalizeSubject(subject: MentionSubjectInput): MentionSubject {
	const names = new Set<string>();
	const aliases = (subject.aliases ?? [])
		.map((alias) => alias.trim())
		.filter((alias) => alias.length > 0 && alias.toLowerCase() !== subject.name.trim().toLowerCase())
		.filter((alias) => {
			const key = alias.toLowerCase();
			if (names.has(key)) return false;
			names.add(key);
			return true;
		});
	return { id: subject.id, kind: subject.kind, name: subject.name.trim(), aliases };
}

function subjectTerms(subject: MentionSubject): readonly Term[] {
	const candidates: Term[] = [{ text: subject.name, isAlias: false }];
	for (const alias of subject.aliases) {
		candidates.push({ text: alias, isAlias: true });
	}
	const terms: Term[] = [];
	const seen = new Set<string>();
	for (const term of candidates) {
		const key = term.text.toLowerCase();
		if (!term.text || seen.has(key)) continue;
		seen.add(key);
		terms.push(term);
	}
	return terms;
}

function collectCandidates(
	text: string,
	subjects: readonly MentionSubject[],
	subjectIndex: Map<string, number>,
): MentionCandidate[] {
	const candidates: MentionCandidate[] = [];
	for (const subject of subjects) {
		const priority = subjectIndex.get(subject.id) ?? 0;
		subjectTerms(subject).forEach((term, termIndex) => {
			for (const match of text.matchAll(wholeWordPattern(term.text))) {
				const start = match.index;
				if (start === undefined) continue;
				candidates.push({
					...term,
					subject,
					termIndex,
					start,
					end: start + match[0].length,
					matchedText: match[0],
					priority,
				});
			}
		});
	}
	return candidates;
}

function makeMentionMatch(
	candidate: MentionCandidate,
	result: NormalizedProviderResult,
	contextChars: number,
): MentionMatch {
	const analysisId = makeAnalysisId(result.resultId, candidate.subject.id);
	const context = makeContext(result.responseText ?? "", candidate.start, candidate.end, contextChars);
	return {
		subjectId: candidate.subject.id,
		subjectName: candidate.subject.name,
		subjectKind: candidate.subject.kind,
		term: candidate.text,
		isAlias: candidate.isAlias,
		matchedText: candidate.matchedText,
		start: candidate.start,
		end: candidate.end,
		context: context.text,
		contextStart: context.start,
		contextEnd: context.end,
		sourceResultId: result.resultId,
		evidenceRef: {
			kind: "mention",
			analysisId,
			sourceResultId: result.resultId,
			subjectId: candidate.subject.id,
			start: candidate.start,
			end: candidate.end,
			matchedText: candidate.matchedText,
			context: context.text,
		},
	};
}

function findCueMatches(text: string): CueMatch[] {
	const matches: CueMatch[] = [];
	for (const cue of RECOMMENDATION_CUES) {
		for (const match of text.matchAll(phrasePattern(cue.pattern))) {
			const start = match.index;
			if (start === undefined) continue;
			matches.push({ cue: cue.cue, text: match[0], start, end: start + match[0].length });
		}
	}
	return matches.sort((left, right) => left.start - right.start || left.end - right.end);
}

function gapBetween(first: TextSpan, second: TextSpan): number {
	if (first.end <= second.start) return second.start - first.end;
	if (second.end <= first.start) return first.start - second.end;
	return 0;
}

function findLexiconMatches(text: string): LexiconMatch[] {
	const matches: LexiconMatch[] = [];
	for (const entry of SENTIMENT_LEXICON) {
		for (const match of text.matchAll(wholeWordPattern(entry.term))) {
			const start = match.index;
			if (start === undefined) continue;
			matches.push({
				term: entry.term,
				polarity: entry.polarity,
				text: match[0],
				start,
				end: start + match[0].length,
			});
		}
	}
	return matches.sort((left, right) => left.start - right.start || left.end - right.end);
}

function recommendationFor(
	subject: MentionSubject,
	mentions: readonly MentionMatch[],
	cues: readonly CueMatch[],
	resultId: string,
	windowChars: number,
): SubjectMentionAnalysis["recommendation"] {
	const evidence: RecommendationEvidence[] = [];
	for (const mention of mentions) {
		for (const cue of cues) {
			const distance = gapBetween(mention, cue);
			if (distance > windowChars) continue;
			evidence.push({
				cue: cue.cue,
				cueText: cue.text,
				cueStart: cue.start,
				cueEnd: cue.end,
				mentionStart: mention.start,
				mentionEnd: mention.end,
				matchedText: mention.matchedText,
				distance,
				windowChars,
				sourceResultId: resultId,
			});
		}
	}
	const analysisId = makeAnalysisId(resultId, subject.id);
	const evidenceRefs: AnalysisEvidenceRef[] = mentions.map((mention) => mention.evidenceRef);
	for (const item of evidence) {
		evidenceRefs.push({
			kind: "recommendation",
			analysisId,
			sourceResultId: resultId,
			subjectId: subject.id,
			cue: item.cue,
			cueStart: item.cueStart,
			cueEnd: item.cueEnd,
			mentionStart: item.mentionStart,
			mentionEnd: item.mentionEnd,
			matchedText: item.matchedText,
			distance: item.distance,
			windowChars: item.windowChars,
		});
	}
	return { windowChars, cues: evidence, evidenceRefs };
}

function prominenceFor(mentions: readonly MentionMatch[], textLength: number): SubjectMentionAnalysis["prominence"] {
	const firstMention = mentions[0];
	return {
		firstMentionPositionRatio: firstMention ? roundRatio(firstMention.start / Math.max(1, textLength)) : null,
		mentionCount: mentions.length,
		evidenceRefs: mentions.map((mention) => mention.evidenceRef),
	};
}

function sentimentFor(
	subject: MentionSubject,
	mentions: readonly MentionMatch[],
	lexiconMatches: readonly LexiconMatch[],
	resultId: string,
	windowChars: number,
): Pick<SubjectMentionAnalysis, "sentiment" | "sentimentDetails"> {
	const analysisId = makeAnalysisId(resultId, subject.id);
	const terms: SentimentEvidence[] = [];
	const seen = new Set<string>();
	for (const match of lexiconMatches) {
		if (!mentions.some((mention) => gapBetween(mention, match) <= windowChars)) continue;
		const key = `${match.start}:${match.end}:${match.term}`;
		if (seen.has(key)) continue;
		seen.add(key);
		terms.push({
			term: match.term,
			polarity: match.polarity,
			termStart: match.start,
			termEnd: match.end,
			matchedText: match.text,
			sourceResultId: resultId,
		});
	}
	const positives = terms.filter((term) => term.polarity === "positive").length;
	const negatives = terms.length - positives;
	const sentiment = positives > negatives ? "positive" : negatives > positives ? "negative" : "unknown";
	const evidenceRefs: AnalysisEvidenceRef[] = mentions.map((mention) => mention.evidenceRef);
	for (const term of terms) {
		evidenceRefs.push({
			kind: "sentiment",
			analysisId,
			sourceResultId: resultId,
			subjectId: subject.id,
			term: term.term,
			termStart: term.termStart,
			termEnd: term.termEnd,
			polarity: term.polarity,
			matchedText: term.matchedText,
		});
	}
	return { sentiment, sentimentDetails: { terms, evidenceRefs } };
}

function analyzeResult(
	result: NormalizedProviderResult,
	subjects: readonly MentionSubject[],
	options: Required<MentionExtractionOptions>,
): readonly SubjectMentionAnalysis[] {
	const text = result.responseText ?? "";
	const subjectIndex = new Map(subjects.map((subject, index) => [subject.id, index]));
	const candidates = text ? collectCandidates(text, subjects, subjectIndex) : [];
	const sorted = candidates.sort(
		(left, right) =>
			left.start - right.start ||
			right.end - left.end ||
			left.priority - right.priority ||
			left.termIndex - right.termIndex,
	);
	const selected: MentionCandidate[] = [];
	let lastEnd = -1;
	for (const candidate of sorted) {
		if (candidate.start < lastEnd) continue;
		selected.push(candidate);
		lastEnd = candidate.end;
	}
	const mentionsBySubject = new Map(subjects.map((subject) => [subject.id, [] as MentionMatch[]]));
	for (const candidate of selected) {
		const mentions = mentionsBySubject.get(candidate.subject.id);
		if (mentions) mentions.push(makeMentionMatch(candidate, result, options.contextChars));
	}
	const cues = text ? findCueMatches(text) : [];
	const lexiconMatches = text ? findLexiconMatches(text) : [];
	return subjects.map((subject) => {
		const mentions = mentionsBySubject.get(subject.id) ?? [];
		const recommendation = recommendationFor(
			subject,
			mentions,
			cues,
			result.resultId,
			options.recommendationWindowChars,
		);
		const prominence = prominenceFor(mentions, text.length);
		const sentiment = sentimentFor(subject, mentions, lexiconMatches, result.resultId, options.sentimentWindowChars);
		const analysisId = makeAnalysisId(result.resultId, subject.id);
		const evidenceRefs: AnalysisEvidenceRef[] = [
			...recommendation.evidenceRefs,
			...sentiment.sentimentDetails.evidenceRefs,
		];
		if (evidenceRefs.length === 0) {
			evidenceRefs.push({ kind: "analysis", analysisId, sourceResultId: result.resultId, subjectId: subject.id });
		}
		return {
			analysisId,
			sourceResultId: result.resultId,
			subject,
			mentions,
			recommended: recommendation.cues.length > 0,
			recommendation,
			prominence,
			...sentiment,
			evidenceRefs,
		};
	});
}

export function extractMentions(
	results: readonly NormalizedProviderResult[],
	subjects: readonly MentionSubjectInput[],
	options: MentionExtractionOptions = {},
): MentionAnalysis {
	const resolvedOptions = {
		recommendationWindowChars: resolveWindow(options.recommendationWindowChars, DEFAULT_RECOMMENDATION_WINDOW_CHARS),
		sentimentWindowChars: resolveWindow(options.sentimentWindowChars, DEFAULT_SENTIMENT_WINDOW_CHARS),
		contextChars: resolveWindow(options.contextChars, DEFAULT_MENTION_CONTEXT_CHARS),
	};
	const normalizedSubjects = subjects.map(normalizeSubject);
	const records = results.flatMap((result) => analyzeResult(result, normalizedSubjects, resolvedOptions));
	return {
		version: MENTION_ANALYSIS_VERSION,
		recommendationWindowChars: resolvedOptions.recommendationWindowChars,
		sentimentWindowChars: resolvedOptions.sentimentWindowChars,
		contextChars: resolvedOptions.contextChars,
		records,
		evidenceRefs: records.flatMap((record) => record.evidenceRefs),
	};
}

export const analyzeMentions = extractMentions;
