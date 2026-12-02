import { describe, expect, it, vi } from "vitest";
import type { BrandDetails, BrandProfile } from "../../lib/audit-types";
import { type ProviderOutcome, ProviderRequestError } from "../providers/types";
import type { FetchResult } from "../security/ssrf";
import { suggestCompetitors, suggestPrompts } from "./ai-suggestions";

const brandDetails: BrandDetails = {
	websiteUrl: "https://northstar.example",
	country: "Australia",
	contactEmail: "hello@example.com",
};

const brandProfile: BrandProfile = {
	name: "Northstar",
	category: "Building management software",
	description: "Software for building compliance and maintenance records.",
	products: ["Compliance register"],
	services: ["Implementation support"],
};

function outcome(responseText: string): ProviderOutcome {
	return {
		status: "succeeded",
		executionSource: "test",
		responseText,
		citationUrls: [],
		usage: {},
		model: "test-model",
		retryable: false,
		providerMetadata: {},
		startedAt: new Date(),
		finishedAt: new Date(),
	};
}

function reachablePage(body: string): FetchResult {
	return {
		ok: true,
		url: "https://rival.example",
		finalUrl: "https://rival.example",
		status: 200,
		contentType: "text/html",
		body,
		redirects: 0,
	};
}

describe("suggestCompetitors", () => {
	it("validates provider output and verifies websites before returning suggestions", async () => {
		const runStructured = vi.fn(async () =>
			outcome(
				JSON.stringify({
					competitors: [
						{
							name: "Rival Systems",
							websiteUrl: "https://rival.example",
							explanation: "They sell building compliance software in the same market.",
							relevance: "high",
						},
						{
							name: "Rival Systems",
							websiteUrl: "https://rival.example",
							explanation: "They sell building compliance software in the same market.",
							relevance: "high",
						},
					],
				}),
			),
		);
		const fetchWebsite = vi.fn(async () => reachablePage("<html><body>Rival Systems building software</body></html>"));

		const suggestions = await suggestCompetitors({ brandDetails, brandProfile }, { runStructured, fetchWebsite });

		expect(suggestions).toHaveLength(1);
		expect(suggestions[0]).toMatchObject({
			name: "Rival Systems",
			websiteUrl: "https://rival.example",
			verified: true,
			relevance: "high",
		});
		expect(fetchWebsite).toHaveBeenCalledTimes(1);
	});

	it("does not mark a suggestion as verified when the website check fails", async () => {
		const runStructured = vi.fn(async () =>
			outcome(
				JSON.stringify({
					competitors: [
						{
							name: "Rival Systems",
							websiteUrl: "https://rival.example",
							explanation: "They sell building compliance software in the same market.",
							relevance: "medium",
						},
					],
				}),
			),
		);
		const fetchWebsite = vi.fn(
			async (): Promise<FetchResult> => ({
				ok: false,
				finalUrl: "https://rival.example",
				error: { code: "network", message: "unreachable" },
			}),
		);

		const suggestions = await suggestCompetitors({ brandDetails, brandProfile }, { runStructured, fetchWebsite });

		expect(suggestions[0]?.verified).toBe(false);
	});

	it("rejects unusable provider output", async () => {
		const runStructured = vi.fn(async () => outcome("not json"));
		const fetchWebsite = vi.fn(async () => reachablePage(""));

		await expect(
			suggestCompetitors({ brandDetails, brandProfile }, { runStructured, fetchWebsite }),
		).rejects.toBeInstanceOf(ProviderRequestError);
		expect(fetchWebsite).not.toHaveBeenCalled();
	});
});

describe("suggestPrompts", () => {
	it("drops weak prompts and requires all categories", async () => {
		const runStructured = vi.fn(async () =>
			outcome(
				JSON.stringify({
					prompts: [
						{
							text: "Which building management software suits self-managed strata in Australia?",
							category: "buyer_intent",
							rationale: "Buyers compare options before they shortlist vendors.",
						},
						{
							text: "How do compliance records compare across building management platforms?",
							category: "comparison",
							rationale: "Buyers want a practical side-by-side view.",
						},
						{
							text: "What tools do Australian strata managers recommend for maintenance?",
							category: "discovery",
							rationale: "Buyers look for recommendations from peers.",
						},
						{
							text: "Why do building managers need an audit trail for compliance?",
							category: "informational",
							rationale: "Buyers research the value of compliance records.",
						},
						{
							text: "best software",
							category: "discovery",
							rationale: "This prompt is too generic to be useful.",
						},
					],
				}),
			),
		);

		const suggestions = await suggestPrompts(
			{
				brandDetails,
				brandProfile,
				competitors: [{ name: "Rival Systems", websiteUrl: "https://rival.example" }],
			},
			[],
			{ runStructured },
		);

		expect(suggestions).toHaveLength(4);
		expect(new Set(suggestions.map((suggestion) => suggestion.category)).size).toBe(4);
	});

	it("rejects suggestions when a required category is missing", async () => {
		const runStructured = vi.fn(async () =>
			outcome(
				JSON.stringify({
					prompts: [
						{
							text: "Which building management software suits self-managed strata in Australia?",
							category: "buyer_intent",
							rationale: "Buyers compare options before they shortlist vendors.",
						},
					],
				}),
			),
		);

		await expect(
			suggestPrompts({ brandDetails, brandProfile, competitors: [] }, [], { runStructured }),
		).rejects.toBeInstanceOf(ProviderRequestError);
	});
});
