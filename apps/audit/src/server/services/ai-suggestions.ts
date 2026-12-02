import { z } from "zod";
import type {
	AiCompetitorSuggestion,
	AiPromptSuggestion,
	AiPromptSuggestionCategory,
	AiSuggestionRelevance,
	BrandProfile,
	CompetitorSuggestionInput,
	PromptSuggestionInput,
} from "../../lib/audit-types";
import { FREE_AUDIT_PROMPT_COUNT } from "../../lib/free-audit";
import { runOpenAiStructured } from "../providers/openai";
import type { ProviderInput, ProviderOutcome } from "../providers/types";
import { ProviderRequestError } from "../providers/types";
import { type FetchResult, type SafeFetchOptions, safeFetch } from "../security/ssrf";
import { InvalidAuditUrlError, normalizeAuditUrl } from "../validation/url";

const SUGGESTION_TIMEOUT_MS = 30_000;

const VALIDATION_MESSAGE = "The AI response could not be validated.";

const relevanceSchema = z.enum(["high", "medium", "low"]);

const rawCompetitorSuggestionSchema = z
	.object({
		name: z.string().trim().min(2).max(120),
		websiteUrl: z.string().trim().min(1).max(2048),
		explanation: z.string().trim().min(10).max(500),
		relevance: relevanceSchema,
	})
	.strict();

const competitorResponseSchema = z
	.object({
		competitors: z.array(rawCompetitorSuggestionSchema).min(1).max(5),
	})
	.strict();

const promptCategorySchema = z.enum(["buyer_intent", "comparison", "discovery", "informational"]);

const rawPromptSuggestionSchema = z
	.object({
		text: z.string().trim().min(1).max(320),
		category: promptCategorySchema,
		rationale: z.string().trim().min(10).max(300),
	})
	.strict();

const promptResponseSchema = z
	.object({
		prompts: z.array(rawPromptSuggestionSchema).length(FREE_AUDIT_PROMPT_COUNT),
	})
	.strict();

type StructuredRunner = (input: ProviderInput & { maxOutputTokens?: number }) => Promise<ProviderOutcome>;

type WebsiteFetcher = (url: string, options?: SafeFetchOptions) => Promise<FetchResult>;

export type AiSuggestionDependencies = {
	runStructured?: StructuredRunner;
	fetchWebsite?: WebsiteFetcher;
};

function profileSummary(profile: BrandProfile | null): string {
	if (!profile) return "The website profile could not be confirmed.";

	return [
		`Brand name: ${profile.name || "unconfirmed"}`,
		`Category: ${profile.category || "unconfirmed"}`,
		`Description: ${profile.description || "unconfirmed"}`,
		`Products: ${profile.products.join(", ") || "none identified"}`,
		`Services: ${profile.services.join(", ") || "none identified"}`,
	].join("\n");
}

function buildProviderInput(
	prompt: string,
	input: { brandDetails: { websiteUrl: string; country: string }; brandProfile: BrandProfile | null },
): ProviderInput & { maxOutputTokens: number } {
	return {
		brandName: input.brandProfile?.name ?? "",
		countryCode: null,
		model: "",
		platformId: "ai-suggestions",
		prompt,
		timeoutMs: SUGGESTION_TIMEOUT_MS,
		websiteUrl: input.brandDetails.websiteUrl,
		maxOutputTokens: 4_000,
	};
}

function extractJson(text: string): string {
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
	const candidate = fenced?.[1] ?? text;
	const start = candidate.indexOf("{");
	const end = candidate.lastIndexOf("}");

	if (start < 0 || end <= start) {
		throw new ProviderRequestError("data_validation", VALIDATION_MESSAGE, false);
	}

	return candidate.slice(start, end + 1);
}

function parseStructured<T>(text: string, schema: z.ZodType<T>): T {
	let raw: unknown;
	try {
		raw = JSON.parse(extractJson(text));
	} catch (error) {
		if (error instanceof ProviderRequestError) throw error;
		throw new ProviderRequestError("data_validation", VALIDATION_MESSAGE, false);
	}

	const result = schema.safeParse(raw);
	if (!result.success) throw new ProviderRequestError("data_validation", VALIDATION_MESSAGE, false);
	return result.data;
}

function collapse(value: string): string {
	return value.replace(/\s+/gu, " ").trim();
}

function normalizeComparisonValue(value: string): string {
	return value
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
}

function normalizePageText(html: string): string {
	return collapse(
		html
			.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/giu, " ")
			.replace(/<[^>]+>/gu, " ")
			.replace(/&amp;/giu, "&")
			.replace(/&quot;/giu, '"')
			.replace(/&#39;|&apos;/giu, "'")
			.replace(/&nbsp;/giu, " "),
	).slice(0, 20_000);
}

type WebsiteVerification = Pick<AiCompetitorSuggestion, "verified" | "verificationMessage">;

async function verifyWebsite(
	name: string,
	websiteUrl: string,
	fetchWebsite: WebsiteFetcher,
): Promise<WebsiteVerification> {
	let normalized: ReturnType<typeof normalizeAuditUrl>;
	try {
		normalized = normalizeAuditUrl(websiteUrl);
	} catch (error) {
		if (error instanceof InvalidAuditUrlError) {
			return { verified: false, verificationMessage: `Website URL was rejected: ${error.message}` };
		}
		throw error;
	}

	const result = await fetchWebsite(normalized.normalized, {
		allowedContentTypes: ["text/html", "application/xhtml+xml"],
		maxBytes: 200_000,
		timeoutMs: 8_000,
	});

	if (!result.ok) {
		return { verified: false, verificationMessage: `Website could not be reached (${result.error.code}).` };
	}
	if (result.status < 200 || result.status >= 300) {
		return { verified: false, verificationMessage: `Website returned HTTP ${result.status}.` };
	}

	const pageText = normalizePageText(result.body);
	const expectedName = normalizeComparisonValue(name);
	const hostRoot = normalized.host.replace(/^www\./u, "").split(".")[0] ?? "";
	const comparableHost = normalizeComparisonValue(hostRoot);
	const hostSignal = comparableHost.length >= 4 ? normalizeComparisonValue(pageText).includes(comparableHost) : false;
	const nameSignal = expectedName.length >= 3 ? normalizeComparisonValue(pageText).includes(expectedName) : false;

	if (!hostSignal && !nameSignal) {
		return {
			verified: false,
			verificationMessage: "Website is reachable, but its content did not confirm this name or domain.",
		};
	}

	return {
		verified: true,
		verificationMessage: "Website is reachable and its content matches the name or domain signal.",
	};
}

function competitorPrompt(input: CompetitorSuggestionInput): string {
	return [
		"You suggest competitor brands for an AI visibility audit.",
		'Return only JSON shaped as {"competitors":[{"name":"...","websiteUrl":"https://...","explanation":"...","relevance":"high|medium|low"}]}.',
		"Return at least one and at most five suggestions. Do not include the target brand.",
		"Use only real companies you are confident exist. Do not invent companies or URLs.",
		"Website URLs must be plausible public homepages. Each explanation must say why the company is a relevant competitor in this market.",
		"",
		`Target brand: ${input.brandProfile?.name || "unconfirmed"}`,
		`Target website: ${input.brandDetails.websiteUrl}`,
		`Target country: ${input.brandDetails.country || "unconfirmed"}`,
		profileSummary(input.brandProfile),
	].join("\n");
}

function promptSuggestionPrompt(input: PromptSuggestionInput): string {
	const competitors = input.competitors
		.map((competitor) => `- ${competitor.name} (${competitor.websiteUrl})`)
		.join("\n");

	return [
		"You suggest questions that buyers ask AI answer engines in a specific market.",
		'Return only JSON shaped as {"prompts":[{"text":"...","category":"buyer_intent|comparison|discovery|informational","rationale":"..."}]}.',
		`Return exactly ${FREE_AUDIT_PROMPT_COUNT} distinct prompts. Include at least one prompt in every category.`,
		"Prompts must be plain questions, at least eight words long, specific to this brand's category, country, products or services, and accepted competitors.",
		"Do not include URLs, brand placeholders, or generic questions that could apply to any market.",
		"The rationale must explain why buyers would ask this question.",
		"",
		`Target brand: ${input.brandProfile?.name || "unconfirmed"}`,
		`Target website: ${input.brandDetails.websiteUrl}`,
		`Target country: ${input.brandDetails.country || "unconfirmed"}`,
		profileSummary(input.brandProfile),
		`Accepted competitors:\n${competitors || "- none provided"}`,
	].join("\n");
}

function isMeaningfulPrompt(text: string): boolean {
	const candidate = collapse(text);
	const words = candidate.split(" ").filter(Boolean);

	if (candidate.length < 18 || candidate.length > 320 || words.length < 8) return false;
	if (/https?:\/\//iu.test(candidate)) return false;
	if (!/\?/u.test(candidate) && !/\b(what|which|how|why|where|when|who|should|compare|recommend)\b/iu.test(candidate)) {
		return false;
	}

	return true;
}

export async function suggestCompetitors(
	input: CompetitorSuggestionInput,
	dependencies: AiSuggestionDependencies = {},
): Promise<AiCompetitorSuggestion[]> {
	const runStructured = dependencies.runStructured ?? runOpenAiStructured;
	const fetchWebsite = dependencies.fetchWebsite ?? safeFetch;
	const outcome = await runStructured(buildProviderInput(competitorPrompt(input), input));
	const parsed = parseStructured(outcome.responseText ?? "", competitorResponseSchema);

	const seenNames = new Set<string>();
	const seenHosts = new Set<string>();
	const suggestions: AiCompetitorSuggestion[] = [];

	for (const candidate of parsed.competitors) {
		const nameKey = normalizeComparisonValue(candidate.name);
		if (!nameKey || seenNames.has(nameKey)) continue;
		seenNames.add(nameKey);

		let host = "";
		try {
			host = normalizeAuditUrl(candidate.websiteUrl).host;
		} catch {
			host = "";
		}
		if (host) {
			if (seenHosts.has(host)) continue;
			seenHosts.add(host);
		}

		const verification = await verifyWebsite(candidate.name, candidate.websiteUrl, fetchWebsite);
		suggestions.push({
			id: crypto.randomUUID(),
			name: candidate.name,
			websiteUrl: candidate.websiteUrl,
			explanation: candidate.explanation,
			relevance: candidate.relevance as AiSuggestionRelevance,
			...verification,
		});
	}

	if (suggestions.length === 0) {
		throw new ProviderRequestError("data_validation", VALIDATION_MESSAGE, false);
	}

	return suggestions;
}

export async function suggestPrompts(
	input: PromptSuggestionInput,
	existingPrompts: readonly string[],
	dependencies: AiSuggestionDependencies = {},
): Promise<AiPromptSuggestion[]> {
	const runStructured = dependencies.runStructured ?? runOpenAiStructured;
	const outcome = await runStructured(buildProviderInput(promptSuggestionPrompt(input), input));
	const parsed = parseStructured(outcome.responseText ?? "", promptResponseSchema);

	const seen = new Set(existingPrompts.map(normalizeComparisonValue));
	const suggestions: AiPromptSuggestion[] = [];

	for (const candidate of parsed.prompts) {
		const text = collapse(candidate.text);
		const key = normalizeComparisonValue(text);
		if (!key || seen.has(key) || !isMeaningfulPrompt(text)) continue;
		seen.add(key);
		suggestions.push({
			id: crypto.randomUUID(),
			text,
			category: candidate.category as AiPromptSuggestionCategory,
			rationale: candidate.rationale,
		});
	}

	const categories = new Set<AiPromptSuggestionCategory>(suggestions.map((suggestion) => suggestion.category));
	const requiredCategories: AiPromptSuggestionCategory[] = ["buyer_intent", "comparison", "discovery", "informational"];
	if (suggestions.length === 0 || requiredCategories.some((category) => !categories.has(category))) {
		throw new ProviderRequestError("data_validation", VALIDATION_MESSAGE, false);
	}

	return suggestions;
}
