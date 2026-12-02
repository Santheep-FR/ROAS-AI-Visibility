import type { BrandDetails, BrandProfile, Competitor } from "./audit-types";
import { findCountry } from "./countries";
import { FREE_AUDIT_PROMPT_COUNT } from "./free-audit";

export const MAX_COMPETITORS = 5;
export const MAX_PROMPTS = FREE_AUDIT_PROMPT_COUNT;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type BrandDetailsErrors = Partial<Record<keyof BrandDetails, string>>;
export type BrandProfileErrors = Partial<Record<keyof BrandProfile, string>>;
export type CompetitorFieldErrors = { name?: string; websiteUrl?: string };
export type CompetitorDraftErrors = CompetitorFieldErrors & { form?: string };
export type CompetitorErrors = { form?: string; items: Record<string, CompetitorFieldErrors> };
export type PromptErrors = { form?: string; items: Record<number, string> };

export function isValidWebsiteUrl(value: string) {
	try {
		const url = new URL(value.trim());
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
}

export function isValidEmail(value: string) {
	return EMAIL_PATTERN.test(value.trim());
}

export function validateBrandDetails(details: BrandDetails): BrandDetailsErrors {
	const errors: BrandDetailsErrors = {};

	if (!details.websiteUrl.trim()) {
		errors.websiteUrl = "Website URL is required.";
	} else if (!isValidWebsiteUrl(details.websiteUrl)) {
		errors.websiteUrl = "Enter a full URL, such as https://example.com.";
	}

	if (!details.country.trim()) {
		errors.country = "Target country is required.";
	} else if (!findCountry(details.country)) {
		errors.country = "Select a country from the list.";
	}

	if (!details.contactEmail.trim()) {
		errors.contactEmail = "Contact email is required.";
	} else if (!isValidEmail(details.contactEmail)) {
		errors.contactEmail = "Enter a valid email address.";
	}

	return errors;
}

export function validateBrandProfile(profile: BrandProfile | null): BrandProfileErrors {
	const errors: BrandProfileErrors = {};
	if (!profile?.name.trim()) errors.name = "Brand name is required.";
	if (!profile?.category.trim()) errors.category = "Business category is required.";
	return errors;
}

export function validateCompetitorDraft(name: string, websiteUrl: string): CompetitorDraftErrors {
	const trimmedName = name.trim();
	const trimmedUrl = websiteUrl.trim();
	const errors: CompetitorDraftErrors = {};

	if (!trimmedName && !trimmedUrl) {
		errors.form = "Enter a competitor name or website URL.";
	} else if (trimmedUrl && !isValidWebsiteUrl(trimmedUrl)) {
		errors.websiteUrl = "Enter a full URL, such as https://example.com.";
	}

	return errors;
}

export function isDuplicateCompetitor(competitors: Competitor[], name: string, websiteUrl: string) {
	const normalizedName = name.trim().toLowerCase();
	const normalizedUrl = normalizeWebsiteUrl(websiteUrl);

	return competitors.some((competitor) => {
		const existingName = competitor.name.trim().toLowerCase();
		const existingUrl = normalizeWebsiteUrl(competitor.websiteUrl);

		return (
			(Boolean(normalizedName) && existingName === normalizedName) ||
			(Boolean(normalizedUrl) && existingUrl === normalizedUrl)
		);
	});
}

export function validateCompetitors(competitors: Competitor[]): CompetitorErrors {
	const errors: CompetitorErrors = { items: {} };

	if (competitors.length === 0) {
		errors.form = "Add at least one competitor.";
	} else if (competitors.length > MAX_COMPETITORS) {
		errors.form = `Add no more than ${MAX_COMPETITORS} competitors.`;
	}

	for (const competitor of competitors) {
		const itemErrors: CompetitorFieldErrors = {};

		if (!competitor.name.trim() && !competitor.websiteUrl.trim()) {
			itemErrors.name = "Enter a name or website URL.";
		}

		if (competitor.websiteUrl.trim() && !isValidWebsiteUrl(competitor.websiteUrl)) {
			itemErrors.websiteUrl = "Enter a full URL.";
		}

		if (Object.keys(itemErrors).length > 0) {
			errors.items[competitor.id] = itemErrors;
		}
	}

	return errors;
}

export function validatePrompts(prompts: string[]): PromptErrors {
	const errors: PromptErrors = { items: {} };

	if (prompts.length !== MAX_PROMPTS) {
		errors.form = `Use exactly ${MAX_PROMPTS} prompts.`;
	}

	prompts.forEach((prompt, index) => {
		if (!prompt.trim()) {
			errors.items[index] = "Enter a prompt.";
		}
	});

	return errors;
}

function normalizeWebsiteUrl(value: string) {
	const trimmed = value.trim().toLowerCase();

	if (!trimmed) {
		return "";
	}

	return trimmed.replace(/\/+$/, "");
}
