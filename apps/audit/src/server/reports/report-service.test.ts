import { describe, expect, it } from "vitest";
import { reportResponse } from "./report-service";
import type { ReportData } from "./types";

describe("reportResponse", () => {
	it("returns PDF download headers with no-store caching and an attachment filename", async () => {
		const bytes = Buffer.from("%PDF-1.4 test");
		const response = reportResponse({ bytes, filename: "ai-visibility-analysis-brand.pdf", data: {} as ReportData });

		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe("application/pdf");
		expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="ai-visibility-analysis-brand.pdf"');
		expect(response.headers.get("Cache-Control")).toContain("no-store");
		expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
		expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
		expect(response.headers.get("Content-Length")).toBe(String(bytes.byteLength));
		expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
	});
});
