import { describe, expect, it } from "vitest";
import type { ReportData } from "../reports/types";
import { buildReportEmailContent, buildReportEmailLink, renderReportEmail } from "./email-template";

const reportData = {
	meta: {
		brandName: "Northstar Labs",
		brandWebsite: "https://northstar.example.com",
		targetCountry: "United States",
		reportDate: "November 25, 2026",
		platforms: ["ChatGPT", "Google AI Mode", "Gemini"],
	},
	score: { overall: 72.456 },
	executive: {
		summary: ["Strong branded search presence.", "Citation gaps on comparison prompts."],
	},
} as ReportData;

describe("buildReportEmailContent", () => {
	it("uses persisted report fields and formats the score", () => {
		expect(buildReportEmailContent(reportData)).toEqual({
			brandName: "Northstar Labs",
			websiteUrl: "https://northstar.example.com",
			targetCountry: "United States",
			completedDate: "November 25, 2026",
			scoreText: "72.5 / 100",
			platforms: ["ChatGPT", "Google AI Mode", "Gemini"],
			summary: ["Strong branded search presence.", "Citation gaps on comparison prompts."],
		});
	});

	it("uses the audit completion date when available", () => {
		expect(buildReportEmailContent(reportData, new Date(2026, 10, 24, 12)).completedDate).toBe("24 Nov 2026");
	});

	it("omits a score when none was persisted", () => {
		const data = { ...reportData, score: { ...reportData.score, overall: null } } as ReportData;
		expect(buildReportEmailContent(data).scoreText).toBeNull();
	});
});

describe("buildReportEmailLink", () => {
	it("builds a customer-facing thank you link with the opaque token", () => {
		expect(buildReportEmailLink("https://audit.example.com", "opaque-token")).toBe(
			"https://audit.example.com/thank-you#report=opaque-token",
		);
	});
});

describe("renderReportEmail", () => {
	it("includes required report facts, coverage, findings, description, and download link", () => {
		const token = "a".repeat(43);
		const link = buildReportEmailLink("https://audit.example.com", token);
		const email = renderReportEmail(buildReportEmailContent(reportData), link);

		expect(email.subject).toBe("Your AI Visibility Audit Report is Ready");
		for (const value of [
			"Northstar Labs",
			"https://northstar.example.com",
			"United States",
			"November 25, 2026",
			"72.5 / 100",
			"ChatGPT, Google AI Mode, Gemini",
			"Strong branded search presence.",
			"Citation gaps on comparison prompts.",
			"evidence, findings, source citations and practical recommendations",
			link,
			"ROAS Digital",
		]) {
			expect(email.html).toContain(value);
			expect(email.text).toContain(value);
		}
		expect(email.html).not.toContain("audit-");
		expect(email.html).not.toContain("provider-response");
	});

	it("escapes persisted content", () => {
		const data = {
			...reportData,
			meta: { ...reportData.meta, brandName: "<script>alert(1)</script>" },
			executive: { summary: ["Comparison prompt gaps."] },
		} as ReportData;
		const email = renderReportEmail(buildReportEmailContent(data), "https://audit.example.com/review?report=token");

		expect(email.html).not.toContain("<script>");
		expect(email.html).toContain("&lt;script&gt;");
	});
});
