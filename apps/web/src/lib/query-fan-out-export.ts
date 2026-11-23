import ExcelJS from "exceljs";
import { getQueryFanoutFn } from "@/server/query-fanout";
import { escapeHtml, openPrintReport } from "@/lib/print-report";
import type { ExportFormat } from "@/components/export-dialog";
import type { QueryFanoutFilters } from "@/hooks/use-query-fanout";

export interface QueryFanoutExportOptions {
  format: ExportFormat;
  includeRawData: boolean;
  brandName: string;
  brandId: string;
  lookback: QueryFanoutFilters["lookback"];
  model?: string;
  tags?: string[];
  country?: string;
  market?: string;
}


function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function csvCell(value: unknown): string {
  const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}
function csvRows(rows: unknown[][]): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
function flatten(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}
function readable(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(readable).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const preferred = ["term", "word", "query", "text", "name", "value"];
      for (const key of preferred) if (record[key] != null) return readable(record[key]);
    return Object.entries(record).map(([k, v]) => `${k}: ${readable(v)}`).join(" · ");
  }
  return String(value);
}
function tableHtml(title: string, headers: string[], rows: unknown[][]): string {
  const head = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const body = rows.length
    ? rows.map((row) => `<tr>${row.map((v) => `<td>${escapeHtml(readable(v))}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${headers.length}" class="empty">No data available for this section.</td></tr>`;
  return `<section class="report-section"><h2>${escapeHtml(title)}</h2><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`;
}
function safeFilenamePart(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "brand";
}
function setSheetStyle(sheet: ExcelJS.Worksheet) {
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  if (sheet.rowCount > 0 && sheet.columnCount > 0) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheet.rowCount), column: Math.max(1, sheet.columnCount) } };
    const header = sheet.getRow(1);
    header.height = 24;
    header.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
    header.alignment = { vertical: "middle", wrapText: true };
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber > 1) {
        row.alignment = { vertical: "top", wrapText: true };
        if (rowNumber % 2 === 0) row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F6FA" } };
      }
    });
    sheet.columns.forEach((column) => {
      let max = 12;
      column.eachCell?.({ includeEmpty: false }, (cell) => { max = Math.max(max, String(cell.value ?? "").length); });
      column.width = Math.min(58, max + 2);
    });
  }
}
function addSheet(workbook: ExcelJS.Workbook, name: string, rows: unknown[][]) {
  const sheet = workbook.addWorksheet(name);
  rows.forEach((row) => sheet.addRow(row.map(flatten)));
  setSheetStyle(sheet);
  return sheet;
}


export async function exportQueryFanout(options: QueryFanoutExportOptions): Promise<void> {
  const data = await getQueryFanoutFn({
    data: {
      brandId: options.brandId,
      lookback: options.lookback ?? "1m",
      model: options.model,
      country: options.country,
      market: options.market,
      tags: options.tags?.length ? options.tags.join(",") : undefined,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  });

  const prompts = data.byPrompt ?? [];
  const topQueries = data.topQueries ?? [];
  const promptRows = prompts.flatMap((p) => (p.variations ?? []).map((v) => [p.promptValue, v.query, (v as any).runs ?? (v as any).count ?? ""]));
  // The export endpoint's topQueries may not include prompt/run counters.
  // Derive them from the prompt variation data, which is the source used by the page.
  const queryStats = new Map<string, { prompts: Set<string>; runs: number }>();
  for (const row of promptRows) {
    const prompt = String(row[0] ?? "");
    const query = String(row[1] ?? "").trim();
    if (!query) continue;
    const key = query.toLowerCase();
    const stats = queryStats.get(key) ?? { prompts: new Set<string>(), runs: 0 };
    stats.prompts.add(prompt);
    const count = Number(row[2]);
    if (Number.isFinite(count)) stats.runs += count;
    queryStats.set(key, stats);
  }
  const topRows = topQueries.map((q) => {
    const stats = queryStats.get(String(q.query ?? "").trim().toLowerCase());
    return [q.query, stats?.prompts.size ?? 0, stats?.runs ?? 0];
  });
  const termRows = (data.terms ?? []).map((term) => [readable(term)]);
  const wordChanges = data.wordChanges ?? { added: [], dropped: [], preserved: [] };
  const changeRows = [
    ...(wordChanges.added ?? []).map((word) => ["Added", readable(word)]),
    ...(wordChanges.dropped ?? []).map((word) => ["Dropped", readable(word)]),
    ...(wordChanges.preserved ?? []).map((word) => ["Preserved", readable(word)]),
  ];
  const generatedAt = new Date();
  const date = generatedAt.toISOString().slice(0, 10);
  const base = `query-fan-out-${safeFilenamePart(options.brandName)}-${date}`;
  const summaryRows = [
    ["Metric", "Value"],
    ["Search Prompt Runs", data.totalRuns],
    ["Runs with Known Queries", data.fanoutRuns],
    ["Runs with Unknown Queries", Math.max(0, data.totalRuns - data.fanoutRuns)],
    ["Total Queries", data.totalQueries],
    ["Unique Queries", data.uniqueQueries],
    ["Average Fan-Out", data.avgPerExecution],
    ["Coverage Rate", `${data.coverageRate}%`],
  ];
  const filterRows = [
    ["Brand", options.brandName],
    ["Report Period", options.lookback ?? "1m"],
    ["Model", options.model ?? "All models"],
    ["Country", options.country ?? "All countries"],
    ["Market", options.market ?? "All markets"],
    ["Tags", options.tags?.length ? options.tags.join(", ") : "All tags"],
    ["Generated", generatedAt.toLocaleString()],
  ];

  if (options.format === "csv") {
    const sections = [
      "QUERY FAN-OUT REPORT",
      csvRows([["Brand", options.brandName], ["Generated", generatedAt.toLocaleString()], ["Period", options.lookback ?? "1m"], ["Model", options.model ?? "All models"]]),
      "SUMMARY", csvRows(summaryRows),
      "FILTERS", csvRows([["Filter", "Value"], ...filterRows]),
      "PROMPT VARIATIONS", csvRows([["Prompt", "Query variation", "Runs/Count"], ...promptRows]),
      "TOP QUERIES", csvRows([["Query", "Prompts", "Prompt runs"], ...topRows]),
      "QUERY TERMS", csvRows([["Term analysis"], ...termRows]),
      "WORD CHANGES", csvRows([["Change", "Word"], ...changeRows]),
    ];
    if (options.includeRawData) sections.push("DETAILED DATA APPENDIX", csvRows([["Prompt", "Query", "Count"], ...promptRows]));
    downloadBlob(new Blob([sections.join("\r\n\r\n")], { type: "text/csv;charset=utf-8" }), `${base}.csv`);
    return;
  }

  if (options.format === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "ROAS AI Visibility";
    workbook.created = generatedAt;
    workbook.subject = "Query Fan-Out Analytics";
    workbook.title = `Query Fan-Out Report — ${options.brandName}`;
    addSheet(workbook, "Summary", summaryRows);
    addSheet(workbook, "Filters", [["Filter", "Value"], ...filterRows]);
    addSheet(workbook, "Prompt Variations", [["Prompt", "Query variation", "Runs/Count"], ...promptRows]);
    addSheet(workbook, "Top Queries", [["Query", "Prompts", "Prompt runs"], ...topRows]);
    addSheet(workbook, "Query Terms", [["Term analysis"], ...termRows]);
    addSheet(workbook, "Word Changes", [["Change", "Word"], ...changeRows]);
    if (options.includeRawData) addSheet(workbook, "Detailed Appendix", [["Prompt", "Query", "Count"], ...promptRows]);
    const buffer = await workbook.xlsx.writeBuffer();
    downloadBlob(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${base}.xlsx`);
    return;
  }

  const kpis: [string, unknown][] = [
    ["Search Prompt Runs", data.totalRuns],
    ["Known-query Runs", data.fanoutRuns],
    ["Total Queries", data.totalQueries],
    ["Unique Queries", data.uniqueQueries],
    ["Average Fan-Out", data.avgPerExecution],
    ["Coverage Rate", `${data.coverageRate}%`],
  ];
  const kpiHtml = kpis.map(([label, value]) => `<div class="kpi"><div class="kpi-label">${escapeHtml(label)}</div><div class="kpi-value">${escapeHtml(readable(value))}</div></div>`).join("");
  const filtersHtml = `<div class="filter-grid">${filterRows.map(([label, value]) => `<div class="filter-item"><span>${escapeHtml(readable(label))}</span><strong>${escapeHtml(readable(value))}</strong></div>`).join("")}</div>`;
  const body = `
  <div class="qf-report">
    <header class="report-header">
      <div class="brand-mark">ROAS AI VISIBILITY</div>
      <div class="report-kicker">SEARCH INTELLIGENCE</div>
      <h1>Query Fan-Out Report</h1>
      <p class="brand-name">${escapeHtml(options.brandName)}</p>
      <div class="header-meta"><span>Generated ${escapeHtml(generatedAt.toLocaleString())}</span><span>Reporting period: ${escapeHtml(options.lookback ?? "1m")}</span></div>
    </header>
    <section class="report-section"><h2>Executive Summary</h2><div class="kpi-grid">${kpiHtml}</div></section>
    <section class="report-section"><h2>Report Filters</h2>${filtersHtml}</section>
    ${tableHtml("Prompt Query Variations", ["Prompt", "Query Variation", "Runs / Count"], promptRows)}
    ${tableHtml("Top Queries", ["Query", "Prompts", "Prompt Runs"], topRows)}
    ${tableHtml("Query Terms", ["Term Analysis"], termRows)}
    ${tableHtml("Query Word Changes", ["Change", "Word"], changeRows)}
    ${options.includeRawData ? tableHtml("Detailed Appendix — Prompt Variations", ["Prompt", "Query", "Count"], promptRows) : ""}
    <footer class="report-footer">ROAS AI Visibility · Query Fan-Out Analytics · ${escapeHtml(options.brandName)}</footer>
  </div>
  <style>
    @page { size: A4; margin: 16mm 14mm; }
    .qf-report { font-family: Arial, Helvetica, sans-serif; color: #17243a; font-size: 10pt; line-height: 1.5; }
    .report-header { padding: 0 0 22px; border-bottom: 3px solid #1f4e79; margin-bottom: 24px; }
    .brand-mark { color: #1f4e79; font-size: 10pt; font-weight: 800; letter-spacing: 2px; margin-bottom: 22px; }
    .report-kicker { color: #52708f; font-size: 8pt; font-weight: 700; letter-spacing: 2px; }
    .report-header h1 { color: #122b49; font-size: 26pt; line-height: 1.15; margin: 6px 0 4px; }
    .brand-name { color: #3d5e80; font-size: 14pt; margin: 0 0 12px; font-weight: 600; }
    .header-meta { color: #60738b; display: flex; gap: 24px; flex-wrap: wrap; font-size: 9pt; }
    .report-section { margin: 14px 0; break-inside: auto; }
    .report-section h2 { color: #1f4e79; font-size: 13pt; margin: 0 0 8px; padding-bottom: 5px; border-bottom: 1px solid #d8e2ee; }
    .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; }
    .kpi { border: 1px solid #d8e2ee; border-radius: 5px; padding: 9px; background: #f7f9fc; break-inside: avoid; }
    .kpi-label { color: #657891; font-size: 8pt; font-weight: 700; letter-spacing: .5px; }
    .kpi-value { color: #15385b; font-size: 19pt; font-weight: 700; margin-top: 4px; }
    .filter-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
    .filter-item { padding: 8px 10px; background: #f7f9fc; border: 1px solid #e2e9f1; border-radius: 4px; }
    .filter-item span { display: block; color: #6b7f96; font-size: 8pt; margin-bottom: 2px; }
    .filter-item strong { display: block; color: #243a55; font-size: 9pt; font-weight: 600; overflow-wrap: anywhere; }
    table { width: 100%; border-collapse: collapse; margin: 6px 0 12px; font-size: 8.5pt; }
    thead { display: table-header-group; }
    th { background: #17365d; color: #fff; text-align: left; font-weight: 700; padding: 6px; }
    td { border-bottom: 1px solid #e0e7ef; padding: 5px 6px; vertical-align: top; overflow-wrap: anywhere; }
    tr:nth-child(even) td { background: #f7f9fc; }
    .empty, .muted { color: #8090a4; text-align: center; }
    .report-footer { border-top: 1px solid #d8e2ee; margin-top: 28px; padding-top: 10px; color: #7b8ba0; font-size: 8pt; }
    @media print { .report-section { break-inside: auto; } table { break-inside: auto; } tr { break-inside: avoid; } .report-header { margin-bottom: 14px; padding-bottom: 14px; } }
  </style>`;
  openPrintReport(`Query Fan-Out Report — ${options.brandName}`, body);
}
