export type BrandDetails = {
	websiteUrl: string;
	country: string;
	contactEmail: string;
};

export type BrandProfile = {
	name: string;
	category: string;
	description: string;
	products: string[];
	services: string[];
};

export type DiscoveredPage = {
	url: string;
	finalUrl: string;
	title: string;
	text: string;
	fetchedAt: string;
};

export type BrandDiscovery = {
	profile: BrandProfile;
	page: DiscoveredPage | null;
	missingFields: Array<"name" | "category" | "description">;
	warnings: string[];
};

export type Competitor = {
	id: string;
	name: string;
	websiteUrl: string;
};

export type AuditState = {
	brandDetails: BrandDetails;
	brandProfile: BrandProfile | null;
	discoveryPage: DiscoveredPage | null;
	competitors: Competitor[];
	prompts: string[];
};

export type AiSuggestionRelevance = "high" | "medium" | "low";

export type AiPromptSuggestionCategory = "buyer_intent" | "comparison" | "discovery" | "informational";

export type AiCompetitorSuggestion = {
	id: string;
	name: string;
	websiteUrl: string;
	explanation: string;
	relevance: AiSuggestionRelevance;
	verified: boolean;
	verificationMessage: string;
};

export type AiPromptSuggestion = {
	id: string;
	text: string;
	category: AiPromptSuggestionCategory;
	rationale: string;
};

export type CompetitorSuggestionInput = {
	brandDetails: Pick<BrandDetails, "websiteUrl" | "country">;
	brandProfile: BrandProfile | null;
};

export type PromptSuggestionInput = CompetitorSuggestionInput & {
	competitors: Pick<Competitor, "name" | "websiteUrl">[];
};

export type AuditRoutePath = "/" | "/brand-details" | "/competitors" | "/prompts" | "/review";
