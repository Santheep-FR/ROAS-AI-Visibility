import type { CitationClassification, MetricKey } from "../analysis/types";

export type ReportEvidenceKind = "observed" | "calculated" | "proposed";

export type ReportMetric = {
	key: MetricKey;
	label: string;
	score: number | null;
	evidence: string;
};

export type ReportKpi = {
	label: string;
	value: string;
	note: string;
	kind: ReportEvidenceKind;
};

export type ReportCitationSource = {
	url: string;
	canonicalUrl: string;
	sourceUrls: string[];
	domain: string;
	sourceType: CitationClassification;
	count: number;
	platforms: string[];
	position: number | null;
};

export type ReportDomain = {
	domain: string;
	count: number;
	share: number | null;
	classifications: CitationClassification[];
};

export type ReportCompetitorCitation = {
	name: string;
	domain: string;
	citationCount: number;
	citationShare: number | null;
	pages: ReportCitationSource[];
};

export type ReportPlatform = {
	id: string;
	label: string;
	configured: boolean;
	expectedRuns: number;
	successfulRuns: number;
	failedRuns: number;
	missingRuns: number;
	status: "available" | "failed" | "missing";
	brandMentions: number | null;
	analyzedRuns: number;
	mentionRate: number | null;
	brandCitations: number | null;
	brandCitationShare: number | null;
	totalCitations: number | null;
	visibilityObservation: string;
};

export type ReportCompetitorComparison = {
	name: string;
	domain: string;
	mentionCount: number;
	analyzedRuns: number;
	mentionRate: number | null;
	recommendedCount: number;
	citationCount: number;
	citationShare: number | null;
};

export type ReportPromptCompetitor = {
	name: string;
	mentioned: boolean | null;
	recommended: boolean | null;
};

export type ReportPromptResult = {
	promptText: string;
	promptPosition: number;
	platformId: string;
	platformLabel: string;
	executionStatus: "succeeded" | "failed" | "not_run";
	runCount: number;
	successfulRuns: number;
	failedRuns: number;
	brandMentioned: boolean | null;
	competitors: ReportPromptCompetitor[];
	citationCount: number | null;
	citedSources: ReportCitationSource[];
	answerExcerpt: string | null;
	observation: string;
};

export type ReportRecommendation = {
	priority: "P1" | "P2" | "P3";
	title: string;
	evidence: string;
	action: string;
	impact: string;
};

export type ReportGap = {
	title: string;
	evidence: string;
	opportunity: string;
};

export type ReportRoadmapItem = {
	window: "30 days" | "60 days";
	action: string;
	owner: string;
	evidence: string;
};

export type ReportKpiTarget = {
	name: string;
	baseline: string;
	proposedTarget: string;
	note: string;
};

export type ReportReadiness = {
	ready: boolean;
	reasons: string[];
};

export type ReportData = {
	meta: {
		title: string;
		brandName: string;
		brandWebsite: string;
		targetCountry: string;
		category: string;
		brandProfile: {
			description: string;
			products: string[];
			services: string[];
		};
		reportDate: string;
		reportingPeriodStart: string;
		reportingPeriodEnd: string;
		reference: string;
		competitors: string[];
		platforms: string[];
		prompts: string[];
		expectedRuns: number;
		successfulRuns: number;
		failedRuns: number;
		missingRuns: number;
		coverage: string;
	};
	score: {
		overall: number | null;
		version: string | null;
		metrics: ReportMetric[];
	};
	overview: ReportKpi[];
	executive: {
		summary: string[];
		strengths: string[];
		weaknesses: string[];
		recommendations: string[];
	};
	citations: {
		total: number;
		uniqueDomains: number;
		brandCount: number;
		brandShare: number | null;
		competitorCount: number;
		competitorShare: number | null;
		thirdPartyCount: number;
		thirdPartyShare: number | null;
		domains: ReportDomain[];
		sources: ReportCitationSource[];
		brandOwned: ReportCitationSource[];
		competitorOwned: ReportCitationSource[];
		thirdParty: ReportCitationSource[];
	};
	platforms: ReportPlatform[];
	competitors: ReportCompetitorComparison[];
	competitorCitations: ReportCompetitorCitation[];
	prompts: ReportPromptResult[];
	gaps: ReportGap[];
	recommendations: ReportRecommendation[];
	roadmap: ReportRoadmapItem[];
	kpis: ReportKpiTarget[];
	methodology: {
		notes: string[];
		limitations: string[];
		sources: string[];
	};
	readiness: ReportReadiness;
};
