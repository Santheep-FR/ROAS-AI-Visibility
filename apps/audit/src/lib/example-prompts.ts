import type { BrandDetails, BrandProfile } from "./audit-types";

export const DEFAULT_PROMPTS = [
	"Which brands are most recommended in this category?",
	"What should buyers look for when choosing a provider in this category?",
	"Which sources are cited most often when comparing options in this category?",
	"What are common pitfalls to avoid when choosing a provider in this category?",
	"How do buyers compare pricing and value across providers in this category?",
] as const;

export function getExamplePrompts(details: BrandDetails, profile: BrandProfile | null = null): string[] {
	const category = profile?.category.trim() || "this category";
	const country = details.country.trim() || "the target country";
	const focus = profile?.products[0] || profile?.services[0] || "";

	return [
		`Which ${category} brands are most recommended in ${country}?`,
		`What are the best ${category} options in ${country}?`,
		focus
			? `What should buyers look for when choosing ${focus} from a ${category} provider?`
			: `What should buyers look for when choosing a ${category} provider?`,
		`Which sources are cited most often when comparing ${category} options?`,
		`How do buyers compare pricing and value across ${category} options in ${country}?`,
	];
}
