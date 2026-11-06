import type { ModelConfig } from "./types";

/**
 * Whether this target can localize a run to a country. This is a request
 * capability, not a claim that the provider uses a physical proxy in that country.
 * Anything not listed is refused when a country is set, so the answer is not
 * stored as a country-targeted result.
 */
/** `webSearch` null means the capability does not depend on web search. */
export const COUNTRY_TARGETED_TARGETS: readonly { model: string; provider: string; webSearch: boolean | null }[] = [
	{ model: "chatgpt", provider: "brightdata", webSearch: null },
	{ model: "gemini", provider: "brightdata", webSearch: null },
	{ model: "google-ai-mode", provider: "brightdata", webSearch: null },
	{ model: "claude", provider: "anthropic-api", webSearch: true },
];

export function supportsCountryTargeting(config: Pick<ModelConfig, "model" | "provider" | "webSearch">): boolean {
	if (config.provider === "dataforseo" || config.model === "perplexity" || config.model === "copilot") return false;
	return COUNTRY_TARGETED_TARGETS.some(
		(target) =>
			target.model === config.model &&
			target.provider === config.provider &&
			(target.webSearch === null || target.webSearch === config.webSearch),
	);
}

/** No-op for an unscoped run. A country the target cannot localize fails the run. */
export function assertCountryTargeting(
	config: Pick<ModelConfig, "model" | "provider" | "webSearch">,
	country: string | null,
): void {
	if (!country) return;
	if (!supportsCountryTargeting(config)) {
		throw new Error(`${config.model}:${config.provider} cannot collect a country-targeted run`);
	}
}
