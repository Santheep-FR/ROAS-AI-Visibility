import { inDomainSet } from "@workspace/lib/citations/domain-categories";

export type OurPageStatus = "linked" | "named_no_link" | "not_named" | "unknown" | "no_answer";

export interface OurPageCitationInput {
	id: string;
	url: string;
	domain: string;
	title: string | null;
	citationIndex: number;
}

export interface OurPageRunInput {
	runId: string;
	promptId: string;
	question: string;
	model: string;
	provider: string | null;
	createdAt: string;
	brandMentioned: boolean | null;
	answerText: string | null;
	competitorsMentioned: string[];
	citations: OurPageCitationInput[];
}

export interface OurPageCitation extends OurPageCitationInput {
	owned: boolean;
}

export interface OurPageAnswer extends Omit<OurPageRunInput, "citations"> {
	citations: OurPageCitation[];
	ownedUrls: string[];
	otherUrls: string[];
}

export interface OurPageCell {
	status: OurPageStatus;
	runId: string | null;
	brandMentioned: boolean | null;
	answerText: string | null;
	ownedUrls: string[];
	ownedCitations: OurPageCitation[];
	otherUrls: string[];
	competitorsMentioned: string[];
	provider: string | null;
	createdAt: string | null;
}

export interface OurPageMatrixRow {
	promptId: string;
	question: string;
	tags: string[];
	cells: Record<string, OurPageCell>;
	isGap: boolean;
	allModelsFailed: boolean;
	answerCount: number;
}

export interface OurPageAnalysis {
	summary: {
		totalAnswers: number;
		answersLinkingOwnedPages: number;
		answersNamingBrand: number;
		totalQuestions: number;
		questionsWithoutOwnedCitations: number;
		trackedQuestions: number;
	};
	models: string[];
	rows: OurPageMatrixRow[];
	gaps: OurPageMatrixRow[];
	answers: OurPageAnswer[];
	availableTags: string[];
}

export function isOwnedCitation(citation: OurPageCitationInput, brandDomains: readonly string[]): boolean {
	return inDomainSet(citation.domain.toLowerCase(), new Set(brandDomains.map((domain) => domain.toLowerCase())));
}

export function statusForAnswer(answer: Pick<OurPageAnswer, "ownedUrls" | "brandMentioned">): OurPageStatus {
	if (answer.ownedUrls.length > 0) return "linked";
	if (answer.brandMentioned === true) return "named_no_link";
	if (answer.brandMentioned === false) return "not_named";
	return "unknown";
}

export function shortenUrl(url: string, maxLength = 44): string {
	let display = url;
	try {
		const parsed = new URL(url);
		display = `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname === "/" ? "" : parsed.pathname}${parsed.search}`;
	} catch {
		display = url.replace(/^https?:\/\//, "");
	}
	return display.length <= maxLength ? display : `${display.slice(0, maxLength - 1)}…`;
}

export function unique(values: readonly string[]): string[] {
	return [...new Set(values)];
}

export function buildOurPageAnalysis(input: {
	runs: readonly OurPageRunInput[];
	promptIds: readonly string[];
	promptTags?: Readonly<Record<string, string[]>>;
	brandDomains: readonly string[];
}): OurPageAnalysis {
	const answers: OurPageAnswer[] = input.runs.map((run) => {
		const citations = run.citations
			.slice()
			.sort((a, b) => a.citationIndex - b.citationIndex || a.url.localeCompare(b.url))
			.map((citation) => ({ ...citation, owned: isOwnedCitation(citation, input.brandDomains) }));
		return {
			...run,
			citations,
			ownedUrls: unique(citations.filter((citation) => citation.owned).map((citation) => citation.url)),
			otherUrls: unique(citations.filter((citation) => !citation.owned).map((citation) => citation.url)),
		};
	});

	const answersByPrompt = new Map<string, OurPageAnswer[]>();
	const modelCounts = new Map<string, number>();
	for (const answer of answers) {
		const group = answersByPrompt.get(answer.promptId) ?? [];
		group.push(answer);
		answersByPrompt.set(answer.promptId, group);
		modelCounts.set(answer.model, (modelCounts.get(answer.model) ?? 0) + 1);
	}

	const models = [...modelCounts.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.map(([model]) => model);

	const rows: OurPageMatrixRow[] = [...answersByPrompt.entries()].map(([promptId, promptAnswers]) => {
		const cells: Record<string, OurPageCell> = {};
		for (const model of models) {
			const answer = promptAnswers.find((item) => item.model === model);
			cells[model] = answer
				? {
						status: statusForAnswer(answer),
						runId: answer.runId,
						brandMentioned: answer.brandMentioned,
						answerText: answer.answerText,
						ownedUrls: answer.ownedUrls,
						ownedCitations: answer.citations.filter((citation) => citation.owned),
						otherUrls: answer.otherUrls,
						competitorsMentioned: answer.competitorsMentioned,
						provider: answer.provider,
						createdAt: answer.createdAt,
					}
				: {
						status: "no_answer",
						runId: null,
						brandMentioned: null,
						answerText: null,
						ownedUrls: [],
						ownedCitations: [],
						otherUrls: [],
						competitorsMentioned: [],
						provider: null,
						createdAt: null,
					};
		}
		const isGap = models.every((model) => cells[model].status !== "linked");
		return {
			promptId,
			question: promptAnswers[0].question,
			tags: input.promptTags?.[promptId] ?? [],
			cells,
			isGap,
			allModelsFailed: isGap && models.every((model) => cells[model].status !== "no_answer"),
			answerCount: promptAnswers.length,
		};
	});

	rows.sort(
		(a, b) =>
			Number(b.allModelsFailed) - Number(a.allModelsFailed) ||
			Number(b.isGap) - Number(a.isGap) ||
			b.answerCount - a.answerCount ||
			a.question.localeCompare(b.question),
	);

	const allTags = unique(rows.flatMap((row) => row.tags)).sort((a, b) => a.localeCompare(b));

	return {
		summary: {
			totalAnswers: answers.length,
			answersLinkingOwnedPages: answers.filter((answer) => answer.ownedUrls.length > 0).length,
			answersNamingBrand: answers.filter((answer) => answer.brandMentioned === true).length,
			totalQuestions: rows.length,
			questionsWithoutOwnedCitations: rows.filter((row) => row.isGap).length,
			trackedQuestions: input.promptIds.length,
		},
		models,
		rows,
		gaps: rows.filter((row) => row.isGap),
		answers: answers.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.runId.localeCompare(b.runId)),
		availableTags: allTags,
	};
}
