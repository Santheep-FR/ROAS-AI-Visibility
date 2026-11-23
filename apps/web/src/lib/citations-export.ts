import ExcelJS from "exceljs";
import type { CitationData } from "@/components/citations/types";
import { escapeHtml, openPrintReport } from "@/lib/print-report";

export interface CitationsExportOptions {
  brandName: string;
  data: CitationData;
  lookback: string;
  model?: string;
  country?: string;
  market?: string;
  tags?: string[];
  includeRawData?: boolean;
}


const safeName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "brand";
const pct = (value: number) => `${Number(value || 0).toFixed(1)}%`;
const num = (value: unknown) => Number(value ?? 0).toLocaleString();
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function csvCell(value: unknown): string {
  const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}
function csv(rows: unknown[][]) { return rows.map((row) => row.map(csvCell).join(",")).join("\r\n"); }
function stringify(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try { return JSON.stringify(value); } catch { return String(value); }
}
function records(items: readonly unknown[]): Record<string, unknown>[] { return items as Record<string, unknown>[]; }
function metadata(o: CitationsExportOptions) {
  return [["Brand", o.brandName], ["Reporting period", o.lookback], ["Model", o.model || "All models"], ["Country", o.country || "All countries"], ["Market", o.market || "All markets"], ["Tags", o.tags?.length ? o.tags.join(", ") : "All tags"], ["Generated", new Date().toLocaleString()]];
}
function categoryRows(o: CitationsExportOptions) {
  const total = o.data.totalCitations || 0;
  return Object.entries(o.data.categoryCounts ?? {}).map(([category, count]) => ({
    category,
    citations: Number(count ?? 0),
    share: total ? (Number(count ?? 0) / total) * 100 : 0,
  })).sort((a, b) => b.citations - a.citations);
}
function pageTypeRows(o: CitationsExportOptions) {
  const total = (o.data.pageTypeDistribution ?? []).reduce((sum, item) => sum + Number(item.count ?? 0), 0);
  return (o.data.pageTypeDistribution ?? []).map((item) => ({ pageType: item.pageType, citations: item.count, share: total ? (item.count / total) * 100 : 0 })).sort((a, b) => b.citations - a.citations);
}
function domainRows(o: CitationsExportOptions) {
  const supplied = o.data.domainDistribution ?? [];
  // If domainDistribution is absent, derive a ranking from the available URL rows.
  // This does not invent historical change values; those remain blank unless supplied.
  const source = supplied.length ? supplied : (() => {
    const grouped = new Map<string, { domain: string; count: number; category: NonNullable<CitationData["specificUrls"]>[number]["category"]; exampleTitle?: string }>();
    for (const url of o.data.specificUrls ?? []) {
      const existing = grouped.get(url.domain);
      if (existing) existing.count += Number(url.count ?? 0);
      else grouped.set(url.domain, { domain: url.domain, count: Number(url.count ?? 0), category: url.category, exampleTitle: url.title });
    }
    return [...grouped.values()];
  })();
  return source.slice().sort((a, b) => b.count - a.count).map((item, index) => ({
    rank: index + 1,
    domain: item.domain,
    citations: item.count,
    category: item.category,
    previousCitations: "previousCount" in item ? item.previousCount ?? "" : "",
    changePercent: "changePercent" in item ? item.changePercent ?? "" : "",
    exampleTitle: item.exampleTitle ?? "",
  }));
}
function urlRows(o: CitationsExportOptions) {
  return (o.data.specificUrls ?? []).slice().sort((a, b) => b.count - a.count).map((item, index) => ({
    rank: index + 1,
    title: item.title ?? "",
    url: item.url,
    domain: item.domain,
    citations: item.count,
    category: item.category,
    pageType: item.pageType ?? "",
    averagePosition: item.avgPosition ?? "",
    prompts: item.promptCount ?? "",
    isNew: item.isNew ? "Yes" : "No",
  }));
}
function dataSections(o: CitationsExportOptions) {
  const d = o.data;
  const changed = d.whatsChanged;
  return [
    ["Citation Categories", categoryRows(o)],
    ["Page Types", pageTypeRows(o)],
    ["Top Domains", domainRows(o)],
    ["Citations Over Time", d.citationTimeSeries ?? []],
    ["Page Types Over Time", d.pageTypeTimeSeries ?? []],
    ["Competitors", (d.competitors ?? []).map((c) => ({ name: c.name, domains: c.domains.join(", "), domainCount: c.domains.length }))],
    ["Competitor-only Prompts", d.competitorOnlyPrompts ?? []],
    ["New URLs", changed?.newUrls ?? []],
    ["Dropped URLs", changed?.droppedUrls ?? []],
    ["New Domains", changed?.newDomains ?? []],
    ["Dropped Domains", changed?.droppedDomains ?? []],
    ["Reddit Sources", d.subreddits ?? []],
    ["Google Shopping", d.googleModule?.shopping.products ?? []],
    ["Google Search Queries", d.googleModule?.search.queries ?? []],
    ["Cited URLs", urlRows(o)],
  ] as const;
}
function chartBars(title: string, rows: { label: string; value: number; display?: string }[], total?: number) {
  if (!rows.length) return `<div class="empty">No data available for this chart.</div>`;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="chart"><h3>${escapeHtml(title)}</h3>${rows.map((r) => {
    const width = Math.max(0, Math.min(100, (r.value / max) * 100));
    const share = total ? ` · ${pct((r.value / total) * 100)}` : "";
    return `<div class="bar-row"><div class="bar-label">${escapeHtml(r.label)}</div><div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div><div class="bar-value">${escapeHtml(r.display ?? num(r.value))}${share}</div></div>`;
  }).join("")}</div>`;
}
function tableHtml(title: string, rows: Record<string, unknown>[], maxRows?: number) {
  // Empty sections are intentionally omitted from the client-facing PDF.
  if (!rows.length) return "";
  const displayRows = maxRows ? rows.slice(0, maxRows) : rows;
  const keys = [...new Set(displayRows.flatMap((r) => Object.keys(r)))];
  if (!keys.length) return "";
  return `<section class="data-section"><h2>${escapeHtml(title)}</h2><table><thead><tr>${keys.map((k) => `<th>${escapeHtml(k.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase()))}</th>`).join("")}</tr></thead><tbody>${displayRows.map((r) => `<tr>${keys.map((k) => `<td>${escapeHtml(stringify(r[k]))}</td>`).join("")}</tr>`).join("")}</tbody></table>${maxRows && rows.length > maxRows ? `<p class="note">Showing ${maxRows} of ${rows.length} records. See Excel/CSV for the full dataset.</p>` : ""}</section>`;
}
function buildHtml(o: CitationsExportOptions) {
  const d = o.data;
  const categories = categoryRows(o);
  const pages = pageTypeRows(o);
  const domains = domainRows(o);
  const brandCount = Number(d.categoryCounts?.brand ?? 0);
  const brandShare = d.totalCitations ? (brandCount / d.totalCitations) * 100 : 0;
  const meta = metadata(o).map(([k, v]) => `<tr><th>${escapeHtml(String(k))}</th><td>${escapeHtml(String(v ?? ""))}</td></tr>`).join("");
  const categoryChart = chartBars("Citation categories", categories.slice(0, 8).map((r) => ({ label: r.category, value: r.citations })), d.totalCitations);
  const pageChart = chartBars("Page type distribution", pages.slice(0, 8).map((r) => ({ label: String(r.pageType), value: Number(r.citations) })), pages.reduce((sum, r) => sum + r.citations, 0));
  const trendRows = (d.citationTimeSeries ?? []).map((r) => ({ ...r }));
  const trendTable = trendRows.length ? `<p class="note">Trend values are reproduced from the dashboard dataset as supplied. This report does not infer whether they represent daily activity or cumulative snapshots.</p>${tableHtml("Citation trend data", trendRows, 24)}` : "";
  const competitorRows = (d.competitors ?? []).map((c) => ({ competitor: c.name, domainCount: c.domains.length, domains: c.domains.join(", ") }));
  const changed = d.whatsChanged;
  const appendixTables = o.includeRawData ? dataSections(o).map(([name, items]) => tableHtml(name, records(items), 50)).join("") : "";
  const rawAppendix = o.includeRawData && appendixTables ? `<section class="appendix"><h2>Technical Data Appendix</h2><p class="note">Compact detailed dashboard datasets (up to 50 rows per dataset in this PDF). Full datasets remain available in Excel/CSV. These are aggregated analytics, not original provider payloads.</p>${appendixTables}</section>` : "";
  return `<div class="report">
    <header class="cover"><div class="brand">ROAS AI VISIBILITY</div><div class="eyebrow">SOURCE INTELLIGENCE</div><h1>Citations Report</h1><div class="brand-name">${escapeHtml(o.brandName)}</div><div class="cover-meta">${escapeHtml(o.lookback)} · Generated ${escapeHtml(new Date().toLocaleDateString())}</div></header>
    <section class="overview"><div class="section-kicker">01 · OVERVIEW</div><h2>Executive summary</h2><div class="kpis"><div class="kpi"><small>Total citations</small><strong>${num(d.totalCitations)}</strong></div><div class="kpi"><small>Unique domains</small><strong>${num(d.uniqueDomains)}</strong></div><div class="kpi"><small>Brand citations</small><strong>${num(brandCount)}</strong></div><div class="kpi"><small>Brand citation share</small><strong>${pct(brandShare)}</strong></div></div><div class="meta-wrap"><table class="meta"><tbody>${meta}</tbody></table></div></section>
    <section class="report-section"><div class="section-kicker">02 · SOURCE MIX</div><h2>Citation landscape</h2><div class="two-col">${categories.length ? categoryChart : ""}${pages.length ? pageChart : ""}</div>${tableHtml("Citation category breakdown", categories)}${tableHtml("Page type breakdown", pages)}</section>
    ${domains.length ? `<section class="report-section"><div class="section-kicker">03 · DOMAIN INTELLIGENCE</div><h2>Leading cited domains</h2><p class="intro">Domains are ranked by citation count. Historical change values are shown only when supplied by the source.</p>${tableHtml("Domain performance", domains, 25)}</section>` : ""}
    ${trendTable || (d.pageTypeTimeSeries ?? []).length ? `<section class="report-section"><div class="section-kicker">04 · TRENDS</div><h2>Citation activity over time</h2>${trendTable}${tableHtml("Page type trends", (d.pageTypeTimeSeries ?? []).map((r) => ({ ...r })), 24)}</section>` : ""}
    ${competitorRows.length || (d.competitorOnlyPrompts ?? []).length ? `<section class="report-section"><div class="section-kicker">05 · COMPETITIVE INTELLIGENCE</div><h2>Competitive source landscape</h2>${tableHtml("Tracked competitors", competitorRows)}${tableHtml("Competitor-only prompts", records(d.competitorOnlyPrompts ?? []), 30)}</section>` : ""}
    ${changed && ((changed.newUrls ?? []).length || (changed.droppedUrls ?? []).length || (changed.newDomains ?? []).length || (changed.droppedDomains ?? []).length) ? `<section class="report-section"><div class="section-kicker">06 · SOURCE MOVEMENT</div><h2>New and dropped sources</h2><div class="two-col">${tableHtml("New URLs", records(changed.newUrls ?? []), 25)}${tableHtml("Dropped URLs", records(changed.droppedUrls ?? []), 25)}</div><div class="two-col">${tableHtml("New domains", records(changed.newDomains ?? []), 25)}${tableHtml("Dropped domains", records(changed.droppedDomains ?? []), 25)}</div></section>` : ""}
    ${urlRows(o).length ? `<section class="report-section"><div class="section-kicker">07 · URL INTELLIGENCE</div><h2>Cited page details</h2>${tableHtml("Cited URLs", urlRows(o), 30)}</section>` : ""}
    ${((d.subreddits ?? []).length || (d.googleModule?.shopping.products ?? []).length || (d.googleModule?.search.queries ?? []).length) ? `<section class="report-section"><div class="section-kicker">08 · ADDITIONAL SOURCES</div><h2>Search and community sources</h2>${tableHtml("Reddit sources", records(d.subreddits ?? []), 25)}${tableHtml("Google Shopping products", records(d.googleModule?.shopping.products ?? []), 25)}${tableHtml("Google Search queries", records(d.googleModule?.search.queries ?? []), 25)}</section>` : ""}
    ${rawAppendix}
  </div><style>
  *{box-sizing:border-box}body{font:10px/1.45 Arial,sans-serif;color:#18243a;margin:0;background:#fff}.report{padding:12px 16px}.cover{background:linear-gradient(135deg,#101b33,#244b7b);color:#fff;padding:26px 28px;margin-bottom:14px;border-radius:4px}.brand{font-size:10px;letter-spacing:2px;font-weight:700;color:#a9d4ff}.eyebrow{font-size:9px;letter-spacing:2px;color:#c2ddff;margin-top:28px}.cover h1{font-size:29px;margin:8px 0}.brand-name{font-size:17px;font-weight:600}.cover-meta{font-size:9px;color:#d7e7fa;margin-top:14px}.section-kicker{font-size:8px;letter-spacing:1.5px;color:#2864bc;font-weight:700;margin-bottom:4px}h2{font-size:16px;color:#152846;border-bottom:1px solid #d9e2ee;padding-bottom:7px;margin:10px 0 12px}h3{font-size:11px;margin:0 0 9px;color:#243b5a}.intro,.note{color:#617187;font-size:9px}.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}.kpi{border:1px solid #dce5ef;background:#f7faff;padding:12px;border-radius:4px}.kpi small{display:block;color:#65768c;font-size:8px}.kpi strong{display:block;color:#173b68;font-size:19px;margin-top:4px}.meta-wrap{max-width:560px}.meta{width:100%;border-collapse:collapse;margin:12px 0}.meta th,.meta td{border:1px solid #dce5ef;padding:5px 7px;text-align:left}.meta th{background:#f1f5fa;width:140px}.two-col{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:start}.chart{border:1px solid #dce5ef;padding:12px;border-radius:4px;margin:4px 0 14px}.bar-row{display:grid;grid-template-columns:100px 1fr 65px;gap:7px;align-items:center;margin:7px 0}.bar-label{overflow-wrap:anywhere;color:#4a5b70;font-size:8px}.bar-track{height:9px;background:#edf2f8;border-radius:2px;overflow:hidden}.bar-fill{height:100%;background:#3c78c5}.bar-value{text-align:right;font-size:8px;color:#42556c}table{border-collapse:collapse;width:100%;margin:5px 0 10px;table-layout:auto}th,td{border:1px solid #dce4ee;padding:5px 6px;text-align:left;vertical-align:top;word-break:break-word}th{background:#edf3fa;color:#233954;font-weight:700;font-size:8px}td{font-size:8px}section{margin:10px 0 12px}.report-section{break-inside:auto}.empty{color:#68788d;padding:8px}.appendix pre{white-space:pre-wrap;word-break:break-word;font-size:7px;background:#f5f7fa;border:1px solid #dce4ee;padding:10px}.appendix{page-break-before:always}.meta td{font-size:9px}@media print{body{margin:0}.cover{page-break-after:avoid}h2{page-break-after:avoid}tr{page-break-inside:avoid}section{page-break-inside:auto}.chart{page-break-inside:avoid}.kpis{page-break-inside:avoid}}
  </style>`;
}
export function exportCitationsPdf(o: CitationsExportOptions) { openPrintReport(`${o.brandName} - Citations Report`, buildHtml(o)); }

function styleSheet(sheet: ExcelJS.Worksheet) {
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  if (sheet.rowCount > 1 && sheet.columnCount > 0) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: sheet.rowCount, column: sheet.columnCount } };
  const header = sheet.getRow(1);
  header.height = 24;
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
  header.alignment = { vertical: "middle", wrapText: true };
  sheet.eachRow((row) => { row.alignment = { vertical: "top", wrapText: true }; });
  sheet.columns.forEach((col, index) => {
    const values = col.values ?? [];
    const max = values.reduce((m, v) => Math.max(m, stringify(v).length), 0);
    col.width = Math.min(60, Math.max(index === 0 ? 18 : 14, max + 2));
  });
}
function addDataSheet(wb: ExcelJS.Workbook, name: string, rows: Record<string, unknown>[]) {
  const sheet = wb.addWorksheet(name.slice(0, 31));
  if (!rows.length) { sheet.addRow(["No data available"]); styleSheet(sheet); return; }
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  sheet.addRow(keys);
  rows.forEach((r) => sheet.addRow(keys.map((k) => r[k] ?? "")));
  styleSheet(sheet);
}
export async function exportCitationsExcel(o: CitationsExportOptions) {
  const wb = new ExcelJS.Workbook(); wb.creator = "ROAS AI Visibility"; wb.created = new Date();
  const info = wb.addWorksheet("Report Info"); info.addRows([["CITATIONS REPORT"], ...metadata(o)]); info.getColumn(1).width = 26; info.getColumn(2).width = 48; info.getRow(1).font = { bold: true, size: 16, color: { argb: "FF17365D" } };
  const summary = wb.addWorksheet("Summary");
  const brandCitations = Number(o.data.categoryCounts?.brand ?? 0);
  summary.addRows([["Metric", "Value"], ["Total citations", o.data.totalCitations], ["Unique domains", o.data.uniqueDomains], ["Brand citations", brandCitations], ["Brand citation share (%)", o.data.totalCitations ? (brandCitations / o.data.totalCitations) * 100 : 0]]); styleSheet(summary);
  for (const [name, items] of dataSections(o)) addDataSheet(wb, name, records(items));
  if (o.includeRawData) { const appendix = wb.addWorksheet("Data Appendix"); appendix.addRow(["Dataset", "JSON data"]); appendix.addRow(["Citation dashboard datasets", JSON.stringify(o.data)]); appendix.getColumn(1).width = 28; appendix.getColumn(2).width = 100; appendix.getColumn(2).alignment = { wrapText: true }; styleSheet(appendix); }
  const buffer = await wb.xlsx.writeBuffer(); download(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${safeName(o.brandName)}-citations.xlsx`);
}
export function exportCitationsCsv(o: CitationsExportOptions) {
  const rows: unknown[][] = [["CITATIONS REPORT"], ...metadata(o), [], ["SUMMARY"], ["Metric", "Value"], ["Total citations", o.data.totalCitations], ["Unique domains", o.data.uniqueDomains], ["Brand citations", Number(o.data.categoryCounts?.brand ?? 0)], ["Brand citation share (%)", o.data.totalCitations ? (Number(o.data.categoryCounts?.brand ?? 0) / o.data.totalCitations) * 100 : 0]];
  for (const [name, items] of dataSections(o)) {
    const recordsForSection = records(items);
    rows.push([], [name], recordsForSection.length ? Object.keys(recordsForSection[0]) : ["No data"], ...recordsForSection.map((r) => Object.values(r)));
  }
  if (o.includeRawData) rows.push([], ["APPENDIX NOTE"], ["Includes detailed dashboard datasets, not raw provider responses."]);
  download(new Blob(["\uFEFF", csv(rows)], { type: "text/csv;charset=utf-8" }), `${safeName(o.brandName)}-citations.csv`);
}
