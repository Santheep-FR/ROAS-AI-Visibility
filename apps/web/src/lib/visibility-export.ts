import ExcelJS from "exceljs";
import type { BatchChartDataResponse } from "@/server/visibility";
import { escapeHtml, openPrintReport } from "@/lib/print-report";
import {
  createExportWorkbook,
  styleExportWorksheet,
  setExportColumnWidths,
  exportCsvRows,
  csvDownloadBlob,
  safeExportFileName,
} from "@/lib/export-design-system";

export interface VisibilityPrompt {
  id: string;
  value: string;
  enabled: boolean;
  createdAt: Date | string;
  totalRuns: number;
  brandMentionRate: number;
  competitorMentionRate: number;
  averageWeightedMentions: number;
  hasVisibilityData: boolean;
  lastRunAt: Date | string | null;
  firstEvaluatedAt: Date | string | null;
  tags: string[];
}
export interface VisibilityRawRun { [key: string]: unknown }
export interface VisibilityExportOptions {
  brandName: string;
  prompts: VisibilityPrompt[];
  totalPrompts: number;
  availableTags: string[];
  chartData: BatchChartDataResponse;
  lookback: string;
  model?: string;
  search?: string;
  tags?: string[];
  country?: string;
  market?: string;
  includeRawData?: boolean;
  rawRuns?: VisibilityRawRun[];
}
type ReportRow = Record<string, unknown>;

const COLORS = { navy: "#14243A", navyDark: "#0F172A", blue: "#2563EB", pale: "#DBEAFE", ink: "#1E293B", muted: "#64748B", line: "#E2E8F0", surface: "#F8FAFC", green: "#16A34A", amber: "#D97706" };

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function valueText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toLocaleString();
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
function toReportRows(options: VisibilityExportOptions) {
  const promptRows: ReportRow[] = options.prompts.map((prompt) => ({
    "Prompt ID": prompt.id, Prompt: prompt.value, Status: prompt.enabled ? "Enabled" : "Disabled",
    "Total Runs": prompt.totalRuns, "Brand Mention Rate": prompt.brandMentionRate,
    "Competitor Mention Rate": prompt.competitorMentionRate, "Average Weighted Mentions": prompt.averageWeightedMentions,
    "Has Visibility Data": prompt.hasVisibilityData ? "Yes" : "No", Tags: prompt.tags.join(", "),
    "First Evaluated": prompt.firstEvaluatedAt, "Last Run": prompt.lastRunAt,
  }));
  const dailyRows: ReportRow[] = (options.chartData?.chartData ?? []).map((point) => ({ ...point }));
  const competitorRows: ReportRow[] = (options.chartData?.competitors ?? []).map((competitor) => ({ "Competitor ID": competitor.id, "Competitor Name": competitor.name }));
  return { promptRows, dailyRows, competitorRows };
}
function metadata(options: VisibilityExportOptions) {
  return [
    ["Brand", options.brandName], ["Reporting Period", options.lookback], ["Model", options.model || "All Models"],
    ["Country", options.country || "All Countries"], ["Market", options.market || "All Markets"],
    ["Search", options.search || "None"], ["Selected Tags", options.tags?.join(", ") || "All Tags"],
    ["Total Prompts", options.totalPrompts], ["Prompts in Export", options.prompts.length],
    ["Generated At", new Date().toLocaleString()],
  ] as (string | number)[][];
}
function promptSummary(options: VisibilityExportOptions) {
  const prompts = options.prompts;
  const enabled = prompts.filter((p) => p.enabled).length;
  const withData = prompts.filter((p) => p.hasVisibilityData).length;
  const avgBrandRate = prompts.length ? prompts.reduce((sum, p) => sum + p.brandMentionRate, 0) / prompts.length : 0;
  const avgCompetitorRate = prompts.length ? prompts.reduce((sum, p) => sum + p.competitorMentionRate, 0) / prompts.length : 0;
  const totalRuns = prompts.reduce((sum, p) => sum + p.totalRuns, 0);
  return { enabled, withData, avgBrandRate, avgCompetitorRate, totalRuns };
}
function rowsToTable(title: string, rows: ReportRow[], maxRows?: number): string {
  if (!rows.length) return `<section class="section"><h2>${escapeHtml(title)}</h2><div class="empty">No data available for this section.</div></section>`;
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const visible = maxRows ? rows.slice(0, maxRows) : rows;
  return `<section class="section"><h2>${escapeHtml(title)}</h2><table><thead><tr>${keys.map(k => `<th>${escapeHtml(k)}</th>`).join("")}</tr></thead><tbody>${visible.map(row => `<tr>${keys.map(k => `<td>${escapeHtml(valueText(row[k]))}</td>`).join("")}</tr>`).join("")}</tbody></table>${maxRows && rows.length > maxRows ? `<p class="note">Showing ${maxRows} of ${rows.length} rows. Enable raw data for the complete dataset.</p>` : ""}</section>`;
}
function buildVisibilityPdf(options: VisibilityExportOptions): string {
  const { promptRows, dailyRows, competitorRows } = toReportRows(options);
  const stats = promptSummary(options);
  const kpis = [
    ["Prompts tracked", options.totalPrompts], ["Prompts enabled", stats.enabled], ["Prompts with data", stats.withData], ["Total runs", stats.totalRuns],
    ["Avg. brand mention rate", `${(stats.avgBrandRate * 100).toFixed(2)}%`], ["Avg. competitor mention rate", `${(stats.avgCompetitorRate * 100).toFixed(2)}%`],
  ];
  const metadataHtml = metadata(options).map(([label, val]) => `<div class="meta"><span>${escapeHtml(label)}</span><strong>${escapeHtml(val)}</strong></div>`).join("");
  const rawHtml = options.includeRawData ? rowsToTable("Raw Prompt Runs · Detailed Records", (options.rawRuns ?? []).map(r => ({ ...r }))) : "";
  const promptHtml = rowsToTable("Prompt Performance Summary", promptRows, options.includeRawData ? undefined : 30);
  const dailyHtml = rowsToTable("Visibility Trend · Daily Data", dailyRows, options.includeRawData ? undefined : 45);
  const competitorHtml = rowsToTable("Competitor Overview", competitorRows);
  return `<main class="visibility-report">
    <header class="hero"><div class="eyebrow">ROAS AI VISIBILITY · ANALYTICS</div><h1>Visibility Overview</h1><p>${escapeHtml(options.brandName)} · ${escapeHtml(options.lookback)}</p><div class="filters">${[options.model || "All Models", options.country || "All Countries", options.market || "All Markets", options.tags?.length ? options.tags.join(", ") : "All Tags"].map(x => `<span>${escapeHtml(x)}</span>`).join("")}</div></header>
    <section class="section"><h2>Performance at a glance</h2><div class="kpis">${kpis.map(([label, value]) => `<div class="kpi"><div class="kpi-label">${escapeHtml(label)}</div><div class="kpi-value">${escapeHtml(value)}</div></div>`).join("")}</div></section>
    <section class="section"><h2>Report context</h2><div class="metadata">${metadataHtml}</div></section>
    ${promptHtml}${dailyHtml}${competitorHtml}${rawHtml}
    <footer>Generated ${escapeHtml(new Date().toLocaleString())} · ROAS AI Visibility</footer></main>
    <style>
      :root{--navy:${COLORS.navy};--blue:${COLORS.blue};--ink:${COLORS.ink};--muted:${COLORS.muted};--line:${COLORS.line};--surface:${COLORS.surface}}
      body{font-family:Arial,Helvetica,sans-serif;color:var(--ink);font-size:9pt;background:#fff;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      .visibility-report{padding:18px}.hero{background:linear-gradient(135deg,${COLORS.navyDark},${COLORS.navy} 65%,#1e3a5f);color:white;border-radius:12px;padding:26px;margin-bottom:20px}.eyebrow{font-size:8pt;letter-spacing:1.8pt;color:#bfdbfe;font-weight:bold}.hero h1{color:#fff;font-size:25pt;margin:12px 0 5px}.hero p{color:#cbd5e1;margin:0}.filters{display:flex;flex-wrap:wrap;gap:7px;margin-top:14px}.filters span{border:1px solid #58708f;border-radius:20px;padding:4px 9px;font-size:8pt;color:#e2e8f0}
      .section{margin:20px 0;break-inside:auto}.section h2{font-size:15pt;color:var(--navy);margin:0 0 12px}.kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.kpi{border:1px solid var(--line);border-radius:9px;padding:12px;background:#fff;break-inside:avoid}.kpi-label{font-size:8pt;color:var(--muted);text-transform:uppercase;letter-spacing:.5pt}.kpi-value{font-size:18pt;color:var(--navy);font-weight:bold;margin-top:5px}.metadata{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.meta{border:1px solid var(--line);border-radius:7px;padding:8px;background:var(--surface)}.meta span{display:block;color:var(--muted);font-size:8pt}.meta strong{display:block;color:var(--ink);font-size:9pt;margin-top:3px;overflow-wrap:anywhere}
      table{width:100%;border-collapse:collapse;margin:8px 0 18px;font-size:8pt;table-layout:auto}thead{display:table-header-group}th{background:var(--navy);color:white;text-align:left;padding:7px;border:1px solid var(--navy)}td{padding:6px;border:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}tbody tr:nth-child(even){background:var(--surface)}tr{break-inside:avoid}.note,.empty{color:var(--muted);padding:10px;background:var(--surface);border-radius:6px}footer{border-top:1px solid var(--line);padding-top:8px;color:var(--muted);font-size:8pt;margin-top:24px}
      @page{size:A4 landscape;margin:12mm} @media print{.visibility-report{padding:0}.hero{break-inside:avoid}.section h2{break-after:avoid}table{font-size:7.5pt}}
    </style>`;
}
function addRowsToSheet(workbook: ExcelJS.Workbook, name: string, rows: ReportRow[]) {
  const sheet = workbook.addWorksheet(name);
  if (!rows.length) { sheet.addRow(["No data available"]); sheet.getColumn(1).width = 24; return sheet; }
  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
  sheet.columns = keys.map(key => ({ header: key, key, width: Math.min(Math.max(key.length + 4, 16), 48) }));
  const normalizedRows = rows.map((row) => {
    const normalized: Record<string, unknown> = {};
    for (const key of keys) normalized[key] = row[key] ?? "";
    return normalized;
  });
  sheet.addRows(normalizedRows);
  setExportColumnWidths(sheet, 14, 48);
  styleExportWorksheet(sheet, { headerRow: 1, freezeHeader: true, autoFilter: true, bandedRows: true });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  return sheet;
}
function addMetadataSheet(workbook: ExcelJS.Workbook, options: VisibilityExportOptions) {
  const sheet = workbook.addWorksheet("Visibility Summary");
  sheet.addRows([["VISIBILITY REPORT"], ...metadata(options)]);
  sheet.getColumn(1).width = 26; sheet.getColumn(2).width = 48;
  sheet.getRow(1).height = 30;
  sheet.getRow(1).font = { name: "Aptos", bold: true, size: 16, color: { argb: "FF14243A" } };
  for (let row = 2; row <= sheet.rowCount; row++) {
    sheet.getRow(row).font = { name: "Aptos", size: 10, color: { argb: "FF1E293B" } };
    if (row % 2 === 0) sheet.getRow(row).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
  }
  return sheet;
}
export async function exportVisibilityExcel(options: VisibilityExportOptions) {
  const workbook = createExportWorkbook("ROAS Visibility Report");
  const { promptRows, dailyRows, competitorRows } = toReportRows(options);
  addMetadataSheet(workbook, options);
  addRowsToSheet(workbook, "Prompt Performance", promptRows);
  addRowsToSheet(workbook, "Daily Visibility", dailyRows);
  addRowsToSheet(workbook, "Competitors", competitorRows);
  if (options.includeRawData) addRowsToSheet(workbook, "Raw Prompt Runs", (options.rawRuns ?? []).map(row => ({ ...row })));
  const buffer = await workbook.xlsx.writeBuffer();
  downloadBlob(new Blob([buffer as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), safeExportFileName(`${options.brandName}-visibility-report.xlsx`));
}
export function exportVisibilityCsv(options: VisibilityExportOptions) {
  const { promptRows, dailyRows, competitorRows } = toReportRows(options);
  const rows: unknown[][] = [["VISIBILITY REPORT"], ...metadata(options), [], ["PROMPT PERFORMANCE"], promptRows.length ? Object.keys(promptRows[0]) : ["No prompt data"], ...promptRows.map(row => Object.values(row)), [], ["DAILY VISIBILITY"], dailyRows.length ? Object.keys(dailyRows[0]) : ["No daily data"], ...dailyRows.map(row => Object.values(row)), [], ["COMPETITORS"], competitorRows.length ? Object.keys(competitorRows[0]) : ["No competitor data"], ...competitorRows.map(row => Object.values(row))];
  if (options.includeRawData) {
    const raw = options.rawRuns ?? [];
    rows.push([], ["RAW PROMPT RUNS"], ...(raw.length ? [[...new Set(raw.flatMap(row => Object.keys(row)))], ...raw.map(row => Object.values(row))] : [["No raw prompt runs available"]]));
  }
  downloadBlob(csvDownloadBlob(exportCsvRows(rows)), safeExportFileName(`${options.brandName}-visibility-report.csv`));
}
export function exportVisibilityPdf(options: VisibilityExportOptions) {
  openPrintReport("Visibility Report", buildVisibilityPdf(options));
}
