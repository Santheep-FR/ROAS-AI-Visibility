export const MENTION_ANALYSIS_VERSION = "mentions-v1";
export const CITATION_ANALYSIS_VERSION = "citations-v1";

export type NormalizedProviderResult = {
	resultId: string;
	platformId: string;
	promptPosition: number;
	promptText: string;
	responseText: string | null;
	citationUrls: readonly string[];
	citationPositions?: ReadonlyArray<{ url: string; position: number }>;
	authoritativeMentions?: {
		brand?: boolean;
		competitors?: Readonly<Record<string, boolean>>;
		brandSentiment?: "positive" | "negative" | "unknown";
		competitorSentiments?: Readonly<Record<string, "positive" | "negative" | "unknown">>;
	};
	executionSource: string;
	model: string;
	retryCount: number;
	executedAt: string;
};

export type MentionSubjectKind = "brand" | "competitor";

export type MentionSubjectInput = {
	id: string;
	kind: MentionSubjectKind;
	name: string;
	aliases?: readonly string[];
};

export type MentionSubject = {
	id: string;
	kind: MentionSubjectKind;
	name: string;
	aliases: readonly string[];
};

type EvidenceRefBase = {
	analysisId: string;
	sourceResultId: string;
};

export type AnalysisEvidenceRef =
	| (EvidenceRefBase & {
			kind: "analysis";
			subjectId?: string;
	  })
	| (EvidenceRefBase & {
			kind: "mention";
			subjectId: string;
			start: number;
			end: number;
			matchedText: string;
			context: string;
	  })
	| (EvidenceRefBase & {
			kind: "recommendation";
			subjectId: string;
			cue: string;
			cueStart: number;
			cueEnd: number;
			mentionStart: number;
			mentionEnd: number;
			matchedText: string;
			distance: number;
			windowChars: number;
	  })
	| (EvidenceRefBase & {
			kind: "sentiment";
			subjectId: string;
			term: string;
			termStart: number;
			termEnd: number;
			polarity: "positive" | "negative";
			matchedText: string;
	  })
	| (EvidenceRefBase & {
			kind: "citation";
			sourceUrl: string;
			normalizedUrl: string;
			hostname: string;
			domain: string;
			start: number | null;
			end: number | null;
			matchedText: string | null;
	  });

export type MentionMatch = {
	subjectId: string;
	subjectName: string;
	subjectKind: MentionSubjectKind;
	term: string;
	isAlias: boolean;
	matchedText: string;
	start: number;
	end: number;
	context: string;
	contextStart: number;
	contextEnd: number;
	sourceResultId: string;
	evidenceRef: AnalysisEvidenceRef;
};

export type RecommendationEvidence = {
	cue: string;
	cueText: string;
	cueStart: number;
	cueEnd: number;
	mentionStart: number;
	mentionEnd: number;
	matchedText: string;
	distance: number;
	windowChars: number;
	sourceResultId: string;
};

export type SentimentEvidence = {
	term: string;
	polarity: "positive" | "negative";
	termStart: number;
	termEnd: number;
	matchedText: string;
	sourceResultId: string;
};

export type MentionSentiment = "positive" | "negative" | "unknown";

export type SubjectMentionAnalysis = {
	analysisId: string;
	sourceResultId: string;
	subject: MentionSubject;
	mentions: readonly MentionMatch[];
	recommended: boolean;
	recommendation: {
		windowChars: number;
		cues: readonly RecommendationEvidence[];
		evidenceRefs: readonly AnalysisEvidenceRef[];
	};
	prominence: {
		firstMentionPositionRatio: number | null;
		mentionCount: number;
		evidenceRefs: readonly AnalysisEvidenceRef[];
	};
	sentiment: MentionSentiment;
	sentimentDetails: {
		terms: readonly SentimentEvidence[];
		evidenceRefs: readonly AnalysisEvidenceRef[];
	};
	evidenceRefs: readonly AnalysisEvidenceRef[];
};

export type MentionAnalysis = {
	version: typeof MENTION_ANALYSIS_VERSION;
	recommendationWindowChars: number;
	sentimentWindowChars: number;
	contextChars: number;
	records: readonly SubjectMentionAnalysis[];
	evidenceRefs: readonly AnalysisEvidenceRef[];
};

export type CitationClassification = "official" | "competitor" | "third_party";
export type CitationOrigin = "metadata" | "response_text";

export type CitationOccurrence = {
	sourceResultId: string;
	sourceUrl: string;
	normalizedUrl: string;
	origin: CitationOrigin;
	metadataField: "citationUrls" | null;
	start: number | null;
	end: number | null;
	matchedText: string | null;
	context: string;
	contextStart: number | null;
	contextEnd: number | null;
	evidenceRef: AnalysisEvidenceRef;
};

export type CitationAnalysisRecord = {
	analysisId: string;
	sourceUrl: string;
	normalizedUrl: string;
	hostname: string;
	domain: string;
	classification: CitationClassification;
	occurrences: readonly CitationOccurrence[];
	evidenceRefs: readonly AnalysisEvidenceRef[];
};

export type CitationAnalysis = {
	version: typeof CITATION_ANALYSIS_VERSION;
	records: readonly CitationAnalysisRecord[];
	evidenceRefs: readonly AnalysisEvidenceRef[];
};

export type CitationSource = {
	resultId: string;
	citationUrls?: readonly string[];
	responseText?: string | null;
};

export type CitationClassificationInput = {
	officialHosts: readonly string[];
	competitorHosts: readonly string[];
	publicSuffixes?: readonly string[];
};

export type ScoringResult = {
	resultId: string;
	platformId: string;
	promptPosition: number;
	promptText: string;
	executionSource: string;
	model: string;
	retryCount: number;
	executedAt: string;
};

export type MetricKey =
	| "mentionRate"
	| "recommendationRate"
	| "shareOfVoice"
	| "citationPresence"
	| "citationQuality"
	| "platformVisibility"
	| "promptVisibility";

export type ScoringConfig = {
	version: string;
	weights: Readonly<Record<MetricKey, number>>;
	rationale: Readonly<Record<MetricKey, string>>;
	roundingDigits: number;
};

export type MetricScore = {
	key: MetricKey;
	raw: number;
	score: number;
	evidenceRefs: readonly AnalysisEvidenceRef[];
};

export type CompositeScore = {
	raw: number;
	score: number;
	evidenceRefs: readonly AnalysisEvidenceRef[];
};

export type AuditScore = {
	scoringVersion: string;
	metrics: Readonly<Record<MetricKey, MetricScore>>;
	overall: CompositeScore;
	evidenceRefs: readonly AnalysisEvidenceRef[];
};

export type ScoreAuditInput = {
	results: readonly ScoringResult[];
	mentionAnalyses: readonly SubjectMentionAnalysis[];
	citationRecords: readonly CitationAnalysisRecord[];
	targetSubjectId: string;
	config?: ScoringConfig;
};
