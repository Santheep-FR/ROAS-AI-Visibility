import ExcelJS from "exceljs";
import type { ResponseSearchFilters } from "@/hooks/use-responses";
import type { SentimentFilter, ResponseSort } from "@/lib/sentiment";
import { searchResponsesFn } from "@/server/responses";
import { escapeHtml, openPrintReport } from "@/lib/print-report";

export interface ResponsesExportOptions {
	brandName: string;
	brandId: string;
	lookback: ResponseSearchFilters["lookback"];
	model?: string;
	tags?: string[];
	promptIds?: string[];
	query?: string;
	sentiment?: SentimentFilter;
	sort?: ResponseSort;
	country?: string;
	market?: string;
	includeRawData: boolean;
}

type ResponseExportRecord = {
	id: string;
	promptId: string;
	promptValue: string;
	model: string;
	provider: string;
	version: string;
	webQueries: string[];
	brandMentioned: boolean;
	competitorsMentioned: string[];
	mentionAssessments: unknown;
	rawOutput: unknown;
	textContent: string;
	createdAt: string;
};


const PAGE_SIZE = 15;


function downloadBlob(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = filename;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	URL.revokeObjectURL(url);
}


function safeJson(value: unknown): string {
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value ?? "");
	}
}


function csvCell(value: unknown): string {
	const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
	return `"${text.replace(/"/g, '""')}"`;
}


function makeCsv(rows: unknown[][]): string {
	return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}


async function fetchAllResponses(options: ResponsesExportOptions): Promise<ResponseExportRecord[]> {
	const baseData = {
		brandId: options.brandId,
		query: options.query || undefined,
		lookback: options.lookback ?? "1m",
		model: options.model,
		 tags: options.tags?.length ? options.tags.join(",") : undefined,
		prompts: options.promptIds?.length ? options.promptIds.join(",") : undefined,
		country: options.country,
		market: options.market,
		timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		sentiment: options.sentiment,
		sort: options.sort ?? "newest",
	};
	const first = await searchResponsesFn({ data: { ...baseData, page: 0 } });
	const all: ResponseExportRecord[] = [...first.matches] as ResponseExportRecord[];
	const totalPages = Math.ceil((first.matchedRuns ?? 0) / PAGE_SIZE);
	for (let page = 1; page < totalPages; page++) {
		const result = await searchResponsesFn({ data: { ...baseData, page } });
		all.push(...(result.matches as ResponseExportRecord[]));
	}
	return all;
}


function buildMentionRows(records: ResponseExportRecord[], brandName: string) {
	const rows: Array<Record<string, unknown>> = [];
	for (const record of records) {
		const assessments = record.mentionAssessments as {
			brand?: Record<string, unknown>;
			competitors?: Record<string, Record<string, unknown>>;
		} | null;
		if (record.brandMentioned) {
			rows.push({
				ResponseID: record.id,
				Prompt: record.promptValue,
				Model: record.model,
				Company: brandName,
				CompanyType: "Brand",
				Mentioned: true,
				Sentiment: assessments?.brand?.sentiment ?? "",
				Position: assessments?.brand?.position ?? "",
			});
		}
		for (const competitor of record.competitorsMentioned ?? []) {
			const assessment = assessments?.competitors?.[competitor];
			rows.push({
				ResponseID: record.id,
				Prompt: record.promptValue,
				Model: record.model,
				Company: competitor,
				CompanyType: "Competitor",
				Mentioned: true,
				Sentiment: assessment?.sentiment ?? "",
				Position: assessment?.position ?? "",
			});
		}
	}
	return rows;
}


function buildResponseRows(records: ResponseExportRecord[]) {
	return records.map((record, index) => ({
		"No.": index + 1,
		"Response ID": record.id,
		Prompt: record.promptValue || "(untitled prompt)",
		Model: record.model,
		Provider: record.provider,
		Version: record.version,
		"Evaluated At": record.createdAt,
		"Brand Mentioned": record.brandMentioned ? "Yes" : "No",
		"Competitors Mentioned": (record.competitorsMentioned ?? []).join(", "),
		"Web Queries": (record.webQueries ?? []).join(" | "),
		"AI Response": record.textContent,
	}));
}


function buildWebQueryRows(records: ResponseExportRecord[]) {
	return records.flatMap((record) =>
		(record.webQueries ?? []).map((query) => ({
			"Response ID": record.id,
			Prompt: record.promptValue,
			Model: record.model,
			"Web Query": query,
		})),
	);
}


function applyTableStyle(sheet: ExcelJS.Worksheet) {
	sheet.views = [{ state: "frozen", ySplit: 1 }];
	const header = sheet.getRow(1);
	header.font = { bold: true, color: { argb: "FFFFFFFF" } };
	header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF24364B" } };
	header.alignment = { vertical: "middle", wrapText: true };
	header.height = 28;
	sheet.eachRow((row, rowNumber) => {
		if (rowNumber > 1) {
			row.alignment = { vertical: "top", wrapText: true };
			if (rowNumber % 2 === 0) {
				row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F8FA" } };
			}
		}
	});
}


function addObjectSheet(workbook: ExcelJS.Workbook, name: string, rows: Record<string, unknown>[]) {
	const sheet = workbook.addWorksheet(name);
	if (!rows.length) {
		sheet.addRow(["No data"]);
		return sheet;
	}
	const keys = Object.keys(rows[0]);
	sheet.columns = keys.map((key) => ({
		header: key,
		key,
		width: key === "AI Response" ? 70 : key === "Prompt" ? 45 : key.length < 16 ? 20 : 28,
	}));
	sheet.addRows(rows);
	applyTableStyle(sheet);
	sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: keys.length } };
	return sheet;
}


function sanitizeReadableResponse(value: string): string {
	return value
		// Remove inline Base64 image payloads; they are not readable report content.
		.replace(/data:image\/[^;,\s]+;base64,[A-Za-z0-9+/=]+/gi, "[Embedded image omitted]")
		// Also remove malformed or truncated image payloads that begin with the data URI.
		.replace(/data:image\/[^;,\s]+;base64,[^\s\]}>]*/gi, "[Embedded image omitted]")
		.trim();
}


function readableResponseText(record: ResponseExportRecord): string {
	const text = (record.textContent ?? "").trim();
	if (text) return sanitizeReadableResponse(text);
	// Do not serialize structured raw output into the client-facing report.
	if (typeof record.rawOutput === "string") return sanitizeReadableResponse(record.rawOutput);
	return "No readable response text was captured. Structured output is available in the technical appendix when enabled.";
}


function buildPdf(options: ResponsesExportOptions, records: ResponseExportRecord[]) {
	const generated = new Date().toLocaleString();
	const brandMentionCount = records.filter((record) => record.brandMentioned).length;
	const uniqueModels = [...new Set(records.map((record) => record.model).filter(Boolean))];
	const uniquePrompts = new Set(records.map((record) => record.promptId).filter(Boolean)).size;
	const responseCards = records.map((record, index) => {
		const competitors = record.competitorsMentioned?.length
			? `<div class="detail-line"><span class="detail-label">Competitors mentioned</span><span>${escapeHtml(record.competitorsMentioned.join(", "))}</span></div>`
			: "";
		const queries = record.webQueries?.length
			? `<div class="detail-line"><span class="detail-label">Web searches</span><span>${escapeHtml(record.webQueries.join(" · "))}</span></div>`
			: "";
		const responseText = escapeHtml(readableResponseText(record));
		return `<article class="response-card">
			<div class="response-heading"><div><span class="response-number">RESPONSE ${String(index + 1).padStart(3, "0")}</span><span class="mention-pill ${record.brandMentioned ? "mention-yes" : "mention-no"}">${record.brandMentioned ? "Brand mentioned" : "Brand not mentioned"}</span></div><span class="response-date">${escapeHtml(record.createdAt ? new Date(record.createdAt).toLocaleString() : "Date unavailable")}</span></div>
			<div class="prompt-block"><div class="eyebrow">USER PROMPT</div><div class="prompt-text">${escapeHtml(record.promptValue || "Untitled prompt")}</div></div>
			<div class="model-line"><strong>${escapeHtml(record.model || "Unknown model")}</strong>${record.provider ? `<span>· ${escapeHtml(record.provider)}</span>` : ""}${record.version ? `<span>· ${escapeHtml(record.version)}</span>` : ""}</div>
			${competitors}${queries}
			<div class="answer-block"><div class="eyebrow">AI RESPONSE</div><div class="answer-text">${responseText}</div></div>
		</article>`;
	}).join("");

	const rawAppendix = options.includeRawData
		? `<section class="raw-appendix"><div class="appendix-intro"><div class="eyebrow">TECHNICAL APPENDIX</div><h2>Raw Response Data</h2><p>Original captured output is included here for reference. The main report above remains formatted for readability.</p></div>${records.map((record, index) => `<article class="raw-card"><h3>Response ${String(index + 1).padStart(3, "0")} · ${escapeHtml(record.model || "Unknown model")}</h3><p class="raw-prompt"><strong>Prompt:</strong> ${escapeHtml(record.promptValue || "Untitled prompt")}</p><pre>${escapeHtml(safeJson(record.rawOutput ?? readableResponseText(record)))}</pre></article>`).join("")}</section>`
		: "";

	const body = `<div class="report">
		<header class="cover-header"><div class="brand-label">ROAS <span>/</span> AI VISIBILITY</div><div class="report-type">RESPONSE INTELLIGENCE</div><h1>AI Response Report</h1><p class="subtitle">Captured AI answers and brand visibility signals for <strong>${escapeHtml(options.brandName)}</strong></p><div class="report-meta"><div><span>REPORTING PERIOD</span><strong>${escapeHtml(options.lookback ?? "1m")}</strong></div><div><span>MODEL FILTER</span><strong>${escapeHtml(options.model || "All models")}</strong></div><div><span>GENERATED</span><strong>${escapeHtml(generated)}</strong></div></div></header>
		<section class="overview"><div class="section-title"><span>01</span><div><h2>Report overview</h2><p>Summary of the captured responses included in this report.</p></div></div><div class="kpi-grid"><div class="kpi"><span class="kpi-label">RESPONSES</span><strong>${records.length}</strong><span class="kpi-note">Captured answers</span></div><div class="kpi"><span class="kpi-label">BRAND MENTIONS</span><strong>${brandMentionCount}</strong><span class="kpi-note">Responses mentioning ${escapeHtml(options.brandName)}</span></div><div class="kpi"><span class="kpi-label">AI MODELS</span><strong>${uniqueModels.length}</strong><span class="kpi-note">Models represented</span></div><div class="kpi"><span class="kpi-label">PROMPTS COVERED</span><strong>${uniquePrompts}</strong><span class="kpi-note">Distinct prompt IDs</span></div></div><div class="coverage"><div><span class="coverage-label">MODEL COVERAGE</span><strong>${escapeHtml(uniqueModels.join(" · ") || "No model information")}</strong></div><div><span class="coverage-label">FILTERS APPLIED</span><strong>${escapeHtml([options.query ? `Search: ${options.query}` : "", options.sentiment && options.sentiment !== "all" ? `Sentiment: ${options.sentiment}` : "", options.tags?.length ? `Tags: ${options.tags.join(", ")}` : "", options.country ? `Country: ${options.country}` : "", options.market ? `Market: ${options.market}` : ""].filter(Boolean).join(" · ") || "No additional filters")}</strong></div></div></section>
		<section class="responses-section"><div class="section-title"><span>02</span><div><h2>Captured AI responses</h2><p>${records.length} response${records.length === 1 ? "" : "s"} · Original answers presented in readable format</p></div></div>${responseCards || `<div class="empty-state">No matching responses were found for the selected filters.</div>`}</section>${rawAppendix}
		<footer class="report-footer"><span>ROAS AI VISIBILITY · RESPONSE INTELLIGENCE</span><span>CONFIDENTIAL REPORT</span></footer></div>
		<style>
		@page { size: A4; margin: 15mm 14mm 17mm; }
		* { box-sizing: border-box; }
		.report { color:#1e293b; font-family: Arial, Helvetica, sans-serif; font-size:10pt; line-height:1.55; }
		.cover-header { padding:7mm 0 8mm; border-bottom:3px solid #1d4ed8; margin-bottom:9mm; }
		.brand-label { font-size:11pt; font-weight:800; letter-spacing:1.4px; color:#102b46; }
		.brand-label span { color:#3b82f6; }
		.report-type { margin-top:15mm; font-size:8pt; font-weight:700; letter-spacing:2px; color:#2563eb; }
		.cover-header h1 { font-size:30pt; line-height:1.12; color:#102b46; margin:3mm 0 3mm; letter-spacing:-.5px; }
		.subtitle { color:#52647a; font-size:11pt; margin:0; }
		.report-meta { display:flex; gap:7mm; margin-top:9mm; padding-top:5mm; border-top:1px solid #dce4ee; }
		.report-meta div { flex:1; min-width:0; }
		.report-meta span,.coverage-label { display:block; color:#64748b; font-size:7.5pt; font-weight:700; letter-spacing:1px; margin-bottom:1.5mm; }
		.report-meta strong { color:#1e293b; font-size:9pt; }
		.section-title { display:flex; gap:4mm; align-items:flex-start; margin:0 0 5mm; }
		.section-title>span { color:#2563eb; font-size:9pt; font-weight:800; padding-top:1mm; }
		.section-title h2 { margin:0; font-size:17pt; color:#102b46; letter-spacing:-.2px; }
		.section-title p { margin:1mm 0 0; color:#64748b; font-size:9pt; }
		.kpi-grid { display:grid; grid-template-columns:repeat(4,1fr); gap:3mm; margin-bottom:5mm; }
		.kpi { background:#f4f7fb; border:1px solid #e1e8f0; border-radius:5px; padding:4mm 3mm; min-height:24mm; }
		.kpi-label { display:block; font-size:7pt; font-weight:700; color:#64748b; letter-spacing:.8px; }
		.kpi strong { display:block; font-size:22pt; color:#1d4ed8; margin:2mm 0 1mm; }
		.kpi-note { font-size:7.5pt; color:#64748b; }
		.coverage { border:1px solid #e1e8f0; border-radius:5px; padding:4mm; display:flex; gap:7mm; }
		.coverage>div { flex:1; }
		.coverage strong { display:block; font-size:8.5pt; color:#334155; line-height:1.5; font-weight:600; }
		.responses-section { margin-top:10mm; }
		.response-card { border:1px solid #dce4ee; border-radius:5px; padding:5mm; margin:0 0 5mm; page-break-inside:avoid; break-inside:avoid; }
		.response-heading { display:flex; align-items:center; justify-content:space-between; gap:3mm; padding-bottom:3mm; border-bottom:1px solid #e8edf4; }
		.response-number { font-size:7.5pt; font-weight:800; letter-spacing:1px; color:#1d4ed8; }
		.mention-pill { display:inline-block; margin-left:3mm; padding:1mm 2mm; border-radius:12px; font-size:7pt; font-weight:700; }
		.mention-yes { background:#e8f7ef; color:#137547; }
		.mention-no { background:#f1f5f9; color:#64748b; }
		.response-date { font-size:7.5pt; color:#64748b; text-align:right; }
		.prompt-block { margin:4mm 0; padding:3mm; background:#f5f8fc; border-left:3px solid #60a5fa; }
		.eyebrow { font-size:7pt; font-weight:800; letter-spacing:1px; color:#64748b; margin-bottom:1.5mm; }
		.prompt-text { color:#24364b; font-size:10pt; font-weight:600; white-space:pre-wrap; overflow-wrap:anywhere; }
		.model-line { font-size:8pt; color:#64748b; margin-bottom:3mm; }
		.model-line strong { color:#334155; }
		.detail-line { display:flex; gap:2mm; margin:1.5mm 0; font-size:8pt; color:#475569; }
		.detail-label { color:#64748b; font-weight:700; flex:0 0 32mm; }
		.answer-block { margin-top:4mm; }
		.answer-text { font-size:9.5pt; line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; color:#24364b; }
		.empty-state { padding:10mm; text-align:center; color:#64748b; background:#f8fafc; border:1px dashed #cbd5e1; }
		.raw-appendix { page-break-before:always; break-before:page; }
		.appendix-intro { padding:5mm 0; border-bottom:2px solid #64748b; margin-bottom:5mm; }
		.appendix-intro h2 { font-size:20pt; color:#102b46; margin:1mm 0 2mm; }
		.appendix-intro p { color:#64748b; font-size:9pt; }
		.raw-card { margin:0 0 5mm; page-break-inside:avoid; break-inside:avoid; border:1px solid #e2e8f0; border-radius:4px; padding:4mm; }
		.raw-card h3 { font-size:9pt; margin:0 0 2mm; color:#1e293b; }
		.raw-prompt { font-size:8pt; color:#475569; }
		.raw-card pre { white-space:pre-wrap; overflow-wrap:anywhere; word-break:break-word; font-size:7.5pt; line-height:1.4; background:#f8fafc; border:1px solid #e2e8f0; padding:3mm; color:#334155; }
		.report-footer { margin-top:8mm; padding-top:3mm; border-top:1px solid #dce4ee; display:flex; justify-content:space-between; color:#64748b; font-size:7pt; letter-spacing:.5px; }
		@media print { .response-card,.raw-card { box-shadow:none; } }
		</style>`;
	openPrintReport("AI Response Intelligence Report", body);
}


export async function exportResponses(
	options: ResponsesExportOptions & { format: "pdf" | "xlsx" | "csv" },
) {
	const records = await fetchAllResponses(options);
	const responseRows = buildResponseRows(records);
	const mentionRows = buildMentionRows(records, options.brandName);
	const webQueryRows = buildWebQueryRows(records);

	if (options.format === "pdf") {
		buildPdf(options, records);
		return;
	}
	if (options.format === "xlsx") {
		const workbook = new ExcelJS.Workbook();
		workbook.creator = "ROAS AI Visibility";
		workbook.created = new Date();
		const summary = workbook.addWorksheet("Summary");
		summary.addRows([
			["ROAS AI Visibility — Responses Report"],
			["Brand", options.brandName],
			["Reporting Period", options.lookback ?? "1m"],
			["Model", options.model || "All Models"],
			["Search", options.query || "None"],
			["Sentiment", options.sentiment || "All"],
			["Tags", options.tags?.join(", ") || "All"],
			["Prompt IDs", options.promptIds?.join(", ") || "All"],
			["Country", options.country || "All"],
			["Market", options.market || "All"],
			["Responses Exported", records.length],
			["Prompts Covered", new Set(records.map(r => r.promptId)).size],
			["Models Covered", new Set(records.map(r => r.model)).size],
			["Brand Mentioned", records.filter(r => r.brandMentioned).length],
			["Generated At", new Date().toISOString()],
		]);
		summary.getColumn(1).width = 25;
		summary.getColumn(2).width = 50;
		summary.getRow(1).font = { bold: true, size: 16 };
		addObjectSheet(workbook, "Responses", responseRows);
		addObjectSheet(workbook, "Mentions", mentionRows);
		addObjectSheet(workbook, "Web Queries", webQueryRows);
		if (options.includeRawData) {
			addObjectSheet(workbook, "Raw Output", records.map(record => ({
				"Response ID": record.id,
				Prompt: record.promptValue,
				Model: record.model,
				"Raw Output": safeJson(record.rawOutput),
			})));
		}
		const buffer = await workbook.xlsx.writeBuffer();
		downloadBlob(
			new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
			"roas-responses-report.xlsx",
		);
		return;
	}

	const csvRows: unknown[][] = [
		["ROAS AI VISIBILITY — RESPONSES REPORT"],
		["Brand", options.brandName],
		["Reporting Period", options.lookback ?? "1m"],
		["Model", options.model || "All Models"],
		["Search", options.query || "None"],
		["Sentiment", options.sentiment || "All"],
		["Tags", options.tags?.join(", ") || "All"],
		["Prompt IDs", options.promptIds?.join(", ") || "All"],
		["Country", options.country || "All"],
		["Market", options.market || "All"],
		["Responses Exported", records.length],
		["Generated At", new Date().toISOString()],
		[],
		["RESPONSES"],
		responseRows.length ? Object.keys(responseRows[0]) : ["No response records"],
		...responseRows.map(row => Object.values(row)),
		[],
		["MENTIONS"],
		mentionRows.length ? Object.keys(mentionRows[0]) : ["No mention records"],
		...mentionRows.map(row => Object.values(row)),
		[],
		["WEB QUERIES"],
		webQueryRows.length ? Object.keys(webQueryRows[0]) : ["No web query records"],
		...webQueryRows.map(row => Object.values(row)),
	];
	if (options.includeRawData) {
		csvRows.push([], ["RAW OUTPUT APPENDIX"], ["Response ID", "Prompt", "Model", "Raw Output"]);
		csvRows.push(...records.map(record => [record.id, record.promptValue, record.model, safeJson(record.rawOutput)]));
	}
	downloadBlob(
		new Blob(["\uFEFF", makeCsv(csvRows)], { type: "text/csv;charset=utf-8;" }),
		"roas-responses-report.csv",
	);
}
