import ExcelJS from "exceljs";
import { LANDSCAPE_METRICS, type LandscapeMetric } from "@/lib/landscape";
import { METRIC_META } from "@/lib/overview-metrics";
import type { DashboardSummaryResponse } from "@/server/dashboard";
import {
    createExportWorkbook,
    styleExportWorksheet,
    setExportColumnWidths,
    exportCsvCell,
    csvDownloadBlob,
    safeExportFileName,
} from "@/lib/export-design-system";


export type OverviewExportOptions = {
    brandName: string;
    summary: DashboardSummaryResponse;
    lookback: string;
    model?: string;
    includeRawData: boolean;
};

type ExportSheet = {
    name: string;
    rows: (string | number | null)[][];
};


function metricLabel(metric: LandscapeMetric): string {
    return METRIC_META[metric].label;
}


function buildSummaryRows(options: OverviewExportOptions): ExportSheet {
    const { summary, brandName, lookback, model } = options;
    const rows: ExportSheet["rows"] = [
        ["ROAS AI Visibility - Overview Report"],
        ["Brand", brandName],
        ["Reporting period", lookback],
        ["AI model", model ?? "All models"],
        ["Generated at", new Date().toLocaleString()],
        [],
        ["Metric", "Current value", "Change from period start"],
    ];
    for (const metric of LANDSCAPE_METRICS) {
        const card = summary.cards[metric];
        rows.push([metricLabel(metric), card?.value ?? null, card?.change ?? null]);
    }
    rows.push(
        [],
        ["Prompts tracked", summary.totalPrompts],
        ["Evaluations", summary.totalRuns],
        ["Last updated", summary.lastUpdatedAt ?? "Never"],
    );
    return { name: "Summary", rows };
}


function buildCompetitorRows(summary: DashboardSummaryResponse): ExportSheet {
    const headers = ["Rank", "Company", "Domain", "Your brand", ...LANDSCAPE_METRICS.map(metricLabel)];
    const rows: ExportSheet["rows"] = [headers];
    summary.landscape.companies.forEach((company, index) => {
        rows.push([
            index + 1,
            company.name,
            company.domain ?? "",
            company.isBrand ? "Yes" : "No",
            ...LANDSCAPE_METRICS.map((metric) => company.totals[metric] ?? null),
        ]);
    });
    return { name: "Competitors", rows };
}


function buildModelRows(summary: DashboardSummaryResponse): ExportSheet {
    const rows: ExportSheet["rows"] = [["Company", "AI model", ...LANDSCAPE_METRICS.map(metricLabel)]];
    for (const company of summary.landscape.companies) {
        for (const modelId of summary.landscape.models) {
            const values = company.byModel[modelId];
            rows.push([company.name, modelId, ...LANDSCAPE_METRICS.map((metric) => values?.[metric] ?? null)]);
        }
    }
    return { name: "AI Models", rows };
}


function buildDailyHistoryRows(summary: DashboardSummaryResponse): ExportSheet {
    const rows: ExportSheet["rows"] = [["Date", "Company", ...LANDSCAPE_METRICS.map(metricLabel)]];
    for (const [dateIndex, date] of summary.landscape.dates.entries()) {
        for (const company of summary.landscape.companies) {
            rows.push([date, company.name, ...LANDSCAPE_METRICS.map((metric) => company.series[metric][dateIndex] ?? null)]);
        }
    }
    return { name: "Daily History", rows };
}


function buildSheets(options: OverviewExportOptions): ExportSheet[] {
    const sheets: ExportSheet[] = [buildSummaryRows(options), buildCompetitorRows(options.summary), buildModelRows(options.summary)];
    if (options.includeRawData) sheets.push(buildDailyHistoryRows(options.summary));
    return sheets;
}


function downloadFile(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = safeExportFileName(filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}


function percentageMetric(metric: LandscapeMetric): boolean {
    return metric === "visibility" || metric === "share";
}
function sentimentMetric(metric: LandscapeMetric): boolean {
    return metric === "sentiment";
}
function positionMetric(metric: LandscapeMetric): boolean {
    return metric === "position";
}
function metricCsvValue(metric: LandscapeMetric, value: number | null | undefined): string | number | null {
    if (value == null) return null;
    if (percentageMetric(metric)) return `${(value * 100).toFixed(2)}%`;
    if (sentimentMetric(metric)) return (value * 100).toFixed(2);
    if (positionMetric(metric)) return value.toFixed(2);
    return value;
}
function metricCsvChange(metric: LandscapeMetric, value: number | null | undefined): string | number | null {
    if (value == null) return null;
    if (percentageMetric(metric)) return `${(value * 100).toFixed(2)} pp`;
    if (sentimentMetric(metric)) return `${(value * 100).toFixed(2)} pts`;
    if (positionMetric(metric)) return value.toFixed(2);
    return value;
}


/** Apply number formats without changing metric definitions. */
function applyOverviewNumberFormats(worksheet: ExcelJS.Worksheet): void {
    const percentageHeaders = new Set(["AI Visibility", "Share of Voice"]);
    if (worksheet.name === "Summary") {
        for (let rowNumber = 8; rowNumber <= 11; rowNumber++) {
            const metric = String(worksheet.getCell(rowNumber, 1).value ?? "").trim();
            const valueCell = worksheet.getCell(rowNumber, 2);
            const changeCell = worksheet.getCell(rowNumber, 3);
            if (percentageHeaders.has(metric)) {
                valueCell.numFmt = "0.00%";
                if (typeof changeCell.value === "number") {
                    changeCell.value = changeCell.value * 100;
                    changeCell.numFmt = '0.00" pp"';
                }
            } else if (metric === "Sentiment") {
                if (typeof valueCell.value === "number") valueCell.value *= 100;
                if (typeof changeCell.value === "number") changeCell.value *= 100;
                valueCell.numFmt = "0.00";
                changeCell.numFmt = '0.00" pts"';
            } else if (metric === "Position") {
                valueCell.numFmt = "0.00";
                changeCell.numFmt = "0.00";
            }
        }
        return;
    }
    worksheet.getRow(1).eachCell((cell, columnNumber) => {
        const header = String(cell.value ?? "").trim();
        const column = worksheet.getColumn(columnNumber);
        if (percentageHeaders.has(header)) column.numFmt = "0.00%";
        else if (header === "Sentiment") {
            column.numFmt = "0.00";
            for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber++) {
                const valueCell = worksheet.getCell(rowNumber, columnNumber);
                if (typeof valueCell.value === "number") valueCell.value *= 100;
            }
        } else if (header === "Position") column.numFmt = "0.00";
    });
}


function applyOverviewColumnWidths(worksheet: ExcelJS.Worksheet): void {
    if (worksheet.name === "Summary") {
        worksheet.getColumn(1).width = 30;
        worksheet.getColumn(2).width = 24;
        worksheet.getColumn(3).width = 30;
        return;
    }
    setExportColumnWidths(worksheet, 14, 44);
    worksheet.getColumn(1).width = worksheet.name === "Daily History" ? 16 : 8;
    worksheet.getColumn(2).width = worksheet.name === "Competitors" ? 28 : 24;
    if (worksheet.name === "Competitors") worksheet.getColumn(3).width = 28;
}


export async function exportOverviewExcel(options: OverviewExportOptions): Promise<void> {
    const sheets = buildSheets(options);
    const workbook = createExportWorkbook("ROAS Overview Report");
    for (const sheetData of sheets) {
        const worksheet = workbook.addWorksheet(sheetData.name);
        worksheet.addRows(sheetData.rows);
        const headerRow = sheetData.name === "Summary" ? 7 : 1;
        applyOverviewNumberFormats(worksheet);
        applyOverviewColumnWidths(worksheet);
        styleExportWorksheet(worksheet, {
            headerRow,
            freezeHeader: true,
            autoFilter: sheetData.name !== "Summary",
            bandedRows: true,
        });
        if (sheetData.name === "Summary") {
            worksheet.getRow(1).font = { name: "Aptos", bold: true, size: 16, color: { argb: "FF14243A" } };
            worksheet.getRow(1).height = 30;
            for (let rowNumber = 2; rowNumber <= 5; rowNumber++) {
                worksheet.getRow(rowNumber).font = { name: "Aptos", size: 10, color: { argb: "FF64748B" } };
            }
        }
    }
    const buffer = await workbook.xlsx.writeBuffer();
    downloadFile(new Blob([buffer as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "ROAS-Overview-Report.xlsx");
}


function buildCsvSheets(options: OverviewExportOptions): string {
    const sheets = buildSheets(options);
    const lines: string[] = [];
    for (const sheet of sheets) {
        if (lines.length) lines.push("");
        lines.push(exportCsvCell(sheet.name));
        for (let rowIndex = 0; rowIndex < sheet.rows.length; rowIndex++) {
            const row = sheet.rows[rowIndex];
            if (sheet.name === "Summary" && rowIndex >= 7 && row.length >= 3) {
                const metricName = String(row[0] ?? "");
                const metric = LANDSCAPE_METRICS.find((candidate) => metricLabel(candidate) === metricName);
                if (metric) {
                    lines.push([exportCsvCell(metricName), exportCsvCell(metricCsvValue(metric, typeof row[1] === "number" ? row[1] : null)), exportCsvCell(metricCsvChange(metric, typeof row[2] === "number" ? row[2] : null))].join(","));
                    continue;
                }
            }
            if (sheet.name !== "Summary" && rowIndex > 0) {
                const headers = sheet.rows[0].map(String);
                const formatted = row.map((value, columnIndex) => {
                    const header = headers[columnIndex];
                    const metric = LANDSCAPE_METRICS.find((candidate) => metricLabel(candidate) === header);
                    if (metric && typeof value === "number") return exportCsvCell(metricCsvValue(metric, value));
                    return exportCsvCell(value);
                });
                lines.push(formatted.join(","));
            } else {
                lines.push(row.map(exportCsvCell).join(","));
            }
        }
    }
    return lines.join("\r\n");
}


export function exportOverviewCsv(options: OverviewExportOptions): void {
    const csv = buildCsvSheets(options);
    downloadFile(csvDownloadBlob(csv), "ROAS-Overview-Report.csv");
}
