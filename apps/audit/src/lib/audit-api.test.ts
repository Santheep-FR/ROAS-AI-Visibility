import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAuditStatus, isValidReportAccessToken } from "./audit-api";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("isValidReportAccessToken", () => {
	it("accepts opaque report tokens", () => {
		expect(isValidReportAccessToken("a".repeat(43))).toBe(true);
		expect(isValidReportAccessToken("A-B_C".repeat(5))).toBe(true);
	});

	it("rejects malformed or injected tokens", () => {
		expect(isValidReportAccessToken("short")).toBe(false);
		expect(isValidReportAccessToken("token with spaces")).toBe(false);
		expect(isValidReportAccessToken("?report=abc")).toBe(false);
		expect(isValidReportAccessToken("../audit")).toBe(false);
	});
});

describe("fetchAuditStatus", () => {
	it("exposes Retry-After on rate-limit errors", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(JSON.stringify({ error: "rate_limited", message: "Too many requests. Try again later." }), {
						status: 429,
						headers: { "Retry-After": "12" },
					}),
			),
		);

		await expect(fetchAuditStatus("a".repeat(43))).rejects.toMatchObject({
			code: "rate_limited",
			retryAfterSeconds: 12,
		});
	});
});
