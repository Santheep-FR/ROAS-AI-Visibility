import ExcelJS from "exceljs";
import type { Landscape } from "@/lib/landscape";
import type { ShareOfVoiceEntry, ShareOfVoiceResponse } from "@/server/analysis";
import { escapeHtml, openPrintReport } from "@/lib/print-report";

export interface ShareOfVoiceExportOptions {
	brandName: string;
	data: ShareOfVoiceResponse;
	landscape: Landscape;
	lookback: string;
	model?: string;
	includeRawData?: boolean;
}

type Row = Record<string, unknown>;


const COLORS = ["#2563eb", "#0f766e", "#7c3aed", "#ea580c", "#0891b2", "#be123c", "#4f46e5", "#65a30d", "#9333ea", "#475569"];
const EXCEL = {
	navy: "FF14243A",
	blue: "FF2563EB",
	lightBlue: "FFEAF2FF",
	pale: "FFF5F8FC",
	border: "FFDCE4EE",
	muted: "FF64748B",
	white: "FFFFFFFF",
	green: "FF0F766E",
};

const pct = (value: number | null | undefined) => value == null ? "" : `${(value * 100).toFixed(1)}%`;
const metric = (value: number | null | undefined) => value == null ? "" : Number.isInteger(value) ? String(value) : value.toFixed(2);

function downloadBlob(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}


function csvCell(value: unknown): string {
	const text = value == null
		? ""
		: value instanceof Date
			? value.toISOString()
			: typeof value === "object"
				? JSON.stringify(value)
				: String(value);
	// Prefix formula-like values to avoid spreadsheet formula injection.
		const safe = /^[=+@\-]/.test(text) ? `'${text}` : text;
		return `"${safe.replace(/"/g, '""')}"`;
}


function makeCsv(sections: { title: string; rows: unknown[][] }[]) {
	const lines: string[] = [];
	for (const section of sections) {
		if (lines.length) lines.push("", "\uFEFF");
		lines.push(csvCell(section.title));
		for (const row of section.rows) lines.push(row.map(csvCell).join(","));
	}
	return `\uFEFF${lines.join("\r\n")}`;
}


function leaderboardRows(entries: ShareOfVoiceEntry[]): Row[] {
	return entries.map((entry, index) => ({
		Rank: index + 1,
		Company: entry.name,
		"Brand Type": entry.isBrand ? "Your Brand" : "Competitor",
		Mentions: entry.mentions,
		"Share of Voice": entry.share,
		"Share of Voice (%)": pct(entry.share),
		"Prompts Appeared In": entry.prompts,
	}));
}


function dailyRows(landscape: Landscape): Row[] {
	return landscape.dates.flatMap((date, dateIndex) =>
		landscape.companies.map((company) => ({
			Date: date,
			Company: company.name,
			"Brand Type": company.isBrand ? "Your Brand" : "Competitor",
			"Share of Voice": company.series.share[dateIndex] ?? null,
			"Share of Voice (%)": pct(company.series.share[dateIndex]),
			Visibility: company.series.visibility[dateIndex] ?? null,
			"Visibility (%)": pct(company.series.visibility[dateIndex]),
			Sentiment: company.series.sentiment[dateIndex] ?? null,
			Position: company.series.position[dateIndex] ?? null,
		})),
	);
}


function modelRows(landscape: Landscape): Row[] {
	return landscape.companies.flatMap((company) =>
		landscape.models.map((model) => {
			const values = company.byModel[model];
			return {
				Company: company.name,
				"Brand Type": company.isBrand ? "Your Brand" : "Competitor",
				"AI Model": model,
				Visibility: values?.visibility ?? null,
				"Visibility (%)": pct(values?.visibility),
				"Share of Voice": values?.share ?? null,
				"Share of Voice (%)": pct(values?.share),
				Sentiment: values?.sentiment ?? null,
				Position: values?.position ?? null,
			};
		}),
	);
}


function detailedRows(options: ShareOfVoiceExportOptions): Row[] {
	const { landscape } = options;
	return landscape.dates.flatMap((date, dateIndex) =>
		landscape.companies.map((company) => {
			const share = company.series.share[dateIndex];
			const visibility = company.series.visibility[dateIndex];
			const sentiment = company.series.sentiment[dateIndex];
			const position = company.series.position[dateIndex];
			return {
				Date: date,
				Company: company.name,
				"Brand Type": company.isBrand ? "Your Brand" : "Competitor",
				Share: share,
				"Share (%)": pct(share),
				Visibility: visibility,
				"Visibility (%)": pct(visibility),
				Sentiment: sentiment,
				Position: position,
				"AI Models Included": landscape.models.join(", "),
			};
		}),
	);
}


function makeSections(options: ShareOfVoiceExportOptions) {
	const leaders = leaderboardRows(options.data.entries);
	const daily = dailyRows(options.landscape);
	const models = modelRows(options.landscape);
	const details = detailedRows(options);
	const summary = [
		["Metric", "Value"],
		["Brand", options.brandName],
		["Reporting Period", options.lookback],
		["AI Model", options.model || "All models"],
		["Evaluations (runs)", options.data.totalRuns],
		["Brand Share of Voice", pct(options.data.brandShare)],
		["Companies included", options.data.entries.length],
		["AI models", options.landscape.models.join(", ")],
		["Trend dates", options.landscape.dates.length],
		["Generated at", new Date().toLocaleString()],
	];
	return {
		leaders,
		daily,
		models,
			details,
		sections: [
			{ title: "REPORT SUMMARY", rows: summary },
			{ title: "SHARE OF VOICE LEADERBOARD", rows: leaders.length ? [Object.keys(leaders[0]), ...leaders.map((row) => Object.values(row))] : [["No leaderboard data"]] },
			{ title: "DAILY SHARE OF VOICE", rows: daily.length ? [Object.keys(daily[0]), ...daily.map((row) => Object.values(row))] : [["No daily trend data"]] },
			{ title: "AI MODEL BREAKDOWN", rows: models.length ? [Object.keys(models[0]), ...models.map((row) => Object.values(row))] : [["No model data"]] },
			...(options.includeRawData ? [{ title: "DETAILED DATA APPENDIX (AGGREGATED)", rows: details.length ? [Object.keys(details[0]), ...details.map((row) => Object.values(row))] : [["No detailed data available"]] }] : []),
		],
	};
}


function styleSheet(sheet: ExcelJS.Worksheet, rows: Row[]) {
	if (!rows.length) {
		sheet.addRow(["No data available"]);
		sheet.getCell("A1").font = { italic: true, color: { argb: EXCEL.muted } };
		return;
	}
	const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
	sheet.columns = keys.map((key) => ({
		header: key,
		key,
		width: Math.min(Math.max(key.length + 4, 16), key.toLowerCase().includes("company") ? 34 : 28),
	}));
	sheet.addRows(rows.map((row) => Object.fromEntries(keys.map((key) => [key, row[key] ?? ""]))));
	sheet.views = [{ state: "frozen", ySplit: 1 }];
	sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: keys.length } };
	const header = sheet.getRow(1);
	header.height = 28;
	header.font = { bold: true, color: { argb: EXCEL.white }, size: 10 };
	header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: EXCEL.navy } };
	header.alignment = { vertical: "middle", wrapText: true };
	for (let r = 2; r <= sheet.rowCount; r++) {
		const row = sheet.getRow(r);
		row.height = 21;
		row.alignment = { vertical: "middle" };
		if (r % 2 === 0) row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: EXCEL.pale } };
		row.eachCell((cell) => {
			cell.border = { bottom: { style: "thin", color: { argb: EXCEL.border } } };
			if (typeof cell.value === "number") cell.numFmt = "#,##0.00;[Red]-#,##0.00";
			if (typeof cell.value === "string" && cell.value.endsWith("%")) cell.alignment = { horizontal: "right", vertical: "middle" };
		});
	}
	// Visually distinguish the user's own brand without changing values.
	const brandTypeColumn = keys.indexOf("Brand Type") + 1;
	if (brandTypeColumn > 0) {
		for (let r = 2; r <= sheet.rowCount; r++) {
			if (sheet.getCell(r, brandTypeColumn).value === "Your Brand") {
				for (let c = 1; c <= keys.length; c++) {
					sheet.getCell(r, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: EXCEL.lightBlue } };
					sheet.getCell(r, c).font = { bold: true, color: { argb: EXCEL.navy } };
			}
			}
		}
	}
}


function addDataSheet(workbook: ExcelJS.Workbook, name: string, rows: Row[]) {
	const sheet = workbook.addWorksheet(name);
	styleSheet(sheet, rows);
	return sheet;
}


function buildPdf(options: ShareOfVoiceExportOptions): string {
	const entries = options.data.entries;
	const companies = options.landscape.companies;
	const dates = options.landscape.dates;
	const maxMentions = Math.max(1, ...entries.map((entry) => entry.mentions));
	const bars = entries.map((entry) => `
		<div class="bar-row">
			<div class="bar-label">${escapeHtml(entry.name)}${entry.isBrand ? " <b>(Your Brand)</b>" : ""}</div>
			<div class="bar-track"><div class="bar-fill ${entry.isBrand ? "brand" : ""}" style="width:${Math.max(1, entry.mentions / maxMentions * 100)}%"></div></div>
			<div class="bar-value">${escapeHtml(pct(entry.share))}</div>
		</div>`).join("");

	const leaderboard = entries.map((entry, index) => `
		<tr class="${entry.isBrand ? "brand-row" : ""}">
			<td>${index + 1}</td><td>${escapeHtml(entry.name)}${entry.isBrand ? " <strong>(Your Brand)</strong>" : ""}</td>
			<td class="number">${entry.mentions.toLocaleString()}</td><td class="number">${escapeHtml(pct(entry.share))}</td><td class="number">${entry.prompts.toLocaleString()}</td>
		</tr>`).join("");

	const trendSvg = buildTrendSvg(options.landscape);
	const trendRows = dates.map((date, index) => `<tr><td>${escapeHtml(date)}</td>${companies.map((company) => `<td class="number">${escapeHtml(pct(company.series.share[index]))}</td>`).join("")}</tr>`).join("");
	const modelRowsHtml = companies.flatMap((company) => options.landscape.models.map((model) => {
		const values = company.byModel[model];
		return `<tr class="${company.isBrand ? "brand-row" : ""}"><td>${escapeHtml(company.name)}</td><td>${escapeHtml(model)}</td><td class="number">${escapeHtml(pct(values?.share))}</td><td class="number">${escapeHtml(pct(values?.visibility))}</td><td class="number">${escapeHtml(metric(values?.sentiment))}</td><td class="number">${escapeHtml(metric(values?.position))}</td></tr>`;
	})).join("");
	const detailedAppendixRows = detailedRows(options).map((row) => `
		<tr><td>${escapeHtml(row.Date)}</td><td>${escapeHtml(row.Company)}</td><td class="number">${escapeHtml(row["Share (%)"])}</td><td class="number">${escapeHtml(row["Visibility (%)"])}</td><td class="number">${escapeHtml(row.Sentiment)}</td><td class="number">${escapeHtml(row.Position)}</td></tr>`).join("");
	const appendix = options.includeRawData ? `
		<section class="report-section">
			<div class="eyebrow">04 / DATA APPENDIX</div><h1>Detailed data</h1>
			<p class="note">Aggregated date-by-company analytics. This appendix does not contain individual AI response text or raw prompt-run records.</p>
			<table><thead><tr><th>Date</th><th>Company</th><th>Share</th><th>Visibility</th><th>Sentiment</th><th>Position</th></tr></thead>
			<tbody>${detailedAppendixRows || "<tr><td colspan='6'>No detail available</td></tr>"}</tbody></table>
		</section>` : "";
	const generatedAt = new Date().toLocaleString();

	return `
		<div class="report-shell">
		<section class="cover">
			<div class="brandmark">ROAS <span>/</span> AI VISIBILITY</div>
			<div class="cover-content"><div class="eyebrow">COMPETITIVE INTELLIGENCE REPORT</div>
			<h1>Share of<br/>Voice</h1><div class="rule"></div><h2>${escapeHtml(options.brandName)}</h2>
			<p>How AI engines mention your brand compared with tracked competitors.</p></div>
			<div class="cover-meta"><div><small>REPORTING PERIOD</small><b>${escapeHtml(options.lookback)}</b></div><div><small>AI MODEL</small><b>${escapeHtml(options.model || "All models")}</b></div><div><small>RUNS</small><b>${options.data.totalRuns.toLocaleString()}</b></div><div><small>GENERATED</small><b>${escapeHtml(generatedAt)}</b></div></div>
		</section>
		<section class="report-section executive-section">
			<div class="eyebrow">01 / EXECUTIVE SUMMARY</div><h1>Share of Voice at a glance</h1>
			<div class="kpis"><div><small>Your Share of Voice</small><strong>${escapeHtml(pct(options.data.brandShare))}</strong></div><div><small>Evaluations</small><strong>${options.data.totalRuns.toLocaleString()}</strong></div><div><small>Companies tracked</small><strong>${entries.length.toLocaleString()}</strong></div><div><small>AI Models</small><strong>${options.landscape.models.length.toLocaleString()}</strong></div></div>
			<div class="chart-card"><h2>Share comparison</h2><p class="note">Share represents each company's portion of tracked brand and competitor mentions.</p>${bars}</div>
			<h2>Leaderboard</h2><table><thead><tr><th>Rank</th><th>Company</th><th class="number">Mentions</th><th class="number">Share</th><th class="number">Prompts</th></tr></thead><tbody>${leaderboard || "<tr><td colspan='5'>No data</td></tr>"}</tbody></table>
		</section>
		<section class="report-section trends-section">
			<div class="eyebrow">02 / PERFORMANCE TRENDS</div><h1>Share of Voice over time</h1><p class="note">Daily trend across the reporting window for your brand and tracked competitors.</p><div class="chart-card">${trendSvg}</div>
			<h2>Daily values</h2><table><thead><tr><th>Date</th>${companies.map((company) => `<th class="number">${escapeHtml(company.name)}</th>`).join("")}</tr></thead><tbody>${trendRows}</tbody></table>
		</section>
		<section class="report-section model-section">
			<div class="eyebrow">03 / AI MODEL ANALYSIS</div><h1>Share by AI model</h1><table><thead><tr><th>Company</th><th>AI Model</th><th class="number">Share</th><th class="number">Visibility</th><th class="number">Sentiment</th><th class="number">Position</th></tr></thead><tbody>${modelRowsHtml}</tbody></table>
		</section>
		${appendix}
		</div>
		<style>
			:root{--navy:#14243a;--ink:#1e293b;--muted:#64748b;--line:#dbe4ee;--surface:#f5f8fc;--blue:#2563eb;--blue-soft:#eaf2ff}
			*{box-sizing:border-box}body{font:9px/1.42 Arial,Helvetica,sans-serif;color:var(--ink);margin:0;background:#fff}
			h1{font-size:25px;line-height:1.12;color:var(--navy);margin:5px 0 12px;letter-spacing:-.45px}h2{font-size:13px;color:var(--navy);margin:13px 0 7px}
			.report-shell{background:#fff}.cover{min-height:190mm;padding:20mm 18mm 16mm;display:flex;flex-direction:column;justify-content:space-between;color:#fff;background:linear-gradient(135deg,#0b1428,#1b3158);page-break-after:always}
			.brandmark{font-size:14px;font-weight:800;letter-spacing:2px}.brandmark span{color:#60a5fa}.cover-content{margin:14mm 0}.eyebrow{font-size:8px;font-weight:bold;letter-spacing:1.8px;color:#3b82f6;margin-bottom:6px}
			.cover h1{font-size:44px;color:#fff;margin:8px 0 15px;letter-spacing:-1px}.cover h2{color:#fff;font-size:19px;margin:0}.cover p{color:#cbd5e1;font-size:11px;max-width:440px}
			.rule{width:54px;height:4px;background:#60a5fa;margin:16px 0}.cover-meta{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;border-top:1px solid #ffffff40;padding-top:12px}
			.cover-meta small{display:block;color:#aebdd2;font-size:7px;letter-spacing:1px;margin-bottom:4px}.cover-meta b{display:block;color:#fff;font-size:9px}
			.report-section{padding:2mm 0 4mm;page-break-after:auto;break-inside:auto}.executive-section{page-break-after:always}.trends-section{page-break-after:always}.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin:10px 0}
			.kpis div,.chart-card{border:1px solid var(--line);border-radius:7px;padding:9px;background:#fff}.kpis div{box-shadow:0 1px 5px #14243a08}.kpis small{display:block;color:var(--muted);font-size:7px}.kpis strong{display:block;color:var(--navy);font-size:21px;margin-top:3px}
			.chart-card{margin:8px 0;break-inside:avoid}.note{color:var(--muted);font-size:8px;margin:4px 0}.bar-row{display:grid;grid-template-columns:130px 1fr 48px;gap:8px;align-items:center;margin:6px 0}
			.bar-label{overflow-wrap:anywhere;font-weight:600}.bar-track{height:9px;background:#edf2f7;border-radius:10px;overflow:hidden}.bar-fill{height:100%;background:#94a3b8;border-radius:10px}.bar-fill.brand{background:#2563eb}.bar-value{text-align:right;font-weight:bold;color:var(--navy)}
			table{width:100%;border-collapse:collapse;margin:7px 0 10px;font-size:7.5px;table-layout:auto}th{background:#edf2f8;text-align:left;color:#334155;font-weight:700}th,td{padding:4.5px 6px;border-bottom:1px solid var(--line)} .number{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.brand-row{background:var(--blue-soft)}.brand-row td{font-weight:600;color:var(--navy)}
			svg{width:100%;height:auto;display:block}.legend{display:flex;flex-wrap:wrap;gap:6px 10px;margin-top:8px}.legend-item{font-size:7px;color:#475569}.legend-dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:4px}
			@media screen{body{max-width:1120px;margin:24px auto;padding:24px;box-shadow:0 5px 35px #0f172a20}.cover{min-height:700px}}
			@page{size:A4 landscape;margin:10mm 11mm 12mm}@page:first{margin:0}
			@media print{body{margin:0;padding:0;max-width:none}.cover{height:210mm;min-height:210mm;width:297mm;margin:0}.report-section{padding-top:1mm}thead{display:table-header-group}tr{break-inside:avoid}table,.chart-card{break-inside:auto}h1,h2{break-after:avoid} .chart-card{break-inside:avoid} }
		</style>
	`;
}


function buildTrendSvg(landscape: Landscape): string {
	const { dates, companies } = landscape;
	const width = 900, height = 330, left = 55, right = 24, top = 24, bottom = 48;
	const chartW = width - left - right, chartH = height - top - bottom;
	const values = companies.flatMap((company) => company.series.share.filter((value): value is number => value != null));
	if (!dates.length || !values.length) return `<p class="note">No trend data available.</p>`;
	const max = Math.max(0.001, ...values);
	const x = (i: number) => left + (dates.length <= 1 ? chartW / 2 : i / (dates.length - 1) * chartW);
	const y = (value: number) => top + chartH - (value / max) * chartH;
	const grid = [0, 0.5, 1].map((fraction) => {
		const yy = top + chartH * fraction;
		const label = `${Math.round((1 - fraction) * max * 100)}%`;
		return `<line x1="${left}" y1="${yy}" x2="${width - right}" y2="${yy}" stroke="#e2e8f0" stroke-width="1"/><text x="${left - 8}" y="${yy + 4}" text-anchor="end" fill="#64748b" font-size="10">${label}</text>`;
	}).join("");
	const lines = companies.map((company, index) => {
		const pts = company.series.share.map((value, i) => value == null ? null : `${x(i)},${y(value)}`).filter((point): point is string => point !== null).join(" ");
		if (!pts) return "";
		const color = COLORS[index % COLORS.length];
		return `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="${company.isBrand ? 3.5 : 2}" stroke-linejoin="round" stroke-linecap="round" opacity="${company.isBrand ? 1 : .75}"/>`;
	}).join("");
	const legend = companies.map((company, index) => `<span class="legend-item"><i class="legend-dot" style="background:${COLORS[index % COLORS.length]}"></i>${escapeHtml(company.name)}${company.isBrand ? " (You)" : ""}</span>`).join("");
	return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Share of Voice trend">${grid}${lines}<text x="${left}" y="${height - 12}" fill="#64748b" font-size="11">${escapeHtml(dates[0])}</text><text x="${width - right}" y="${height - 12}" text-anchor="end" fill="#64748b" font-size="11">${escapeHtml(dates[dates.length - 1])}</text></svg><div class="legend">${legend}</div>`;
}


export async function exportShareOfVoiceExcel(options: ShareOfVoiceExportOptions) {
	const workbook = new ExcelJS.Workbook();
	workbook.creator = "ROAS AI Visibility";
	workbook.subject = "Share of Voice competitive analysis";
	workbook.title = `Share of Voice — ${options.brandName}`;
	workbook.created = new Date();
	workbook.modified = new Date();
	workbook.company = "ROAS AI Visibility";
	workbook.views = [{ activeTab: 0 }];
	const sections = makeSections(options);

	const summarySheet = workbook.addWorksheet("Summary");
	summarySheet.columns = [{ header: "Metric", key: "metric", width: 30 }, { header: "Value", key: "value", width: 48 }];
	summarySheet.addRow(["ROAS AI VISIBILITY | SHARE OF VOICE"]);
	summarySheet.mergeCells("A1:B1");
	summarySheet.getRow(1).height = 30;
	summarySheet.getRow(1).font = { bold: true, size: 16, color: { argb: EXCEL.white } };
	summarySheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: EXCEL.navy } };
	summarySheet.getRow(1).alignment = { vertical: "middle" };
	summarySheet.addRow(["Brand", options.brandName]);
	summarySheet.addRow(["Reporting Period", options.lookback]);
	summarySheet.addRow(["AI Model", options.model || "All models"]);
	summarySheet.addRow(["Evaluations (runs)", options.data.totalRuns]);
	summarySheet.addRow(["Brand Share of Voice", pct(options.data.brandShare)]);
	summarySheet.addRow(["Companies included", options.data.entries.length]);
	summarySheet.addRow(["AI models", options.landscape.models.join(", ")]);
	summarySheet.addRow(["Trend dates", options.landscape.dates.length]);
	summarySheet.addRow(["Generated at", new Date().toLocaleString()]);
	summarySheet.getColumn(1).font = { bold: true, color: { argb: EXCEL.navy } };
	for (let r = 2; r <= summarySheet.rowCount; r++) {
		const row = summarySheet.getRow(r);
		row.height = 23;
		if (r % 2 === 0) row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: EXCEL.pale } };
		row.eachCell((cell) => cell.border = { bottom: { style: "thin", color: { argb: EXCEL.border } } });
	}
	summarySheet.views = [{ state: "frozen", ySplit: 1 }];

	addDataSheet(workbook, "Leaderboard", sections.leaders);
	addDataSheet(workbook, "Daily Share", sections.daily);
	addDataSheet(workbook, "AI Models", sections.models);
	if (options.includeRawData) addDataSheet(workbook, "Detailed Data", sections.details);

	const buffer = await workbook.xlsx.writeBuffer();
	downloadBlob(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "ROAS-Share-of-Voice-Report.xlsx");
}


export function exportShareOfVoiceCsv(options: ShareOfVoiceExportOptions) {
	const sections = makeSections(options).sections;
	downloadBlob(new Blob([makeCsv(sections)], { type: "text/csv;charset=utf-8;" }), "ROAS-Share-of-Voice-Report.csv");
}


export function exportShareOfVoicePdf(options: ShareOfVoiceExportOptions) {
	openPrintReport("Share of Voice Report", buildPdf(options));
}
