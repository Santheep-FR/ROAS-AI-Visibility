import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AuditStatusResponse } from "../lib/audit-api";
import { AuditProgress, journeyState, overallPercent, platformEntriesFor, totalsFor } from "./audit-progress";

function render(statusValue: AuditStatusResponse): string {
	return renderToStaticMarkup(createElement(AuditProgress, { status: statusValue }));
}

type Progress = NonNullable<AuditStatusResponse["progress"]>;

function status(overrides: Partial<Omit<AuditStatusResponse, "progress">> & { progress?: Partial<Progress> } = {}) {
	const { progress, ...rest } = overrides;
	return {
		reference: "audit-reference",
		status: "processing",
		createdAt: "2026-08-05T12:00:00.000Z",
		brand: {
			brandName: "Brand",
			websiteUrl: "https://example.com",
			category: "Software",
			country: "US",
			description: "",
			contactEmailMasked: "cu****@example.com",
		},
		competitors: [],
		prompts: ["one"],
		platforms: ["chatgpt", "gemini", "google-ai-mode"],
		progress: {
			stage: "processing",
			totalPrompts: 5,
			completedPrompts: 0,
			failedPrompts: 0,
			pendingPrompts: 5,
			platformProgressJson: {},
			researchProgressJson: {},
			budgetJson: {},
			coverage: "incomplete" as const,
			failureReason: null,
			lastCheckpointKey: null,
			requestAttempts: 0,
			startedAt: null,
			finishedAt: null,
			updatedAt: "2026-08-05T12:00:00.000Z",
			...progress,
		},
		job: null,
		providers: {},
		report: { ready: false, reasons: ["pending"] },
		email: { status: "not_queued" as const, sentAt: null },
		payment: { status: "not_required", verified: true } as AuditStatusResponse["payment"],
		execution: { deferred: false } as AuditStatusResponse["execution"],
		...rest,
	} satisfies AuditStatusResponse;
}

describe("audit progress journey", () => {
	it("classifies queued, processing, completed, partial and failed states", () => {
		expect(journeyState(null)).toBe("queued");
		expect(journeyState(status({ status: "queued" }))).toBe("queued");
		expect(journeyState(status({ status: "processing" }))).toBe("processing");
		expect(journeyState(status({ status: "completed", progress: { coverage: "complete" } }))).toBe("completed");
		expect(journeyState(status({ status: "completed", progress: { coverage: "partial" } }))).toBe("partial");
		expect(journeyState(status({ status: "failed" }))).toBe("failed");
	});

	it("reports 100% only for finished audits and never exceeds 99% while running", () => {
		expect(overallPercent(null, "queued", 0, 0)).toBe(0);
		const completed = status({ status: "completed", progress: { coverage: "complete" } });
		expect(overallPercent(completed, "completed", 15, 15)).toBe(100);
		const running = status({ progress: { platformProgressJson: { externalProgress: 100 } } });
		expect(overallPercent(running, "processing", 0, 15)).toBe(99);
	});

	it("uses genuine response counts before backend stage progress", () => {
		const running = status({
			progress: {
				platformProgressJson: {
					externalProgress: 20,
					chatgpt: { total: 5, succeeded: 4, failed: 1 },
					gemini: { total: 5, succeeded: 3, failed: 0 },
					"google-ai-mode": { total: 5, succeeded: 0, failed: 0 },
				},
			},
		});
		const entries = platformEntriesFor(running, running.progress);
		const totals = totalsFor(entries);

		expect(entries.map((entry) => entry.label)).toEqual(["ChatGPT", "Gemini", "Google AI Mode"]);
		expect(totals).toEqual({ processed: 8, total: 15, failed: 1 });
		expect(overallPercent(running, "processing", totals.processed, totals.total)).toBe(53);
	});

	it("renders customer-facing copy without internal reference or execution labels", () => {
		const running = status({
			progress: {
				stage: "processing",
				platformProgressJson: {
					chatgpt: { total: 5, succeeded: 3, failed: 0 },
					gemini: { total: 5, succeeded: 2, failed: 0 },
					"google-ai-mode": { total: 5, succeeded: 0, failed: 0 },
				},
			},
		});
		const markup = render(running);

		expect(markup).toContain("Collecting responses.");
		expect(markup).toContain("ChatGPT");
		expect(markup).toContain("Google AI Mode");
		expect(markup).toContain("5 of 15 responses processed");
		expect(markup).toContain("email your report to");
		expect(markup).not.toContain("audit-reference");
		expect(markup).not.toContain("Execution Stage");
		expect(markup).not.toContain("Coverage");
	});

	it("renders the report-ready and failed states accurately", () => {
		const ready = status({
			status: "completed",
			report: { ready: true, reasons: [] },
			progress: {
				coverage: "complete",
				platformProgressJson: {
					chatgpt: { total: 5, succeeded: 5, failed: 0 },
					gemini: { total: 5, succeeded: 5, failed: 0 },
					"google-ai-mode": { total: 5, succeeded: 5, failed: 0 },
				},
			},
		});
		const readyMarkup = render(ready);
		expect(readyMarkup).toContain("Your report is ready.");
		expect(readyMarkup).toContain("Report Ready");
		expect(readyMarkup).toContain("15 of 15 responses processed");

		const failed = status({ status: "failed", progress: { failureReason: "Provider unavailable" } });
		const failedMarkup = render(failed);
		expect(failedMarkup).toContain("complete this audit.");
		expect(failedMarkup).toContain("What happened:");
		expect(failedMarkup).not.toContain("email your report to");
	});
});
