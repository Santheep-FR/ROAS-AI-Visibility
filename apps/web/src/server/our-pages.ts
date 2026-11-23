import { createServerFn } from "@tanstack/react-start";
import { db } from "@workspace/lib/db/db";
import { loadRawOutputs } from "@workspace/lib/db/runs";
import { citations } from "@workspace/lib/db/schema";
import { extractorFor, extractTextContent } from "@workspace/lib/text-extraction";
import { inArray, sql } from "drizzle-orm";
import { queryPg, scopeFilter } from "@/lib/analytics-sql";
import {
	buildOurPageAnalysis,
	type OurPageCitationInput,
	type OurPageRunInput,
	unique,
} from "@/lib/our-pages-analysis";
import { requireBrandReader } from "@/server/brand-reader.server";
import { resolveCitationScope } from "@/server/citation-scope";
import { citationFiltersSchema } from "@/server/citations";

const ourPagesSchema = citationFiltersSchema;

interface ScopedRunRow {
	runId: string;
	promptId: string;
	question: string;
	model: string;
	provider: string | null;
	version: string;
	webSearchEnabled: boolean;
	createdAt: Date;
	brandMentioned: boolean | null;
	answerText: string | null;
	competitorsMentioned: string[] | null;
}

const CHUNK_SIZE = 500;

async function citationsForRuns(runIds: readonly string[]): Promise<Map<string, OurPageCitationInput[]>> {
	const byRun = new Map<string, OurPageCitationInput[]>();
	for (let start = 0; start < runIds.length; start += CHUNK_SIZE) {
		const chunk = runIds.slice(start, start + CHUNK_SIZE);
		if (chunk.length === 0) continue;
		const rows = await db
			.select({
				id: citations.id,
				promptRunId: citations.promptRunId,
				url: citations.url,
				domain: citations.domain,
				title: citations.title,
				citationIndex: citations.citationIndex,
			})
			.from(citations)
			.where(inArray(citations.promptRunId, chunk));
		for (const row of rows) {
			const item: OurPageCitationInput = {
				id: row.id,
				url: row.url,
				domain: row.domain,
				title: row.title,
				citationIndex: row.citationIndex,
			};
			const group = byRun.get(row.promptRunId) ?? [];
			group.push(item);
			byRun.set(row.promptRunId, group);
		}
	}
	return byRun;
}

export const getOurPagesMatrixFn = createServerFn({ method: "GET" })
	.validator(ourPagesSchema)
	.handler(async ({ data }) => {
		await requireBrandReader(data.brandId);

		const { scope, allPrompts, brandDomains, days } = await resolveCitationScope(data);

		const promptTags: Record<string, string[]> = Object.fromEntries(
			allPrompts.map((prompt) => [prompt.id, [...prompt.tags, ...prompt.systemTags]]),
		);
		const availableTags = unique(allPrompts.flatMap((prompt) => [...prompt.tags, ...prompt.systemTags])).sort((a, b) =>
			a.localeCompare(b),
		);

		const empty = buildOurPageAnalysis({
			runs: [],
			promptIds: scope.promptIds,
			promptTags,
			brandDomains: [...brandDomains],
		});
		if (scope.promptIds.length === 0) {
			return { ...empty, availableTags, range: { from: scope.from, to: scope.to, days } };
		}

		const scopedRuns = await queryPg<ScopedRunRow>(sql`
			WITH scoped AS (
				SELECT
					pr.id AS "runId",
					pr.prompt_id AS "promptId",
					p.value AS "question",
					pr.model AS "model",
					pr.provider AS "provider",
					pr.version AS "version",
					pr.web_search_enabled AS "webSearchEnabled",
					pr.created_at AS "createdAt",
					rm.brand_mentioned AS "brandMentioned",
					re.text_content AS "answerText",
					rm.competitors_mentioned AS "competitorsMentioned"
				FROM prompt_runs pr
				JOIN prompts p ON p.id = pr.prompt_id
				LEFT JOIN run_extractions re ON re.run_id = pr.id
				LEFT JOIN run_mentions rm ON rm.run_id = pr.id
				WHERE ${scopeFilter(scope, { time: "created_at", alias: "pr" })}
			),
			latest AS (
				SELECT DISTINCT ON ("promptId", "model") *
				FROM scoped
				ORDER BY "promptId", "model", "createdAt" DESC, "runId" DESC
			)
			SELECT * FROM latest ORDER BY "createdAt" DESC, "runId"
		`);

		const citationMap = await citationsForRuns(scopedRuns.map((row) => row.runId));
		const missingText = scopedRuns.filter((row) => !row.answerText);
		const rawOutputs = missingText.length
			? await loadRawOutputs(
					db,
					missingText.map((row) => row.runId),
				)
			: new Map<string, unknown>();

		const runs: OurPageRunInput[] = scopedRuns.map((row) => ({
			runId: row.runId,
			promptId: row.promptId,
			question: row.question,
			model: row.model,
			provider: row.provider,
			createdAt: new Date(row.createdAt).toISOString(),
			brandMentioned: row.brandMentioned ?? null,
			answerText: row.answerText || extractTextContent(rawOutputs.get(row.runId), extractorFor(row)),
			competitorsMentioned: row.competitorsMentioned ?? [],
			citations: citationMap.get(row.runId) ?? [],
		}));

		const analysis = buildOurPageAnalysis({
			runs,
			promptIds: scope.promptIds,
			promptTags,
			brandDomains: [...brandDomains],
		});

		return {
			...analysis,
			availableTags,
			range: { from: scope.from, to: scope.to, days },
		};
	});
