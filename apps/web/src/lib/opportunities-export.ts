import ExcelJS from "exceljs";
import { escapeHtml, openPrintReport } from "@/lib/print-report";
import type { OpportunitiesReport } from "@/server/opportunities";

export interface OpportunitiesExportOptions {
	report: OpportunitiesReport;
	includeRawData?: boolean;
}

type Row = Record<string, string | number | boolean | null>;

const CATEGORY_LABELS: Record<string, string> = {
	social: "Join community conversations",
	outreach: "Get listed on other websites",
	creation: "Create new content",
	"existing-content": "Improve existing content",
};

function downloadBlob(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");

	anchor.href = url;
	anchor.download = filename;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();

	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(value: unknown): string {
	const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);

	return `"${text.replace(/"/g, '""')}"`;
}

function makeCsv(rows: unknown[][]): string {
	return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

function getPrioritizedOpportunities(report: OpportunitiesReport) {
	return report.opportunities
		.map((opportunity, index) => ({
			...opportunity,
			priority:
				Number.isInteger(opportunity.priority) && opportunity.priority >= 1 && opportunity.priority <= 12
					? opportunity.priority
					: index + 1,
		}))
		.sort((a, b) => a.priority - b.priority);
}

function buildRows(report: OpportunitiesReport) {
	const opportunities = getPrioritizedOpportunities(report);

	const opportunityRows: Row[] = opportunities.map((opportunity) => ({
		Priority: opportunity.priority,
		Category: CATEGORY_LABELS[opportunity.category] ?? opportunity.category,
		Title: opportunity.title,
		Why: opportunity.why,
		"Related Prompts": opportunity.relatedPrompts.map((prompt) => prompt.text).join("\n"),
		"Brand Citations": opportunity.yourCitations.map((page) => `${page.title || page.domain} (${page.url})`).join("\n"),
		"Competitor Citations": opportunity.competitorCitations
			.map((page) => `${page.title || page.domain} (${page.url})`)
			.join("\n"),
	}));

	const promptRows: Row[] = opportunities.flatMap((opportunity) =>
		opportunity.relatedPrompts.map((prompt) => ({
			Priority: opportunity.priority,
			Opportunity: opportunity.title,
			Prompt: prompt.text,
			"Prompt ID": prompt.promptId,
		})),
	);

	const brandCitationRows: Row[] = opportunities.flatMap((opportunity) =>
		opportunity.yourCitations.map((page) => ({
			Priority: opportunity.priority,
			Opportunity: opportunity.title,
			Title: page.title,
			Domain: page.domain,
			URL: page.url,
		})),
	);

	const competitorCitationRows: Row[] = opportunities.flatMap((opportunity) =>
		opportunity.competitorCitations.map((page) => ({
			Priority: opportunity.priority,
			Opportunity: opportunity.title,
			Title: page.title,
			Domain: page.domain,
			URL: page.url,
		})),
	);

	const summaryRows: Row[] = report.summary.map((item, index) => ({
		Number: index + 1,
		Summary: item,
	}));

	const riskRows: Row[] = report.risks.map((item, index) => ({
		Number: index + 1,
		Risk: item,
	}));

	return {
		opportunities,
		opportunityRows,
		promptRows,
		brandCitationRows,
		competitorCitationRows,
		summaryRows,
		riskRows,
	};
}

function addWorksheet(workbook: ExcelJS.Workbook, name: string, rows: Row[]) {
	const sheet = workbook.addWorksheet(name);

	if (rows.length === 0) {
		sheet.addRow(["No data available"]);
		return;
	}

	const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];

	sheet.columns = keys.map((key) => ({
		header: key,
		key,
		width: Math.min(Math.max(key.length + 5, 18), 55),
	}));

	sheet.addRows(rows.map((row) => Object.fromEntries(keys.map((key) => [key, row[key] ?? ""]))));

	sheet.views = [{ state: "frozen", ySplit: 1 }];

	sheet.autoFilter = {
		from: { row: 1, column: 1 },
		to: { row: 1, column: keys.length },
	};

	sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
	sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
	sheet.getRow(1).alignment = { vertical: "middle", wrapText: true };
	sheet.getRow(1).height = 24;
	sheet.eachRow((row) => { row.alignment = { vertical: "top", wrapText: true }; });
}

function reportMetadata(report: OpportunitiesReport) {
	return [
		["Report", "AI Visibility Opportunities"],
		["Generated / Evaluated", new Date().toLocaleString()],
		["Country", report.country ?? "All Countries"],
		["Market", report.market ?? "All Markets"],
		["Total Opportunities", report.opportunities.length],
	];
}

/* -------------------------------------------------------------------------- */
/* PDF                                                                        */
/* -------------------------------------------------------------------------- */

function buildPdfHtml(options: OpportunitiesExportOptions): string {
	const { report, includeRawData = false } = options;
	const { opportunities } = buildRows(report);

	const summary = report.summary.length
		? `<ul>${report.summary.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
		: "<p>No summary available.</p>";

	const opportunityHtml = opportunities
		.map((opportunity) => {
			const prompts = opportunity.relatedPrompts.length
				? `<ul>${opportunity.relatedPrompts.map((prompt) => `<li>${escapeHtml(prompt.text)}</li>`).join("")}</ul>`
				: "<p>No related prompts.</p>";

			const brandCitations = opportunity.yourCitations.length
				? `<ul>${opportunity.yourCitations
						.map(
							(page) =>
								`<li><a href="${escapeHtml(page.url)}">${escapeHtml(page.title || page.domain)}</a> — ${escapeHtml(page.domain)}</li>`,
						)
						.join("")}</ul>`
				: "<p>None available.</p>";

			const competitorCitations = opportunity.competitorCitations.length
				? `<ul>${opportunity.competitorCitations
						.map(
							(page) =>
								`<li><a href="${escapeHtml(page.url)}">${escapeHtml(page.title || page.domain)}</a> — ${escapeHtml(page.domain)}</li>`,
						)
						.join("")}</ul>`
				: "<p>None available.</p>";

			return `
                                <article class="opportunity">
                                        <div class="priority">Priority ${opportunity.priority}</div>
                                        <div class="category">${escapeHtml(CATEGORY_LABELS[opportunity.category] ?? opportunity.category)}</div>
                                        <h3>${escapeHtml(opportunity.title)}</h3>
                                        <p>${escapeHtml(opportunity.why)}</p>

                                        <h4>Related Prompts</h4>
                                        ${prompts}

                                        <h4>Your Citations</h4>
                                        ${brandCitations}

                                        <h4>Competitor Citations</h4>
                                        ${competitorCitations}
                                </article>
                        `;
		})
		.join("");

	const risks = report.risks.length
		? `<ul>${report.risks.map((risk) => `<li>${escapeHtml(risk)}</li>`).join("")}</ul>`
		: "<p>No risks provided.</p>";

	const rawSection = includeRawData
		? `
                        <section class="section">
                                <h2>Raw Report Data</h2>
                                <pre class="raw-data">${escapeHtml(JSON.stringify(report))}</pre>
                        </section>
                `
		: "";

	return `
                <div class="report">
                    <style>
                    *{box-sizing:border-box}body{font:10pt/1.5 Arial,sans-serif;color:#172033;margin:0;background:#fff}
                    .report{padding:24px;max-width:1000px;margin:0 auto}header{background:#142744;color:#fff;padding:28px;border-radius:12px;margin-bottom:20px}
                    .eyebrow{letter-spacing:2px;color:#93c5fd;font-weight:700;font-size:9pt;margin:0 0 8px}h1{font-size:26pt;margin:0 0 6px}
                    .subtitle{color:#dbeafe;margin:0 0 16px}.metadata{display:flex;flex-wrap:wrap;gap:8px}.metadata span{background:#ffffff18;border:1px solid #ffffff30;border-radius:20px;padding:5px 9px;font-size:9pt}
                    .section{margin:18px 0;page-break-inside:auto}h2{font-size:15pt;color:#17365d;border-bottom:1px solid #d6e0ed;padding-bottom:7px;margin:0 0 12px}
                    .opportunity{border:1px solid #d8e1ec;border-radius:10px;padding:14px;margin:12px 0;page-break-inside:avoid;break-inside:avoid}
                    .priority{display:inline-block;background:#17365d;color:#fff;padding:4px 9px;border-radius:16px;font-weight:700;font-size:9pt}
                    .category{color:#64748b;font-size:9pt;margin:7px 0 2px}h3{font-size:14pt;margin:3px 0 8px;color:#142744}h4{font-size:10pt;color:#17365d;margin:12px 0 5px}
                    p,li{font-size:10pt}ul{padding-left:20px;margin:6px 0}a{color:#2563eb;text-decoration:none;word-break:break-word}
                    .risks{background:#fff8e8;border:1px solid #f1d9a5;border-radius:10px;padding:14px}.raw-data{font:8pt/1.35 Consolas,monospace;white-space:pre-wrap;word-break:break-word;background:#f4f7fb;border:1px solid #dce5ef;padding:10px;border-radius:8px}
                    @media print{.report{padding:10mm}header{print-color-adjust:exact;-webkit-print-color-adjust:exact}h2,h3,h4{page-break-after:avoid}.opportunity{page-break-inside:avoid;break-inside:avoid}a{color:#1d4ed8}}
                    </style>
                        <header>
                                <p class="eyebrow">ROAS AI VISIBILITY</p>
                                <h1>Opportunities Report</h1>
                                <p class="subtitle">AI visibility growth recommendations</p>
                                <div class="metadata">
                                        <span>Country: ${escapeHtml(report.country ?? "All Countries")}</span>
                                        <span>Market: ${escapeHtml(report.market ?? "All Markets")}</span>
                                        <span>Opportunities: ${report.opportunities.length}</span>
                                        <span>Generated: ${escapeHtml(new Date().toLocaleDateString())}</span>
                                </div>
                        </header>

                        <section class="section">
                                <h2>Executive Summary</h2>
                                ${summary}
                        </section>

                        <section class="section">
                                <h2>Prioritized Opportunities</h2>
                                ${opportunityHtml || "<p>No opportunities available.</p>"}
                        </section>

                        <section class="section risks">
                                <h2>Risks & Considerations</h2>
                                ${risks}
                        </section>

                        ${rawSection}
                </div>
        `;
}

export function exportOpportunitiesPdf(options: OpportunitiesExportOptions) {
	const body = buildPdfHtml(options);

	openPrintReport("Opportunities Report", body);
}

/* -------------------------------------------------------------------------- */
/* Excel                                                                      */
/* -------------------------------------------------------------------------- */

export async function exportOpportunitiesExcel(options: OpportunitiesExportOptions) {
	const { report, includeRawData = false } = options;
	const workbook = new ExcelJS.Workbook();

	workbook.creator = "ROAS AI Visibility";
	workbook.created = new Date();

	const { opportunityRows, promptRows, brandCitationRows, competitorCitationRows, summaryRows, riskRows } =
		buildRows(report);

	const summarySheet = workbook.addWorksheet("Summary");
	summarySheet.addRows(reportMetadata(report));
	summarySheet.addRow([]);
	summarySheet.addRow(["Executive Summary"]);
	summarySheet.addRows(summaryRows.map((row) => [row.Summary]));
	summarySheet.addRow([]);
	summarySheet.addRow(["Risks"]);
	summarySheet.addRows(riskRows.map((row) => [row.Risk]));

	addWorksheet(workbook, "Opportunities", opportunityRows);
	addWorksheet(workbook, "Related Prompts", promptRows);
	addWorksheet(workbook, "Brand Citations", brandCitationRows);
	addWorksheet(workbook, "Competitor Citations", competitorCitationRows);

	if (includeRawData) {
		const rawSheet = workbook.addWorksheet("Raw Report Data");
		rawSheet.addRow(["Raw Opportunities Report JSON"]);
		rawSheet.addRow([JSON.stringify(report, null, 2)]);
	}

	const buffer = await workbook.xlsx.writeBuffer();

	downloadBlob(
		new Blob([buffer], {
			type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		}),
		"opportunities-report.xlsx",
	);
}

/* -------------------------------------------------------------------------- */
/* CSV                                                                        */
/* -------------------------------------------------------------------------- */

export function exportOpportunitiesCsv(options: OpportunitiesExportOptions) {
	const { report, includeRawData = false } = options;

	const { opportunityRows, promptRows, brandCitationRows, competitorCitationRows, summaryRows, riskRows } =
		buildRows(report);

	const sections: unknown[][] = [
		["OPPORTUNITIES REPORT"],
		...reportMetadata(report),
		[],
		["EXECUTIVE SUMMARY"],
		["Number", "Summary"],
		...summaryRows.map((row) => [row.Number, row.Summary]),
		[],
		["OPPORTUNITIES"],
		Object.keys(
			opportunityRows[0] ?? {
				Priority: "",
				Category: "",
				Title: "",
				Why: "",
				"Related Prompts": "",
				"Brand Citations": "",
				"Competitor Citations": "",
			},
		),
		...opportunityRows.map((row) => Object.values(row)),
		[],
		["RELATED PROMPTS"],
		Object.keys(
			promptRows[0] ?? {
				Priority: "",
				Opportunity: "",
				Prompt: "",
				"Prompt ID": "",
			},
		),
		...promptRows.map((row) => Object.values(row)),
		[],
		["BRAND CITATIONS"],
		Object.keys(
			brandCitationRows[0] ?? {
				Priority: "",
				Opportunity: "",
				Title: "",
				Domain: "",
				URL: "",
			},
		),
		...brandCitationRows.map((row) => Object.values(row)),
		[],
		["COMPETITOR CITATIONS"],
		Object.keys(
			competitorCitationRows[0] ?? {
				Priority: "",
				Opportunity: "",
				Title: "",
				Domain: "",
				URL: "",
			},
		),
		...competitorCitationRows.map((row) => Object.values(row)),
		[],
		["RISKS"],
		["Number", "Risk"],
		...riskRows.map((row) => [row.Number, row.Risk]),
	];

	if (includeRawData) {
		sections.push([], ["RAW REPORT DATA JSON"], [JSON.stringify(report, null, 2)]);
	}

	downloadBlob(
		new Blob([`\uFEFF${makeCsv(sections)}`], {
			type: "text/csv;charset=utf-8",
		}),
		"opportunities-report.csv",
	);
}
