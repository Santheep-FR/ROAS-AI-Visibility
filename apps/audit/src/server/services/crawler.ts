import {
	DEFAULT_ALLOWED_CONTENT_TYPES,
	DEFAULT_MAX_BYTES,
	DEFAULT_MAX_REDIRECTS,
	DEFAULT_TIMEOUT_MS,
	type FetchErrorCode,
	type FetchResult,
	type SafeFetchOptions,
	safeFetch,
} from "../security/ssrf";

export type CrawlError = {
	code: FetchErrorCode | "invalid_result";
	message: string;
	status?: number;
	contentType?: string;
	redirects?: number;
};

export type CrawlPageRecord = {
	url: string;
	finalUrl: string;
	title?: string;
	text: string;
	fetchedAt: string;
	error?: CrawlError;
};

export type CrawlAttempt = {
	url: string;
	depth: number;
};

export type FetchPage = (url: string, options?: SafeFetchOptions) => Promise<FetchResult>;

export type CrawlPagesOptions = {
	urls: readonly string[];
	maxDepth?: number;
	maxPages?: number;
	maxRedirects?: number;
	maxBytes?: number;
	timeoutMs?: number;
	allowedContentTypes?: readonly string[];
	sameOrigin?: boolean;
	fetchPage?: FetchPage;
	onAttempt?: (attempt: CrawlAttempt) => void | Promise<void>;
	now?: () => Date;
};

type QueueItem = {
	url: string;
	depth: number;
	origin?: string;
};

type AttemptResult = {
	record: CrawlPageRecord;
	body?: string;
	contentType?: string;
};

const HTML_ENTITIES: Record<string, string> = {
	amp: "&",
	apos: "'",
	gt: ">",
	lt: "<",
	nbsp: " ",
	quot: '"',
};

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function crawlKey(value: string): string {
	try {
		const url = new URL(value);
		url.hash = "";
		return url.toString();
	} catch {
		return value;
	}
}

function readOrigin(value: string): string | undefined {
	try {
		const url = new URL(value);
		if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
		return url.origin;
	} catch {
		return undefined;
	}
}

function initialQueue(urls: readonly string[], maxPages: number): { queue: QueueItem[]; seen: Set<string> } {
	const queue: QueueItem[] = [];
	const seen = new Set<string>();

	for (const value of urls) {
		const key = crawlKey(value);
		if (seen.has(key)) continue;
		seen.add(key);
		queue.push({ url: value, depth: 0, origin: readOrigin(value) });
		if (queue.length >= maxPages) break;
	}

	return { queue, seen };
}

function collapseWhitespace(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

function decodeNumericEntity(code: string, fallback: string): string {
	const lowered = code.toLowerCase();
	const digits = lowered.startsWith("#x") ? code.slice(2) : code.slice(1);
	const point = Number.parseInt(digits, lowered.startsWith("#x") ? 16 : 10);
	if (!Number.isFinite(point) || point < 0 || point > 0x10ffff) return fallback;
	return String.fromCodePoint(point);
}

function decodeHtmlEntities(value: string): string {
	return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
		if (code.startsWith("#")) return decodeNumericEntity(code, entity);
		return HTML_ENTITIES[code.toLowerCase()] ?? entity;
	});
}

function extractTitle(html: string): string | undefined {
	const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
	const inner = match?.[1];
	if (!inner) return undefined;
	const title = collapseWhitespace(decodeHtmlEntities(inner.replace(/<[^>]*>/g, " ")));
	return title || undefined;
}

function extractText(html: string): string {
	const withoutHead = html.replace(/<(head|title)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
	const withoutHidden = withoutHead.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
	const text = collapseWhitespace(decodeHtmlEntities(withoutHidden.replace(/<[^>]*>/g, " ")));
	return text.replace(/\s+([.,!?;:])/g, "$1");
}

function extractLinks(html: string): readonly string[] {
	const links = new Set<string>();
	const pattern = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
	let match: RegExpExecArray | null = pattern.exec(html);
	while (match) {
		const href = decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? "");
		if (href.trim()) links.add(href);
		match = pattern.exec(html);
	}
	return [...links];
}

function resolveDiscoveredUrl(
	href: string,
	base: string,
	origin: string | undefined,
	sameOrigin: boolean,
): string | undefined {
	try {
		const url = new URL(href, base);
		if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
		if (sameOrigin && origin && url.origin !== origin) return undefined;
		url.hash = "";
		return url.toString();
	} catch {
		return undefined;
	}
}

function errorAttempt(url: string, finalUrl: string, fetchedAt: string, error: CrawlError): AttemptResult {
	return { record: { url, finalUrl, text: "", fetchedAt, error } };
}

async function attemptPage(
	url: string,
	fetchPage: FetchPage,
	limits: SafeFetchOptions,
	maxRedirects: number,
	maxBytes: number,
	now: () => Date,
): Promise<AttemptResult> {
	const fetchedAt = now().toISOString();
	let result: FetchResult;
	try {
		result = await fetchPage(url, limits);
	} catch (error) {
		return errorAttempt(url, url, fetchedAt, { code: "network", message: errorMessage(error) });
	}

	if (!result.ok) {
		return errorAttempt(url, result.finalUrl, fetchedAt, { ...result.error });
	}
	if (result.redirects > maxRedirects) {
		return errorAttempt(url, result.finalUrl, fetchedAt, {
			code: "redirect_limit",
			message: "Redirect limit reached",
			redirects: result.redirects,
		});
	}
	if (Buffer.byteLength(result.body, "utf8") > maxBytes) {
		return errorAttempt(url, result.finalUrl, fetchedAt, {
			code: "response_too_large",
			message: "Response exceeded the byte limit",
		});
	}

	const record: CrawlPageRecord = {
		url,
		finalUrl: result.finalUrl,
		text: extractText(result.body),
		fetchedAt,
	};
	const title = extractTitle(result.body);
	if (title !== undefined) record.title = title;
	return { record, body: result.body, contentType: result.contentType };
}

function enqueueDiscoveredLinks(
	body: string,
	base: string,
	origin: string | undefined,
	depth: number,
	sameOrigin: boolean,
	queue: QueueItem[],
	seen: Set<string>,
	remaining: number,
): void {
	for (const href of extractLinks(body)) {
		if (remaining <= 0) return;
		const nextUrl = resolveDiscoveredUrl(href, base, origin, sameOrigin);
		if (!nextUrl) continue;
		const key = crawlKey(nextUrl);
		if (seen.has(key)) continue;
		seen.add(key);
		queue.push({ url: nextUrl, depth, origin });
		remaining -= 1;
	}
}

type CrawlConfig = {
	maxPages: number;
	maxDepth: number;
	maxRedirects: number;
	maxBytes: number;
	sameOrigin: boolean;
	limits: SafeFetchOptions;
	fetchPage: FetchPage;
	now: () => Date;
};

function createCrawlConfig(options: CrawlPagesOptions): CrawlConfig {
	const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
	const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
	return {
		maxPages: options.maxPages ?? 10,
		maxDepth: options.maxDepth ?? 0,
		maxRedirects,
		maxBytes,
		sameOrigin: options.sameOrigin ?? true,
		fetchPage: options.fetchPage ?? ((url, fetchOptions) => safeFetch(url, fetchOptions)),
		now: options.now ?? (() => new Date()),
		limits: {
			maxRedirects,
			maxBytes,
			timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
			allowedContentTypes: options.allowedContentTypes ?? DEFAULT_ALLOWED_CONTENT_TYPES,
		},
	};
}

function linksBody(attempt: AttemptResult, depth: number, maxDepth: number): string | undefined {
	if (attempt.record.error || depth >= maxDepth) return undefined;
	return attempt.body;
}

export async function crawlPages(options: CrawlPagesOptions): Promise<CrawlPageRecord[]> {
	const config = createCrawlConfig(options);
	if (config.maxPages <= 0) return [];

	const { queue, seen } = initialQueue(options.urls, config.maxPages);
	const records: CrawlPageRecord[] = [];

	while (queue.length > 0 && records.length < config.maxPages) {
		const item = queue.shift();
		if (!item) break;
		await options.onAttempt?.({ url: item.url, depth: item.depth });

		const attempt = await attemptPage(
			item.url,
			config.fetchPage,
			config.limits,
			config.maxRedirects,
			config.maxBytes,
			config.now,
		);
		records.push(attempt.record);
		const body = linksBody(attempt, item.depth, config.maxDepth);
		if (!body) continue;

		enqueueDiscoveredLinks(
			body,
			attempt.record.finalUrl,
			item.origin,
			item.depth + 1,
			config.sameOrigin,
			queue,
			seen,
			config.maxPages - records.length - queue.length,
		);
	}

	return records;
}
