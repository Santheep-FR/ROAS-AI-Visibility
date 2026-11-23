import {
	createExportWorkbook,
	safeExportFileName,
	setExportColumnWidths,
	styleExportWorksheet,
} from "@/lib/export-design-system";
import type { OurPageAnalysis, OurPageStatus } from "@/lib/our-pages-analysis";
import { statusForAnswer } from "@/lib/our-pages-analysis";

export interface OurPagesExportOptions {
	brandName: string;
	analysis: OurPageAnalysis;
	range: { from: string | null; to: string | null; days: number };
	lookback: string;
	model?: string;
	tags?: string[];
	country?: string | null;
	market?: string | null;
	ownedPages?: readonly {
		url: string;
		domain: string;
		title: string | null;
		pageType?: string;
		count: number;
		promptCount: number;
	}[];
}

const STATUS_LABELS: Record<OurPageStatus, string> = {
	linked: "Linked to owned page",
	named_no_link: "Named, no link",
	not_named: "Not named",
	unknown: "Mention not assessed",
	no_answer: "No answer",
};

function addSheet(workbook: ReturnType<typeof createExportWorkbook>, name: string, rows: Record<string, unknown>[]) {
	const sheet = workbook.addWorksheet(name.slice(0, 31));
	const headers = rows.length > 0 ? Object.keys(rows[0]) : ["No data"];
	sheet.addRow(headers);
	for (const row of rows) sheet.addRow(headers.map((header) => row[header] ?? ""));
	styleExportWorksheet(sheet);
	setExportColumnWidths(sheet, 14, 52);
	return sheet;
}

function evidenceRows(analysis: OurPageAnalysis): Record<string, unknown>[] {
	return analysis.answers.map((answer) => ({
		Question: answer.question,
		"AI model": answer.model,
		Provider: answer.provider ?? "",
		"Answer date": answer.createdAt,
		Status: STATUS_LABELS[statusForAnswer(answer)],
		"Brand named": answer.brandMentioned == null ? "Unknown" : answer.brandMentioned ? "Yes" : "No",
		"Owned URLs": answer.ownedUrls.join(" | "),
		"Third-party URLs": answer.otherUrls.join(" | "),
		"Competitors named": answer.competitorsMentioned.join(" | "),
		"Citation title": answer.citations
			.map((citation) => citation.title)
			.filter(Boolean)
			.join(" | "),
		"Generated answer": answer.answerText ?? "",
	}));
}

export async function exportOurPagesExcel(options: OurPagesExportOptions): Promise<void> {
	const { analysis } = options;
	const workbook = createExportWorkbook("Our Pages Report");

	const info = workbook.addWorksheet("Report Info");
	info.addRows([
		["OUR PAGES REPORT"],
		["Brand", options.brandName],
		["Reporting period", options.lookback],
		["Window from", options.range.from ?? ""],
		["Window to", options.range.to ?? ""],
		["Model", options.model || "All models"],
		["Country", options.country || "Unscoped"],
		["Market", options.market || "All markets"],
		["Tags", options.tags?.length ? options.tags.join(", ") : "All tags"],
		["Generated", new Date().toLocaleString()],
	]);
	info.getColumn(1).width = 24;
	info.getColumn(2).width = 52;
	info.getRow(1).font = { bold: true, size: 16, color: { argb: "FF14243A" } };

	const { summary } = analysis;
	const summaryRows: Record<string, unknown>[] = [
		{
			Metric: "AI answers in scope",
			Value: summary.totalAnswers,
			Denominator: summary.totalAnswers,
			Definition: "Latest answer per question and AI model in the selected window.",
		},
		{
			Metric: "Answers linking to an owned page",
			Value: summary.answersLinkingOwnedPages,
			Denominator: summary.totalAnswers,
			Definition: "At least one cited URL is on a brand domain or subdomain.",
		},
		{
			Metric: "Answers naming the brand",
			Value: summary.answersNamingBrand,
			Denominator: summary.totalAnswers,
			Definition: "Brand named in the answer text, with or without a link.",
		},
		{
			Metric: "Questions with no owned-page citation",
			Value: summary.questionsWithoutOwnedCitations,
			Denominator: summary.totalQuestions,
			Definition: "No AI model linked to a brand page for that question.",
		},
		{
			Metric: "Questions with an answer",
			Value: summary.totalQuestions,
			Denominator: summary.trackedQuestions,
			Definition: "Questions with at least one answer in the selected window.",
		},
	];
	addSheet(workbook, "Summary", summaryRows);

	const matrixRows = analysis.rows.map((row) => {
		const entry: Record<string, unknown> = {
			Question: row.question,
			Tags: row.tags.join(" | "),
			"Content gap": row.isGap ? "Yes" : "No",
			"All models failed": row.allModelsFailed ? "Yes" : "No",
		};
		for (const model of analysis.models) {
			const cell = row.cells[model];
			entry[`${model} — status`] = STATUS_LABELS[cell.status];
			entry[`${model} — owned URLs`] = cell.ownedUrls.join(" | ");
		}
		return entry;
	});
	addSheet(workbook, "Question Matrix", matrixRows);

	addSheet(
		workbook,
		"Content Gaps",
		analysis.gaps.map((row) => ({
			Question: row.question,
			Tags: row.tags.join(" | "),
			"All models failed": row.allModelsFailed ? "Yes" : "No",
			"Models with an answer": analysis.models.filter((model) => row.cells[model].status !== "no_answer").join(" | "),
			"Models naming the brand": analysis.models
				.filter((model) => row.cells[model].brandMentioned === true)
				.join(" | "),
			"Third-party URLs": unique(analysis.models.flatMap((model) => row.cells[model].otherUrls)).join(" | "),
		})),
	);

	addSheet(workbook, "Answer Evidence", evidenceRows(analysis));

	if (options.ownedPages?.length) {
		addSheet(
			workbook,
			"Owned Pages",
			options.ownedPages.map((page) => ({
				"Page URL": page.url,
				Domain: page.domain,
				Title: page.title ?? "",
				"Page type": page.pageType ?? "",
				Citations: page.count,
				Questions: page.promptCount,
			})),
		);
	}

	const buffer = await workbook.xlsx.writeBuffer();
	const url = URL.createObjectURL(
		new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = `${safeExportFileName(options.brandName)}-our-pages.xlsx`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function unique(values: readonly string[]): string[] {
	return [...new Set(values)];
}
