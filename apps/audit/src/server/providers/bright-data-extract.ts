import { asArray, isRecord, type JsonRecord, readString } from "./json";
import { ProviderRequestError } from "./types";

export type BrightDataPlatform = "chatgpt" | "google-ai-mode" | "gemini";

export type ExtractedBrightDataContent = {
	text: string;
	answerHtml: string | null;
	answerTextMarkdown: string | null;
	citationUrls: string[];
	citations: unknown[];
	supportingSources: unknown[];
	linksAttached: unknown[];
	rawRecord: JsonRecord;
	vendorErrorRecords: JsonRecord[];
	model: string | null;
	country: string | null;
	prompt: string | null;
	index: unknown;
};

function hasAnswer(record: JsonRecord): boolean {
	return Boolean(
		readString(record.answer_text) || readString(record.answer_text_markdown) || readString(record.answer_html),
	);
}

function selectRecord(records: unknown[], prompt: string, triggerIndex?: number): JsonRecord {
	const candidates = records.filter(isRecord);
	const matched = candidates.filter(
		(record) => record.index === triggerIndex && readString(record.prompt) === prompt && hasAnswer(record),
	);
	if (triggerIndex === undefined || matched.length !== 1) {
		throw new ProviderRequestError(
			"data_validation",
			"Bright Data did not return exactly one answer for the requested index and prompt.",
			false,
		);
	}
	return matched[0] as JsonRecord;
}

function entriesFor(record: JsonRecord, fields: readonly string[]): unknown[] {
	const entries: unknown[] = [];
	for (const field of fields) {
		const value = record[field];
		if (Array.isArray(value)) entries.push(...value);
		else if (value !== undefined && value !== null) entries.push(value);
	}
	return entries;
}

function urlFromFields(value: Record<string, unknown>, fields: readonly string[]): string | undefined {
	for (const field of fields) {
		const url = readString(value[field]);
		if (url) return url;
	}
	return undefined;
}

function urlFromNestedFields(value: Record<string, unknown>): string | undefined {
	for (const field of ["url_citation", "source", "citation", "item"]) {
		const nested = value[field];
		if (isRecord(nested)) {
			const url = urlFromFields(nested, ["url", "link", "href"]);
			if (url) return url;
		}
	}
	return undefined;
}

function urlFromEntry(value: unknown, depth = 0): string | undefined {
	if (typeof value === "string") return value;
	if (!isRecord(value)) return undefined;
	const direct = urlFromFields(value, ["url", "link", "href", "source_url", "target"]);
	if (direct) return direct;
	const nested = urlFromNestedFields(value);
	if (nested) return nested;
	if (depth >= 2) return undefined;
	for (const child of Object.values(value)) {
		const url = urlFromEntry(child, depth + 1);
		if (url) return url;
	}
	return undefined;
}

function normalizeUrl(value: string): string | undefined {
	try {
		const url = new URL(value);
		if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
		return url.href;
	} catch {
		return undefined;
	}
}

function collectUrls(entries: unknown[]): string[] {
	const seen = new Set<string>();
	const urls: string[] = [];
	for (const entry of entries) {
		const url = normalizeUrl(urlFromEntry(entry) ?? "");
		if (!url || seen.has(url)) continue;
		seen.add(url);
		urls.push(url);
	}
	return urls;
}

function answerTextFrom(record: JsonRecord): string {
	const text = readString(record.answer_text) ?? readString(record.answer_text_markdown);
	if (text) return text.trim();
	const html = readString(record.answer_html);
	if (!html) return "";
	return html
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, "")
		.replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, "")
		.replace(/<[^>]+>/gu, " ")
		.replace(/&nbsp;/giu, " ")
		.replace(/&amp;/giu, "&")
		.replace(/&lt;/giu, "<")
		.replace(/&gt;/giu, ">")
		.replace(/\s+/gu, " ")
		.trim();
}

export function extractBrightDataContent(
	records: unknown[],
	prompt: string,
	platform: BrightDataPlatform,
	triggerIndex?: number,
): ExtractedBrightDataContent {
	const rawRecord = selectRecord(records, prompt, triggerIndex);
	const vendorErrorRecords = records.filter(isRecord).filter((record) => record !== rawRecord);
	const citations = entriesFor(rawRecord, ["citations"]);
	const supportingSources = entriesFor(rawRecord, [
		"supporting_sources",
		"search_sources",
		"search_sources_more",
		"citations_mapping",
		"references",
	]);
	const linksAttached = entriesFor(rawRecord, ["links_attached"]);
	const text = answerTextFrom(rawRecord);
	if (!text) {
		throw new ProviderRequestError("data_validation", `Bright Data returned no ${platform} answer text.`, false);
	}

	return {
		text,
		answerHtml: readString(rawRecord.answer_html) ?? null,
		answerTextMarkdown: readString(rawRecord.answer_text_markdown) ?? null,
		citationUrls: collectUrls([...citations, ...supportingSources, ...linksAttached]),
		citations,
		supportingSources,
		linksAttached,
		rawRecord,
		vendorErrorRecords,
		model: readString(rawRecord.model) ?? null,
		country: readString(rawRecord.country) ?? null,
		prompt: readString(rawRecord.prompt) ?? null,
		index: rawRecord.index ?? null,
	};
}
