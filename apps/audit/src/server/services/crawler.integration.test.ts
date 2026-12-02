import { expect, it, vi } from "vitest";
import type { FetchResult } from "../security/ssrf";
import { crawlPages } from "./crawler";

it("uses the injected fetch implementation without network access", async () => {
	const fetchPage = vi.fn(
		async (url: string): Promise<FetchResult> => ({
			ok: true,
			url,
			finalUrl: url,
			status: 200,
			contentType: "text/plain",
			body: "ready",
			redirects: 0,
		}),
	);

	const records = await crawlPages({ urls: ["https://example.com/status"], fetchPage });

	expect(fetchPage).toHaveBeenCalledTimes(1);
	expect(records[0]).toMatchObject({ url: "https://example.com/status", text: "ready" });
});
