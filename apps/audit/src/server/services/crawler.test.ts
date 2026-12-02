import { describe, expect, it, vi } from "vitest";
import type { FetchErrorCode, FetchResult, SafeFetchOptions } from "../security/ssrf";
import { type CrawlAttempt, crawlPages, type FetchPage } from "./crawler";

function okResult(url: string, body: string, overrides: Partial<Extract<FetchResult, { ok: true }>> = {}): FetchResult {
	return { ok: true, url, finalUrl: url, status: 200, contentType: "text/html", body, redirects: 0, ...overrides };
}

function failedResult(url: string, code: FetchErrorCode): FetchResult {
	return { ok: false, finalUrl: url, error: { code, message: "fetch failed" } };
}

describe("crawlPages", () => {
	it("extracts a title and visible text and forwards fetch limits", async () => {
		let forwarded: SafeFetchOptions | undefined;
		const fetchPage: FetchPage = vi.fn(async (url, options) => {
			forwarded = options;
			return okResult(
				url,
				"<html><head><title>Hello &amp; World</title></head><body><p>Some <strong>text</strong>.</p></body></html>",
			);
		});

		const records = await crawlPages({
			urls: ["https://example.com/"],
			fetchPage,
			maxBytes: 512,
			maxRedirects: 1,
		});

		expect(records).toHaveLength(1);
		expect(records[0]).toMatchObject({
			url: "https://example.com/",
			finalUrl: "https://example.com/",
			title: "Hello & World",
			text: "Some text.",
		});
		expect(records[0]?.fetchedAt).toEqual(expect.any(String));
		expect(forwarded).toMatchObject({ maxBytes: 512, maxRedirects: 1 });
	});

	it("does not follow links at depth zero", async () => {
		const attempts: CrawlAttempt[] = [];
		const fetchPage: FetchPage = vi.fn(async (url) => okResult(url, '<a href="/a">A</a><a href="/b">B</a>'));

		await crawlPages({
			urls: ["https://example.com/start"],
			fetchPage,
			maxDepth: 0,
			onAttempt: (attempt) => {
				attempts.push(attempt);
			},
		});

		expect(attempts).toEqual([{ url: "https://example.com/start", depth: 0 }]);
	});

	it("follows same-origin links up to the depth limit", async () => {
		const attempts: CrawlAttempt[] = [];
		const fetchPage: FetchPage = vi.fn(async (url) => {
			const body = url.endsWith("/start")
				? '<a href="/a">A</a><a href="/b">B</a><a href="https://other.example/x">X</a>'
				: "leaf page";
			return okResult(url, body);
		});

		await crawlPages({
			urls: ["https://example.com/start"],
			fetchPage,
			maxDepth: 1,
			maxPages: 10,
			onAttempt: (attempt) => {
				attempts.push(attempt);
			},
		});

		expect(attempts).toEqual([
			{ url: "https://example.com/start", depth: 0 },
			{ url: "https://example.com/a", depth: 1 },
			{ url: "https://example.com/b", depth: 1 },
		]);
	});

	it("stops after the page limit", async () => {
		const urls = Array.from({ length: 5 }, (_, index) => `https://example.com/${index}`);
		const fetchPage = vi.fn(async (url: string): Promise<FetchResult> => okResult(url, "ok"));

		const records = await crawlPages({ urls, fetchPage, maxPages: 2, maxDepth: 1 });

		expect(records).toHaveLength(2);
		expect(fetchPage).toHaveBeenCalledTimes(2);
	});

	it("records fetch failures instead of throwing", async () => {
		const fetchPage: FetchPage = async (url) => failedResult(url, "http_error");

		const records = await crawlPages({ urls: ["https://example.com/"], fetchPage });

		expect(records[0]).toMatchObject({
			url: "https://example.com/",
			finalUrl: "https://example.com/",
			error: { code: "http_error" },
		});
	});

	it("enforces the byte limit on injected fetch results", async () => {
		const fetchPage: FetchPage = async (url) => okResult(url, "x".repeat(11));

		const records = await crawlPages({ urls: ["https://example.com/"], fetchPage, maxBytes: 10 });

		expect(records[0]?.error?.code).toBe("response_too_large");
	});
});
