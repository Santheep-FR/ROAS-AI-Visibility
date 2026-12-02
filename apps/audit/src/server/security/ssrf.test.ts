import { describe, expect, it, vi } from "vitest";
import {
	classifyIpAddress,
	type FetchError,
	type FetchResult,
	FetchTimeoutError,
	type PinnedRequestOptions,
	type RawFetchResponse,
	safeFetch,
} from "./ssrf";

function failureOf(result: FetchResult): FetchError {
	if (result.ok) throw new Error("Expected a failed fetch result");
	return result.error;
}

function htmlResponse(body: string, contentType = "text/html; charset=utf-8"): RawFetchResponse {
	return {
		statusCode: 200,
		headers: { "content-type": contentType },
		body: [Buffer.from(body)],
	};
}

function redirectResponse(location: string): RawFetchResponse {
	return { statusCode: 302, headers: { location }, body: [] };
}

const safeResolver = async () => [{ address: "93.184.216.34", family: 4 }];

describe("SSRF address classification", () => {
	it.each(["10.0.0.1", "172.16.0.1", "192.168.1.1", "127.0.0.1", "169.254.169.254", "0.0.0.0", "224.0.0.1"])(
		"rejects unsafe IPv4 address %s",
		(address) => {
			expect(classifyIpAddress(address)).toBe("unsafe");
		},
	);

	it.each(["::1", "fe80::1", "fc00::1", "fd00::1234", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::"])(
		"rejects unsafe IPv6 address %s",
		(address) => {
			expect(classifyIpAddress(address)).toBe("unsafe");
		},
	);

	it("allows public IPv4 and IPv6 addresses", () => {
		expect(classifyIpAddress("93.184.216.34")).toBe("public");
		expect(classifyIpAddress("2606:4700::1111")).toBe("public");
	});

	it.each([
		"http://localhost/",
		"http://api.localhost/",
		"http://service.local/",
		"http://db.internal/",
		"http://metadata.google.internal/",
		"http://metadata/",
		"http://instance-data/",
		"ftp://example.com/",
		"file:///etc/passwd",
		"http://user:pass@example.com/",
		"http://example.com:8080/",
	])("rejects unsafe URL %s", (url) => {
		return expect(safeFetch(url)).resolves.toMatchObject({ ok: false });
	});
});

describe("safeFetch", () => {
	it("rejects a DNS answer set containing one private address", async () => {
		const request = vi.fn(async (_options: PinnedRequestOptions): Promise<RawFetchResponse> => htmlResponse("ok"));

		const result = await safeFetch("https://example.com/", {
			resolver: async () => [
				{ address: "93.184.216.34", family: 4 },
				{ address: "10.0.0.5", family: 4 },
			],
			request,
		});

		expect(failureOf(result).code).toBe("unsafe_dns");
		expect(request).not.toHaveBeenCalled();
	});

	it("revalidates a redirect target and rejects a private IP", async () => {
		const request = vi.fn(async (options: PinnedRequestOptions): Promise<RawFetchResponse> => {
			if (options.url === "https://example.com/") return redirectResponse("http://127.0.0.1/admin");
			throw new Error("private redirect was requested");
		});

		const result = await safeFetch("https://example.com/", { resolver: safeResolver, request });

		expect(failureOf(result).code).toBe("unsafe_url");
		expect(request).toHaveBeenCalledTimes(1);
	});

	it("stops a chunked response as soon as it exceeds the byte limit", async () => {
		const result = await safeFetch("https://example.com/", {
			resolver: safeResolver,
			request: async () => ({
				statusCode: 200,
				headers: { "content-type": "text/html" },
				body: [Buffer.alloc(10), Buffer.from("x")],
			}),
			maxBytes: 10,
		});

		expect(failureOf(result).code).toBe("response_too_large");
	});

	it("rejects unsupported content types", async () => {
		const result = await safeFetch("https://example.com/", {
			resolver: safeResolver,
			request: async () => htmlResponse("binary", "application/octet-stream"),
		});

		expect(failureOf(result).code).toBe("unsupported_content_type");
	});

	it("pins the validated address while keeping the original host", async () => {
		let pinned: PinnedRequestOptions | undefined;
		const request = vi.fn(async (options: PinnedRequestOptions): Promise<RawFetchResponse> => {
			pinned = options;
			return htmlResponse("<html><body>ok</body></html>");
		});

		const result = await safeFetch("https://example.com/path?q=1", {
			resolver: safeResolver,
			request,
			maxBytes: 512,
		});

		expect(pinned).toMatchObject({
			hostname: "example.com",
			hostHeader: "example.com",
			address: "93.184.216.34",
			port: 443,
			protocol: "https:",
			path: "/path?q=1",
			maxBytes: 512,
		});
		expect(result).toEqual({
			ok: true,
			url: "https://example.com/path?q=1",
			finalUrl: "https://example.com/path?q=1",
			status: 200,
			contentType: "text/html",
			body: "<html><body>ok</body></html>",
			redirects: 0,
		});
	});

	it("enforces the redirect limit", async () => {
		let calls = 0;
		const result = await safeFetch("https://example.com/", {
			resolver: safeResolver,
			request: async () => {
				calls += 1;
				return redirectResponse(`https://example.com/${calls}`);
			},
			maxRedirects: 1,
		});

		expect(failureOf(result).code).toBe("redirect_limit");
		expect(calls).toBe(2);
	});

	it("classifies timeout failures", async () => {
		const result = await safeFetch("https://example.com/", {
			resolver: safeResolver,
			request: async () => {
				throw new FetchTimeoutError();
			},
		});

		expect(failureOf(result).code).toBe("timeout");
	});
});
