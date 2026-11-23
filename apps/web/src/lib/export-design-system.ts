import ExcelJS from "exceljs";

/** ROAS AI Visibility shared export design system. */
export const EXPORT_THEME = {
    colors: {
        navy: "14243A",
        navyDark: "0F172A",
        blue: "2563EB",
        blueLight: "DBEAFE",
        ink: "1E293B",
        muted: "64748B",
        line: "E2E8F0",
        surface: "F8FAFC",
        white: "FFFFFF",
        green: "16A34A",
        amber: "D97706",
        red: "DC2626",
    },
    font: "Aptos",
} as const;


export const EXPORT_PDF_CSS = `
:root{--roas-navy:#14243a;--roas-navy-dark:#0f172a;--roas-blue:#2563eb;--roas-ink:#1e293b;--roas-muted:#64748b;--roas-line:#e2e8f0;--roas-surface:#f8fafc}
*{box-sizing:border-box}
body{font-family:Arial,Helvetica,sans-serif;color:var(--roas-ink);font-size:10pt;line-height:1.5;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,h3{color:var(--roas-navy);line-height:1.2}
h1{font-size:28pt;letter-spacing:-.5pt}h2{font-size:16pt;margin:22px 0 10px}h3{font-size:12pt;margin:16px 0 8px}
.roas-cover{background:linear-gradient(135deg,#0f172a,#14243a 65%,#1e3a5f);color:#fff;padding:32px;border-radius:10px;margin-bottom:24px;page-break-after:always}
.roas-brand{font-size:10pt;font-weight:800;letter-spacing:2pt;color:#93c5fd}.roas-eyebrow{font-size:8pt;letter-spacing:1.5pt;text-transform:uppercase;color:#bfdbfe}.roas-cover h1{color:#fff;font-size:32pt;margin:18px 0}.roas-cover .roas-meta{color:#cbd5e1;font-size:9pt}
.roas-section{margin:18px 0 24px;break-inside:auto}.roas-kpi-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0}.roas-kpi{border:1px solid var(--roas-line);border-radius:8px;padding:12px;background:#fff;break-inside:avoid}.roas-kpi-label{color:var(--roas-muted);font-size:8pt;text-transform:uppercase;letter-spacing:.5pt}.roas-kpi-value{font-size:20pt;font-weight:800;color:var(--roas-navy);margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:8.5pt;margin:10px 0 18px}thead{display:table-header-group}th{background:var(--roas-navy);color:#fff;text-align:left;font-weight:700;padding:8px;border:1px solid var(--roas-navy)}td{padding:7px;border:1px solid var(--roas-line);vertical-align:top;overflow-wrap:anywhere}tbody tr:nth-child(even){background:var(--roas-surface)}tr{break-inside:avoid}
.roas-note{color:var(--roas-muted)}.roas-pill{display:inline-block;border-radius:99px;padding:2px 8px;background:var(--roas-blue);color:#fff;font-size:8pt}
@page{margin:16mm 14mm;size:A4} .no-print{display:none!important}
`;

export function createExportWorkbook(title = "ROAS AI Visibility Export") {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "ROAS AI Visibility";
    workbook.subject = title;
    workbook.title = title;
    workbook.company = "ROAS AI Visibility";
    workbook.created = new Date();
    workbook.modified = new Date();
    workbook.properties.date1904 = false;
    workbook.views = [{ activeTab: 0 }];
    return workbook;
}


/** Apply shared visual styling to a worksheet's header row and data area. */
export function styleExportWorksheet(
    sheet: ExcelJS.Worksheet,
    options: { headerRow?: number; freezeHeader?: boolean; autoFilter?: boolean; bandedRows?: boolean } = {},
) {
    const headerRow = options.headerRow ?? 1;
    const lastColumn = Math.max(sheet.columnCount, 1);
    const row = sheet.getRow(headerRow);
    row.height = 26;
    row.font = { name: EXPORT_THEME.font, bold: true, color: { argb: `FF${EXPORT_THEME.colors.white}` }, size: 11 };
    row.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${EXPORT_THEME.colors.navy}` } };
    row.eachCell({ includeEmpty: true }, (cell) => {
        cell.border = {
            bottom: { style: "medium", color: { argb: `FF${EXPORT_THEME.colors.blue}` } },
        };
    });
    for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
        const dataRow = sheet.getRow(r);
        dataRow.height = 20;
        dataRow.alignment = { vertical: "top", wrapText: true };
        dataRow.font = { name: EXPORT_THEME.font, size: 10, color: { argb: `FF${EXPORT_THEME.colors.ink}` } };
        if (options.bandedRows !== false && (r - headerRow) % 2 === 0) {
            dataRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${EXPORT_THEME.colors.surface}` } };
        }
        dataRow.eachCell({ includeEmpty: true }, (cell) => {
            cell.border = { bottom: { style: "hair", color: { argb: `FF${EXPORT_THEME.colors.line}` } } };
        });
    }
    if (options.freezeHeader !== false) sheet.views = [{ state: "frozen", ySplit: headerRow }];
    if (options.autoFilter !== false && sheet.rowCount > headerRow) {
        sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: sheet.rowCount, column: lastColumn } };
    }
    sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    sheet.pageSetup.margins = { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };
    sheet.headerFooter.oddFooter = "&LROAS AI Visibility&C&Page &P of &N&RConfidential";
}


/** Set sensible widths from the header names and sampled cell values. */
export function setExportColumnWidths(sheet: ExcelJS.Worksheet, min = 12, max = 48) {
    sheet.columns.forEach((column, index) => {
        let width = min;
        const header = String(column.header ?? sheet.getRow(1).getCell(index + 1).value ?? "");
        width = Math.max(width, Math.min(header.length + 3, max));
        for (let r = 2; r <= Math.min(sheet.rowCount, 40); r++) {
            const value = sheet.getRow(r).getCell(index + 1).value;
            const text = value == null ? "" : typeof value === "object" && "text" in value ? String((value as { text: unknown }).text) : String(value);
            width = Math.max(width, Math.min(text.split("\n")[0].length + 2, max));
        }
        column.width = Math.min(Math.max(width, min), max);
    });
}


/** RFC-4180-ish CSV escaping. */
export function exportCsvCell(value: unknown): string {
    if (value == null) return "";
    let text: string;
    if (value instanceof Date) text = value.toISOString();
    else if (typeof value === "object") text = JSON.stringify(value);
    else text = String(value);
    // Protect spreadsheet users from CSV formula injection.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
export function exportCsvRows(rows: unknown[][]): string {
    return rows.map((row) => row.map(exportCsvCell).join(",")).join("\r\n");
}
export function csvDownloadBlob(csv: string): Blob {
    return new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
}
export function safeExportFileName(name: string): string {
    return name.trim().replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "-").replace(/-+/g, "-").replace(/(^-|-$)/g, "") || "roas-export";
}
