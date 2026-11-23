import ExcelJS from "exceljs";
import type { Landscape } from "@/lib/landscape";
import type { BrandSentiment } from "@/server/analytics-core";
import { escapeHtml, openPrintReport } from "@/lib/print-report";

export interface SentimentExportOptions {
  brandName: string;
  data: BrandSentiment;
  landscape: Landscape;
  lookback: string;
  model?: string;
  includeRawData?: boolean;
}

type Row = Record<string, unknown>;
const SENTIMENTS = ["positive", "neutral", "mixed", "negative"] as const;
const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pct = (n: number | null | undefined) => n == null ? "—" : `${(n * 100).toFixed(1)}%`;
const html = (value: unknown) => escapeHtml(String(value ?? ""));
const numeric = (value: unknown, digits = 2) => typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : value ?? "";

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function csvCell(value: unknown): string {
  const raw = value == null ? "" : value instanceof Date ? value.toISOString() : typeof value === "object" ? JSON.stringify(value) : String(value);
  // Prevent spreadsheet formula execution while retaining a readable CSV value.
  const safe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
function sentimentRows(options: SentimentExportOptions): Row[] {
  return options.data.prompts.map((p) => ({
    Prompt: p.value || "(untitled prompt)", Tags: p.tags.join(" · "),
    Mentions: SENTIMENTS.reduce((sum, s) => sum + p.sentiment[s], 0),
    "Sentiment score (0–100)": p.sentiment.score == null ? "" : Math.round(p.sentiment.score * 100),
    Positive: p.sentiment.positive, Neutral: p.sentiment.neutral, Mixed: p.sentiment.mixed, Negative: p.sentiment.negative,
  }));
}
function modelRows(landscape: Landscape): Row[] {
  return landscape.companies.flatMap((company) => landscape.models.map((model) => ({
    Company: company.name, "Tracked brand": company.isBrand ? "Yes" : "No", Model: model,
    "Sentiment score": company.byModel[model]?.sentiment == null ? "" : Number(company.byModel[model].sentiment.toFixed(2)),
  })));
}
function trendRows(landscape: Landscape): Row[] {
  return landscape.dates.map((date, index) => {
    const row: Row = { Date: date };
    for (const c of landscape.companies) row[c.name] = c.series.sentiment[index] == null ? "" : Number(c.series.sentiment[index]!.toFixed(2));
    return row;
  });
}
function quoteRows(options: SentimentExportOptions): Row[] {
  return [
    ...options.data.praise.map((q) => ({ Category: "Positive", Model: q.model, Date: q.createdAt, Prompt: q.prompt, Passage: q.passage })),
    ...options.data.mixed.map((q) => ({ Category: "Mixed", Model: q.model, Date: q.createdAt, Prompt: q.prompt, Passage: q.passage })),
    ...options.data.criticism.map((q) => ({ Category: "Negative", Model: q.model, Date: q.createdAt, Prompt: q.prompt, Passage: q.passage })),
  ];
}
function sections(options: SentimentExportOptions) {
  const promptRows = sentimentRows(options);
  const models = modelRows(options.landscape);
  const daily = trendRows(options.landscape);
  const quotes = quoteRows(options);
  const brand = options.landscape.companies.find((c) => c.isBrand) ?? options.landscape.companies[0];
  const sentimentCounts = brand?.sentiments;
  const summary: Row[] = [
    { Metric: "Brand", Value: options.brandName },
    { Metric: "Reporting period", Value: options.lookback },
    { Metric: "AI model filter", Value: options.model || "All models" },
    { Metric: "Overall sentiment score (0–100)", Value: brand?.totals.sentiment == null ? "" : Math.round(brand.totals.sentiment * 100) },
    ...SENTIMENTS.map((s) => ({ Metric: `${label(s)} answers`, Value: sentimentCounts?.[s] ?? 0 })),
    { Metric: "Prompts with sentiment", Value: options.data.prompts.length },
    { Metric: "Positive excerpts", Value: options.data.praise.length },
    { Metric: "Mixed excerpts", Value: options.data.mixed.length },
    { Metric: "Negative excerpts", Value: options.data.criticism.length },
    { Metric: "Generated", Value: new Date().toLocaleString() },
  ];
  return {
    summary, promptRows, models, daily, quotes, brand, csvSections: [
      { title: "REPORT SUMMARY", rows: summary },
      { title: "PROMPT SENTIMENT", rows: promptRows },
      { title: "SENTIMENT BY MODEL", rows: models },
      { title: "DAILY SENTIMENT TREND", rows: daily },
      ...(options.includeRawData ? [{ title: "RESPONSE EXCERPTS", rows: quotes }] : []),
    ]
  };
}
function makeCsv(parts: { title: string; rows: Row[] }[]) {
  const out: string[] = [];
  for (const part of parts) {
    if (out.length) out.push("", "");
    out.push(csvCell(part.title));
    if (part.rows.length) {
      const headers = Object.keys(part.rows[0]);
      out.push(headers.map(csvCell).join(","));
      for (const row of part.rows) out.push(headers.map((h) => csvCell(row[h])).join(","));
    } else out.push(csvCell("No data"));
  }
  return `\uFEFF${out.join("\r\n")}`;
}
const NAVY = "FF172B43";
const BLUE = "FF315D86";
const LIGHT = "FFF1F5F9";
const BORDER = "FFDCE4EC";
function styleSheet(sheet: ExcelJS.Worksheet, rows: Row[], title: string) {
  sheet.properties.defaultRowHeight = 20;
  sheet.addRow([title]);
  sheet.mergeCells(1, 1, 1, Math.max(1, Object.keys(rows[0] ?? {}).length));
  const titleCell = sheet.getCell(1, 1);
  titleCell.font = { bold: true, size: 15, color: { argb: "FFFFFFFF" } };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
  titleCell.alignment = { vertical: "middle" };
  sheet.getRow(1).height = 30;
  if (!rows.length) { sheet.addRow(["No data available"]); return; }
  const headers = Object.keys(rows[0]);
  sheet.addRow(headers);
  for (const row of rows) sheet.addRow(headers.map((h) => row[h] ?? ""));
  const header = sheet.getRow(2);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } };
  header.height = 24;
  header.alignment = { vertical: "middle", wrapText: true };
  sheet.views = [{ state: "frozen", ySplit: 2 }];
  sheet.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: headers.length } };
  headers.forEach((h, index) => {
    const col = sheet.getColumn(index + 1);
    const maxContent = Math.max(h.length, ...rows.slice(0, 100).map((r) => String(r[h] ?? "").length));
    col.width = Math.min(60, Math.max(13, maxContent + 2));
    col.alignment = { vertical: "top", wrapText: ["Prompt", "Passage", "Tags"].includes(h) };
  });
  for (let rowIndex = 3; rowIndex <= sheet.rowCount; rowIndex++) {
    const row = sheet.getRow(rowIndex);
    if (rowIndex % 2 === 0) row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: LIGHT } };
    row.eachCell((cell) => { cell.border = { bottom: { style: "thin", color: { argb: BORDER } } }; });
  }
  sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
}
function addSheet(wb: ExcelJS.Workbook, name: string, rows: Row[]) {
  const sheet = wb.addWorksheet(name);
  styleSheet(sheet, rows, name);
}
function buildPdf(options: SentimentExportOptions): string {
  const d = sections(options);
  const counts = d.brand?.sentiments;
  const total = counts ? SENTIMENTS.reduce((sum, s) => sum + counts[s], 0) : 0;
  const score = d.brand?.totals.sentiment;
  const bars = SENTIMENTS.map((s) => {
    const value = counts?.[s] ?? 0;
    const width = total ? (value / total) * 100 : 0;
    return `<div class="bar-row"><div class="bar-label">${label(s)}</div><div class="bar-track"><div class="bar-fill ${s}" style="width:${width.toFixed(1)}%"></div></div><div class="bar-value">${value.toLocaleString()} <span>(${pct(total ? value / total : 0)})</span></div></div>`;
  }).join("");
  const promptTable = d.promptRows.map((r) => `<tr><td class="prompt">${html(r.Prompt)}</td><td>${html(r.Tags)}</td><td class="num">${html(r.Mentions)}</td><td class="num">${html(r["Sentiment score (0–100)"])}</td><td class="num positive">${html(r.Positive)}</td><td class="num">${html(r.Neutral)}</td><td class="num mixed">${html(r.Mixed)}</td><td class="num negative">${html(r.Negative)}</td></tr>`).join("");
  const modelTable = d.models.map((r) => `<tr class="${r["Tracked brand"] === "Yes" ? "brand-row" : ""}"><td>${html(r.Company)}</td><td>${html(r.Model)}</td><td class="num">${html(r["Sentiment score"])}</td></tr>`).join("");
  const dailyTable = d.daily.map((r) => `<tr><td>${html(r.Date)}</td>${options.landscape.companies.map((c) => `<td class="num">${html(r[c.name])}</td>`).join("")}</tr>`).join("");
  const quoteCards = options.includeRawData ? d.quotes.map((q) => `<article class="quote"><div class="quote-meta"><span class="quote-tag ${String(q.Category).toLowerCase()}">${html(q.Category)}</span> ${html(q.Model)} · ${html(q.Date)}</div><h3>${html(q.Prompt)}</h3><p>${html(q.Passage)}</p></article>`).join("") : "";
  const appendix = options.includeRawData ? `<section class="report-section"><h2>Response Excerpts</h2><p class="subnote">Selected response excerpts available in the Sentiment dashboard. This is not a complete raw-run export.</p>${quoteCards || `<p class="empty">No excerpts available for this period.</p>`}</section>` : "";
  return `<div class="report-cover"><div class="cover-brand">ROAS <span>/</span> AI VISIBILITY</div><div class="cover-kicker">SENTIMENT INTELLIGENCE REPORT</div><h1>Brand Sentiment</h1><p class="cover-description">An overview of how AI responses describe <strong>${html(options.brandName)}</strong> when it is mentioned.</p><div class="cover-meta"><div><small>REPORTING PERIOD</small><b>${html(options.lookback)}</b></div><div><small>MODEL FILTER</small><b>${html(options.model || "All models")}</b></div><div><small>GENERATED</small><b>${html(new Date().toLocaleString())}</b></div></div></div>
  <section class="report-section"><h2>Executive Summary</h2><p class="subnote">Sentiment distribution of AI answers that mention your brand.</p><div class="kpi-grid"><div class="kpi"><small>Overall sentiment score</small><strong>${score == null ? "—" : Math.round(score * 100)}<span>/100</span></strong></div><div class="kpi"><small>Prompts analyzed</small><strong>${options.data.prompts.length.toLocaleString()}</strong></div><div class="kpi"><small>Positive excerpts</small><strong>${options.data.praise.length.toLocaleString()}</strong></div><div class="kpi"><small>Negative excerpts</small><strong>${options.data.criticism.length.toLocaleString()}</strong></div></div><h3>Answer distribution</h3>${bars}<div class="legend-note">Counts represent answers classified by sentiment within the selected filters.</div></section>
  <section class="report-section"><h2>Sentiment by Prompt</h2><p class="subnote">Prompt-level sentiment counts and scores. Scores are displayed on a 0–100 scale.</p><table><thead><tr><th>Prompt</th><th>Tags</th><th class="num">Mentions</th><th class="num">Score</th><th class="num">Positive</th><th class="num">Neutral</th><th class="num">Mixed</th><th class="num">Negative</th></tr></thead><tbody>${promptTable || `<tr><td colspan="8" class="empty">No prompt sentiment data available.</td></tr>`}</tbody></table></section>
  <section class="report-section"><h2>Sentiment by AI Model</h2><p class="subnote">Company sentiment scores across the selected AI models.</p><table><thead><tr><th>Company</th><th>AI Model</th><th class="num">Sentiment score</th></tr></thead><tbody>${modelTable || `<tr><td colspan="3" class="empty">No model data available.</td></tr>`}</tbody></table></section>
  <section class="report-section"><h2>Daily Sentiment Trend</h2><p class="subnote">Daily sentiment scores for your brand and competitors. Blank cells indicate no score for that day.</p><table><thead><tr><th>Date</th>${options.landscape.companies.map((c) => `<th>${html(c.name)}</th>`).join("")}</tr></thead><tbody>${dailyTable || `<tr><td colspan="${options.landscape.companies.length + 1}" class="empty">No daily trend data available.</td></tr>`}</tbody></table></section>${appendix}`;
}
const PDF_STYLES = `<style>
@page{size:A4 landscape;margin:13mm 14mm 16mm;@bottom-left{content:"ROAS AI Visibility · Sentiment Report";font:8pt Arial;color:#64748b}@bottom-right{content:"Page " counter(page);font:8pt Arial;color:#64748b}}
*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#182230;font-size:9pt;line-height:1.42;margin:0}h1{font-size:28pt;line-height:1.1;margin:15px 0 10px}h2{font-size:16pt;margin:0 0 10px;padding-bottom:7px;border-bottom:1px solid #dbe3ec;color:#172b43}h3{font-size:11pt;margin:15px 0 8px}.report-cover{background:#172b43;color:#fff;padding:28px 32px;margin:0 0 20px;border-radius:8px}.cover-brand{font-weight:bold;letter-spacing:2px;font-size:11pt}.cover-brand span{color:#8eb7dc}.cover-kicker{margin-top:28px;color:#b9cde0;font-size:9pt;letter-spacing:2px}.cover-description{font-size:12pt;max-width:680px;color:#dce7f1}.cover-meta{display:flex;gap:12px;margin-top:24px}.cover-meta>div{background:#26415e;padding:10px 14px;border-radius:5px;flex:1}.cover-meta small{display:block;color:#a9c1d7;font-size:7.5pt;margin-bottom:4px}.cover-meta b{font-size:9pt}.report-section{margin:18px 0;break-inside:auto}.subnote,.legend-note{color:#64748b;font-size:8.5pt;margin:0 0 10px}.kpi-grid{display:flex;gap:10px;margin:12px 0}.kpi{flex:1;background:#f1f5f9;border:1px solid #e1e8ef;border-radius:6px;padding:11px 13px}.kpi small{display:block;color:#64748b;font-size:8pt}.kpi strong{display:block;font-size:20pt;margin-top:4px;color:#172b43}.kpi strong span{font-size:9pt;color:#64748b;margin-left:3px}.bar-row{display:flex;align-items:center;gap:9px;margin:7px 0}.bar-label{width:65px;font-weight:600}.bar-track{height:13px;background:#e8edf3;flex:1;border-radius:10px;overflow:hidden}.bar-fill{height:100%;border-radius:10px}.bar-fill.positive{background:#119879}.bar-fill.neutral{background:#8a96a5}.bar-fill.mixed{background:#e3a326}.bar-fill.negative{background:#d45c55}.bar-value{width:115px;text-align:right;font-variant-numeric:tabular-nums}.bar-value span{color:#64748b;font-size:8pt}table{width:100%;border-collapse:collapse;font-size:8pt;table-layout:auto}thead{display:table-header-group}th{background:#eaf0f6;color:#26394e;font-weight:700}th,td{padding:5px 6px;border-bottom:1px solid #e1e7ef;text-align:left;vertical-align:top}tr{break-inside:avoid}td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}.prompt{min-width:180px}.brand-row{background:#eaf3ff}.positive{color:#0a8668}.mixed{color:#ad7a08}.negative{color:#bf4b43}.empty{text-align:center;color:#64748b;padding:14px}.quote{border:1px solid #dce4ec;border-radius:6px;padding:11px 13px;margin:9px 0;break-inside:avoid}.quote-meta{font-size:8pt;color:#64748b}.quote-tag{display:inline-block;font-weight:bold;padding:2px 6px;border-radius:10px;background:#eef2f6}.quote-tag.positive{background:#e3f5ef}.quote-tag.mixed{background:#fff3d9}.quote-tag.negative{background:#fde9e7}.quote h3{margin:7px 0}.quote p{white-space:pre-wrap;margin:0;line-height:1.5}.report-section table{margin-top:6px}.legend-note{margin-top:8px}
</style>`;
function openPdf(options: SentimentExportOptions) { openPrintReport("Sentiment Report", PDF_STYLES + buildPdf(options)); }
export async function exportSentimentExcel(options: SentimentExportOptions) {
  const s = sections(options);
  const wb = new ExcelJS.Workbook();
  wb.creator = "ROAS AI Visibility"; wb.subject = "Brand sentiment analytics report"; wb.created = new Date();
  addSheet(wb, "Summary", s.summary);
  addSheet(wb, "Prompt Sentiment", s.promptRows);
  addSheet(wb, "Model Comparison", s.models);
  addSheet(wb, "Daily Trend", s.daily);
  if (options.includeRawData) addSheet(wb, "Response Excerpts", s.quotes);
  const buffer = await wb.xlsx.writeBuffer();
  downloadBlob(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "ROAS-Sentiment-Report.xlsx");
}
export function exportSentimentCsv(options: SentimentExportOptions) {
  const s = sections(options);
  downloadBlob(new Blob([makeCsv(s.csvSections)], { type: "text/csv;charset=utf-8;" }), "ROAS-Sentiment-Report.csv");
}
export function exportSentimentPdf(options: SentimentExportOptions) { openPdf(options); }
