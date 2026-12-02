import { and, eq } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import { auditResearchResults } from "../db/schema";
import { sha256Hex } from "../lib/crypto";
import { safeFetch } from "../security/ssrf";
import { consumeReservation, getBudgetSummary, reserveBudget } from "./budget";
import { hasSuccessfulCheckpoint, saveCheckpoint } from "./checkpoints";
import { type CrawlPageRecord, crawlPages, type FetchPage } from "./crawler";
import type { FrozenExecutionConfig } from "./execution-config";

export type ResearchDependencies = {
	fetchPage?: FetchPage;
};

export type ResearchSummary = {
	customerProvided: number;
	websiteSources: number;
	failedSources: number;
	pages: CrawlPageRecord[];
};

function extractTitle(html: string): string | undefined {
	const match = /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(html);
	return match?.[1]?.replace(/\s+/gu, " ").trim().slice(0, 240) || undefined;
}

type ResearchSubject = {
	type: "target" | "competitor";
	name: string;
	url: string;
	host: string;
	position: number;
};

async function loadCompletedResearch(db: AuditDb, config: FrozenExecutionConfig): Promise<ResearchSummary | null> {
	const checkpointKey = "research:primary-sources";
	if (!(await hasSuccessfulCheckpoint(db, config.auditId, checkpointKey))) return null;
	const rows = await db.select().from(auditResearchResults).where(eq(auditResearchResults.auditId, config.auditId));
	return {
		customerProvided: rows.filter((row) => row.trustLevel === "customer_provided").length,
		websiteSources: rows.filter((row) => row.trustLevel === "website_derived").length,
		failedSources: 0,
		pages: [],
	};
}

function buildResearchSubjects(config: FrozenExecutionConfig): ResearchSubject[] {
	return [
		{
			type: "target",
			name: config.brand.name,
			url: config.brand.websiteUrl,
			host: config.brand.websiteHost,
			position: 1,
		},
		...config.competitors
			.filter((competitor) => Boolean(competitor.websiteUrl))
			.map((competitor, index) => ({
				type: "competitor" as const,
				name: competitor.name,
				url: competitor.websiteUrl,
				host: competitor.websiteHost,
				position: index + 2,
			})),
	];
}

async function persistCustomerProvidedSubjects(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	subjects: readonly ResearchSubject[],
): Promise<void> {
	for (const subject of subjects) {
		const [existing] = await db
			.select({ id: auditResearchResults.id })
			.from(auditResearchResults)
			.where(
				and(
					eq(auditResearchResults.auditId, config.auditId),
					eq(auditResearchResults.subjectType, subject.type),
					eq(auditResearchResults.subjectName, subject.name),
					eq(auditResearchResults.trustLevel, "customer_provided"),
				),
			)
			.limit(1);
		if (existing) continue;

		await db.insert(auditResearchResults).values({
			auditId: config.auditId,
			configId: config.configId,
			jobId,
			subjectType: subject.type,
			subjectName: subject.name,
			trustLevel: "customer_provided",
			sourceUrl: subject.url || null,
			sourceHost: subject.host || null,
			contentText: `${subject.name}${subject.host ? ` — ${subject.host}` : ""}`,
			extractedFactsJson: {
				name: subject.name,
				websiteUrl: subject.url,
				websiteHost: subject.host,
			},
			verified: true,
			executionSource: "customer_provided",
		});
	}
}

function createBudgetedFetchPage(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	dependencies: ResearchDependencies,
): FetchPage {
	const attemptNumbers = new Map<string, number>();
	return async (url, options) => {
		const key = `crawl:${sha256Hex(url)}`;
		const httpAttemptNumber = (attemptNumbers.get(key) ?? 0) + 1;
		attemptNumbers.set(key, httpAttemptNumber);
		const reservation = await reserveBudget(db, {
			auditId: config.auditId,
			configId: config.configId,
			jobId,
			logicalOperationKey: key,
			httpAttemptNumber,
			operationType: "crawl",
			provider: "public_website_crawler",
			requests: 1,
			estimatedCostCents: 0,
		});
		const startedAt = new Date();
		try {
			const result = await (dependencies.fetchPage ? dependencies.fetchPage(url, options) : safeFetch(url, options));
			await consumeReservation(db, reservation.id, {
				success: result.ok,
				httpStatus: result.ok ? result.status : result.error.status,
				errorCode: result.ok ? undefined : result.error.code,
				startedAt,
				finishedAt: new Date(),
				actualCostCents: null,
			});
			return result;
		} catch (error) {
			await consumeReservation(db, reservation.id, {
				success: false,
				errorCode: error instanceof Error ? error.name : "unknown",
				startedAt,
				finishedAt: new Date(),
				actualCostCents: null,
			});
			throw error;
		}
	};
}

async function hasReusableTargetResearch(db: AuditDb, config: FrozenExecutionConfig): Promise<boolean> {
	const [row] = await db
		.select({ id: auditResearchResults.id })
		.from(auditResearchResults)
		.where(
			and(
				eq(auditResearchResults.auditId, config.auditId),
				eq(auditResearchResults.subjectType, "target"),
				eq(auditResearchResults.trustLevel, "website_derived"),
				eq(auditResearchResults.executionSource, "brand_discovery"),
			),
		)
		.limit(1);
	return Boolean(row);
}

async function crawlResearchSubject(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	subject: ResearchSubject,
	fetchPage: FetchPage,
): Promise<{ pages: CrawlPageRecord[]; failedSources: number }> {
	if (!subject.url) return { pages: [], failedSources: 0 };
	if (subject.type === "target" && (await hasReusableTargetResearch(db, config))) {
		return { pages: [], failedSources: 0 };
	}
	const pages = await crawlPages({
		urls: [subject.url],
		maxDepth: config.limits.crawlMaxDepth,
		maxPages: Math.min(config.limits.crawlMaxPages, 1),
		maxRedirects: config.limits.crawlMaxRedirects,
		maxBytes: config.limits.crawlMaxResponseBytes,
		sameOrigin: true,
		fetchPage,
	});
	let failedSources = 0;
	for (const page of pages) {
		if (page.error) {
			failedSources += 1;
			continue;
		}
		await db.insert(auditResearchResults).values({
			auditId: config.auditId,
			configId: config.configId,
			jobId,
			subjectType: subject.type,
			subjectName: subject.name,
			trustLevel: "website_derived",
			sourceUrl: page.finalUrl,
			sourceHost: subject.host || null,
			title: page.title ?? extractTitle(page.text),
			contentText: page.text.slice(0, 20_000),
			extractedFactsJson: { fetchedAt: page.fetchedAt },
			verified: true,
			executionSource: "public_website_crawler",
		});
	}
	return { pages, failedSources };
}

function summarizeResearch(
	subjects: readonly ResearchSubject[],
	pages: readonly CrawlPageRecord[],
	failedSources: number,
): ResearchSummary {
	return {
		customerProvided: subjects.length,
		websiteSources: pages.filter((page) => !page.error).length,
		failedSources,
		pages: [...pages],
	};
}

async function recordResearchCheckpoint(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	summary: ResearchSummary,
): Promise<void> {
	await saveCheckpoint(db, {
		auditId: config.auditId,
		configId: config.configId,
		jobId,
		checkpointKey: "research:primary-sources",
		stage: "research",
		status: summary.failedSources > 0 && summary.websiteSources === 0 ? "failure" : "success",
		attemptCount: 1,
		payloadJson: {
			customerProvided: summary.customerProvided,
			websiteSources: summary.websiteSources,
			failedSources: summary.failedSources,
		},
	});
}

export async function runResearch(
	db: AuditDb,
	config: FrozenExecutionConfig,
	jobId: string,
	dependencies: ResearchDependencies = {},
): Promise<ResearchSummary> {
	const completed = await loadCompletedResearch(db, config);
	if (completed) return completed;

	const subjects = buildResearchSubjects(config);
	await persistCustomerProvidedSubjects(db, config, jobId, subjects);
	const fetchPage = createBudgetedFetchPage(db, config, jobId, dependencies);
	const pages: CrawlPageRecord[] = [];
	let failedSources = 0;
	for (const subject of subjects) {
		const result = await crawlResearchSubject(db, config, jobId, subject, fetchPage);
		pages.push(...result.pages);
		failedSources += result.failedSources;
	}

	const summary = summarizeResearch(subjects, pages, failedSources);
	await recordResearchCheckpoint(db, config, jobId, summary);
	const budget = await getBudgetSummary(db, config.auditId);
	void budget;
	return summary;
}
