import PDFDocument from "pdfkit";
import { formatDate, formatPercent, isReportUrl, safeText } from "./report-data";
import type { ReportCitationSource, ReportData, ReportMetric, ReportPromptResult, ReportRecommendation } from "./types";

const COLORS = Object.freeze({
	navy: "#101B33",
	slate: "#475569",
	muted: "#64748B",
	purple: "#5B4BDB",
	purpleLight: "#EEF2FF",
	line: "#E2E8F0",
	white: "#FFFFFF",
	striped: "#F8FAFC",
	green: "#0F766E",
	amber: "#B45309",
	red: "#B91C1C",
});

const FONTS = Object.freeze({
	regular: "Helvetica",
	bold: "Helvetica-Bold",
	italic: "Helvetica-Oblique",
});

const MIN_FONT_SIZE = 8.4;
const LINE_GAP = 1.1;

type TableColumn = {
	header: string;
	width: number;
	linkColumn?: boolean;
};

type TableOptions = {
	fontSize?: number;
	compact?: boolean;
	linkColumn?: number;
	allowRowSplit?: boolean;
	keepTogether?: boolean;
};

type TextLine = { text: string; font: string; color: string };

type RecommendationBucket = "onPage" | "technical" | "offSite";

export function safeReportFilename(data: ReportData): string {
	const brand =
		data.meta.brandName
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 48) || "audit";
	const date = new Date().toISOString().slice(0, 10);
	return `ai-visibility-analysis-${brand}-${date}.pdf`;
}

function findShareOfVoiceMetric(metrics: readonly ReportMetric[]): ReportMetric | null {
	return metrics.find((metric) => metric.key === "shareOfVoice" || /share\s+of\s+voice/i.test(metric.label)) ?? null;
}

function averagePosition(sources: readonly ReportCitationSource[]): number | null {
	const positions = sources
		.map((source) => source.position)
		.filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
	if (positions.length === 0) return null;
	return Math.round((positions.reduce((sum, value) => sum + value, 0) / positions.length) * 10) / 10;
}

function positionLabel(value: number | null): string {
	return value === null ? "Not available" : value.toFixed(1);
}

function recommendationBucket(recommendation: ReportRecommendation): RecommendationBucket {
	const text =
		`${recommendation.title} ${recommendation.evidence} ${recommendation.action} ${recommendation.impact}`.toLowerCase();
	if (/citation|source|third.party|listing|outreach|directory|off.site|external|competitor/.test(text))
		return "offSite";
	if (
		/technical|crawl|index|schema|site|coverage|run|audit|tracking|measurement|baseline|infrastructure|speed|mobile/.test(
			text,
		)
	)
		return "technical";
	return "onPage";
}

function promptObservationSummary(row: ReportPromptResult): string {
	if (row.executionStatus === "not_run") return "No recorded result.";
	if (row.executionStatus === "failed") return "Run failed; no conclusion.";
	const mention =
		row.brandMentioned === null ? "Mention state unknown" : row.brandMentioned ? "Mentioned" : "Not mentioned";
	const citations =
		row.citationCount === null
			? "citation data unavailable"
			: row.citationCount === 0
				? "no citation occurrences"
				: `${row.citationCount} citation occurrence(s)`;
	return `${mention}; ${citations}.`;
}

class ReportPdfRenderer {
	private readonly doc: PDFKit.PDFDocument;
	private readonly margin = 44;
	private readonly top = 72;
	private readonly bottom: number;
	private readonly footerY: number;
	private readonly contentWidth: number;

	constructor(private readonly data: ReportData) {
		this.doc = new PDFDocument({
			size: "A4",
			margin: 0,
			bufferPages: true,
			compress: false,
			info: {
				Title: `${data.meta.brandName} AI Visibility Analysis`,
				Author: "ROAS Digital",
				Subject: "Product B AI visibility audit report",
				Creator: "ROAS AI Visibility Audit",
			},
		});
		this.contentWidth = this.doc.page.width - this.margin * 2;
		this.bottom = this.doc.page.height - 58;
		this.footerY = this.doc.page.height - 30;
	}

	async render(): Promise<Buffer> {
		const chunks: Buffer[] = [];
		this.doc.on("data", (chunk: Buffer | string) => {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
		});
		const done = new Promise<void>((resolve, reject) => {
			this.doc.on("end", resolve);
			this.doc.on("error", reject);
		});

		this.drawHeader();
		this.drawPageOne();
		this.newPage();
		this.drawPageTwo();
		this.newPage();
		this.drawPageThree();
		this.newPage();
		this.drawPageFour();
		this.newPage();
		this.drawPageFive();
		this.drawFooters();
		this.doc.end();
		await done;
		return Buffer.concat(chunks);
	}

	private drawHeader(): void {
		const doc = this.doc;
		doc.save();
		doc.rect(0, 0, doc.page.width, 50).fill(COLORS.white);
		doc.rect(this.margin, 26, 16, 3).fill(COLORS.purple);
		doc
			.font(FONTS.bold)
			.fontSize(MIN_FONT_SIZE + 0.2)
			.fillColor(COLORS.navy)
			.text("ROAS DIGITAL", this.margin + 22, 20, { width: 180, lineBreak: false });
		doc
			.font(FONTS.regular)
			.fontSize(MIN_FONT_SIZE)
			.fillColor(COLORS.muted)
			.text("AI VISIBILITY REPORT", doc.page.width - this.margin - 200, 20, {
				width: 200,
				align: "right",
				lineBreak: false,
			});
		doc
			.moveTo(this.margin, 52)
			.lineTo(doc.page.width - this.margin, 52)
			.strokeColor(COLORS.line)
			.lineWidth(0.7)
			.stroke();
		doc.restore();
		doc.y = this.top;
	}

	private drawFooters(): void {
		const range = this.doc.bufferedPageRange();
		for (let index = range.start; index < range.start + range.count; index += 1) {
			this.doc.switchToPage(index);
			this.doc
				.font(FONTS.regular)
				.fontSize(MIN_FONT_SIZE)
				.fillColor(COLORS.muted)
				.text(`${this.data.meta.title} - ${this.data.meta.brandName}`, this.margin, this.footerY, {
					width: this.contentWidth - 110,
					lineBreak: false,
				});
			this.doc.text(
				`Page ${index - range.start + 1} of ${range.count}`,
				this.margin + this.contentWidth - 110,
				this.footerY,
				{
					width: 110,
					align: "right",
					lineBreak: false,
				},
			);
			this.doc
				.moveTo(this.margin, this.footerY - 9)
				.lineTo(this.margin + this.contentWidth, this.footerY - 9)
				.strokeColor(COLORS.line)
				.lineWidth(0.6)
				.stroke();
		}
		this.doc.switchToPage(range.start + range.count - 1);
	}

	private newPage(): void {
		this.doc.addPage();
		this.drawHeader();
	}

	private ensureSpace(height: number): void {
		if (this.doc.y + height > this.bottom) this.newPage();
	}

	private splitLongWord(word: string, width: number): string[] {
		const pieces: string[] = [];
		let piece = "";
		for (const char of word) {
			if (piece && this.doc.widthOfString(piece + char) > width) {
				pieces.push(piece);
				piece = char;
			} else {
				piece += char;
			}
		}
		if (piece) pieces.push(piece);
		return pieces;
	}

	private appendLongWord(lines: string[], word: string, width: number): string {
		const pieces = this.splitLongWord(word, width);
		lines.push(...pieces.slice(0, -1));
		return pieces[pieces.length - 1] ?? "";
	}

	private wrapText(text: string, width: number, fontSize: number, font: string): string[] {
		const value = safeText(text, 4000);
		if (!value) return [""];
		this.doc.font(font).fontSize(fontSize);
		const lines: string[] = [];
		let current = "";
		for (const word of value.split(" ")) {
			if (!word) continue;
			if (this.doc.widthOfString(word) > width) {
				if (current) {
					lines.push(current);
					current = "";
				}
				current = this.appendLongWord(lines, word, width);
				continue;
			}
			const candidate = current ? `${current} ${word}` : word;
			if (this.doc.widthOfString(candidate) <= width) {
				current = candidate;
			} else {
				lines.push(current);
				current = word;
			}
		}
		if (current) lines.push(current);
		return lines;
	}

	private writeLines(
		lines: readonly string[],
		x: number,
		width: number,
		fontSize: number,
		font: string,
		color: string,
		after = 0,
		align: "left" | "right" = "left",
	): void {
		const lineHeight = fontSize + LINE_GAP;
		for (const line of lines) {
			if (this.doc.y + lineHeight > this.bottom) this.newPage();
			this.doc.font(font).fontSize(fontSize).fillColor(color).text(line, x, this.doc.y, {
				width,
				align,
				lineBreak: false,
			});
			this.doc.y += lineHeight;
		}
		this.doc.y += after;
	}

	private paragraph(
		text: string,
		options: {
			width?: number;
			fontSize?: number;
			font?: string;
			color?: string;
			after?: number;
			align?: "left" | "right";
		} = {},
	): void {
		const width = options.width ?? this.contentWidth;
		const fontSize = Math.max(MIN_FONT_SIZE, options.fontSize ?? 8.8);
		const lines = this.wrapText(text, width, fontSize, options.font ?? FONTS.regular);
		this.writeLines(
			lines,
			this.margin,
			width,
			fontSize,
			options.font ?? FONTS.regular,
			options.color ?? COLORS.slate,
			options.after ?? 5,
			options.align ?? "left",
		);
	}

	private sectionTitle(number: number | string, title: string, subtitle?: string): void {
		this.ensureSpace(subtitle ? 36 : 28);
		this.doc.rect(this.margin, this.doc.y, 3, 16).fill(COLORS.purple);
		this.doc
			.font(FONTS.bold)
			.fontSize(12.5)
			.fillColor(COLORS.navy)
			.text(`${number}. ${title}`, this.margin + 10, this.doc.y - 1, {
				width: this.contentWidth - 10,
				lineBreak: false,
			});
		this.doc.y += 22;
		if (subtitle) this.paragraph(subtitle, { fontSize: MIN_FONT_SIZE, color: COLORS.muted, after: 3 });
	}

	private subheading(title: string, after = 4): void {
		this.ensureSpace(17);
		this.doc
			.font(FONTS.bold)
			.fontSize(9.6)
			.fillColor(COLORS.navy)
			.text(safeText(title, 220), this.margin, this.doc.y, { width: this.contentWidth, lineBreak: false });
		this.doc.y += 13 + after;
	}

	private insight(title: string, body: string, tone: "insight" | "warning" | "recommendation" = "insight"): void {
		const accent = tone === "warning" ? COLORS.amber : tone === "recommendation" ? COLORS.purple : COLORS.navy;
		const background = tone === "warning" ? "#FFFBEB" : COLORS.purpleLight;
		const fontSize = 8.6;
		const lineHeight = fontSize + LINE_GAP;
		const padding = 5;
		const lines: TextLine[] = [
			...this.wrapText(title, this.contentWidth - 20, 8.8, FONTS.bold).map((text) => ({
				text,
				font: FONTS.bold,
				color: accent,
			})),
			...this.wrapText(body, this.contentWidth - 20, fontSize, FONTS.regular).map((text) => ({
				text,
				font: FONTS.regular,
				color: COLORS.slate,
			})),
		];
		let index = 0;
		while (index < lines.length) {
			if (this.doc.y + lineHeight + padding * 2 > this.bottom) {
				this.newPage();
				continue;
			}
			const available = Math.max(1, Math.floor((this.bottom - this.doc.y - padding * 2) / lineHeight));
			const take = Math.min(available, lines.length - index);
			const height = take * lineHeight + padding * 2 + 1;
			const y = this.doc.y;
			this.doc.roundedRect(this.margin, y, this.contentWidth, height, 3).fill(background);
			this.doc.rect(this.margin, y, 3, height).fill(accent);
			for (let offset = 0; offset < take; offset += 1) {
				const line = lines[index + offset];
				this.doc
					.font(line.font)
					.fontSize(line.font === FONTS.bold ? 8.8 : fontSize)
					.fillColor(line.color)
					.text(line.text, this.margin + 12, y + padding + offset * lineHeight, {
						width: this.contentWidth - 20,
						lineBreak: false,
					});
			}
			this.doc.y = y + height + 5;
			index += take;
		}
	}

	private bullets(items: readonly string[], title?: string): void {
		if (title) this.subheading(title, 3);
		const fontSize = 8.8;
		const indent = 13;
		for (const item of items) {
			const lines = this.wrapText(item, this.contentWidth - indent, fontSize, FONTS.regular);
			if (lines.length === 0 || this.doc.y + fontSize + LINE_GAP > this.bottom) {
				if (lines.length === 0) continue;
				this.newPage();
			}
			const y = this.doc.y;
			this.doc
				.fillColor(COLORS.purple)
				.circle(this.margin + 3, y + fontSize * 0.45, 1.4)
				.fill();
			this.writeLines(
				lines,
				this.margin + indent,
				this.contentWidth - indent,
				fontSize,
				FONTS.regular,
				COLORS.slate,
				3,
			);
		}
		this.doc.y += 2;
	}

	private kpiCards(cards: readonly { label: string; value: string; note: string }[]): void {
		if (cards.length === 0) return;
		const gap = 7;
		const cardWidth = (this.contentWidth - gap * (cards.length - 1)) / cards.length;
		const measured = cards.map((card) => ({
			...card,
			noteLines: this.wrapText(card.note, cardWidth - 14, MIN_FONT_SIZE, FONTS.regular),
		}));
		const height = Math.max(...measured.map((card) => 48 + card.noteLines.length * (MIN_FONT_SIZE + LINE_GAP)), 58);
		this.ensureSpace(height + 6);
		const top = this.doc.y;
		measured.forEach((card, index) => {
			const x = this.margin + index * (cardWidth + gap);
			this.doc.roundedRect(x, top, cardWidth, height, 3).fill(COLORS.striped);
			this.doc.rect(x, top, cardWidth, 2.5).fill(COLORS.purple);
			this.doc
				.font(FONTS.regular)
				.fontSize(MIN_FONT_SIZE)
				.fillColor(COLORS.muted)
				.text(safeText(card.label, 80), x + 7, top + 7, { width: cardWidth - 14, lineBreak: false });
			this.doc
				.font(FONTS.bold)
				.fontSize(12.5)
				.fillColor(COLORS.navy)
				.text(safeText(card.value, 60), x + 7, top + 21, { width: cardWidth - 14, lineBreak: false });
			card.noteLines.forEach((line, lineIndex) => {
				this.doc
					.font(FONTS.regular)
					.fontSize(MIN_FONT_SIZE)
					.fillColor(COLORS.muted)
					.text(line, x + 7, top + 39 + lineIndex * (MIN_FONT_SIZE + LINE_GAP), {
						width: cardWidth - 14,
						lineBreak: false,
					});
			});
		});
		this.doc.y = top + height + 6;
	}

	private table(columns: readonly TableColumn[], rows: readonly string[][], options: TableOptions = {}): void {
		if (rows.length === 0) {
			this.paragraph("No data was available for this table.", { fontSize: MIN_FONT_SIZE, color: COLORS.muted });
			return;
		}
		const fontSize = Math.max(MIN_FONT_SIZE, options.fontSize ?? 8.6);
		const padding = options.compact === false ? 4 : 2.8;
		const lineHeight = fontSize + LINE_GAP;
		const totalWidth = columns.reduce((sum, column) => sum + column.width, 0);
		const headerHeight = 15;
		const fontFor = (rowIndex: number, columnIndex: number): string =>
			columnIndex === 0 && rowIndex > 0 ? FONTS.bold : FONTS.regular;
		const cellLines = (row: readonly string[], rowIndex: number): string[][] =>
			columns.map((column, columnIndex) =>
				this.wrapText(row[columnIndex] ?? "", column.width - padding * 2, fontSize, fontFor(rowIndex, columnIndex)),
			);
		const rowHeightFor = (lines: readonly string[][]): number =>
			Math.max(
				...lines.map((columnLines) => Math.max(columnLines.length * lineHeight + padding * 2, fontSize + 6)),
				fontSize + 7,
			);

		if (options.keepTogether) {
			const total =
				headerHeight + rows.reduce((sum, row, rowIndex) => sum + rowHeightFor(cellLines(row, rowIndex)), 0) + 6;
			this.ensureSpace(Math.min(total, this.bottom - this.top));
		}

		const writeHeader = (): void => {
			const y = this.doc.y;
			this.doc.rect(this.margin, y, totalWidth, headerHeight).fill(COLORS.navy);
			let x = this.margin;
			for (const column of columns) {
				this.doc
					.font(FONTS.bold)
					.fontSize(fontSize - 0.2)
					.fillColor(COLORS.white)
					.text(safeText(column.header, 80), x + padding, y + 3.5, {
						width: column.width - padding * 2,
						lineBreak: false,
					});
				x += column.width;
			}
			this.doc.y = y + headerHeight;
		};

		const drawSlice = (row: readonly string[], rowIndex: number, lines: readonly string[][]): void => {
			const remaining = lines.map((columnLines) => [...columnLines]);
			while (remaining.some((columnLines) => columnLines.length > 0)) {
				if (this.doc.y + lineHeight + padding * 2 > this.bottom) {
					this.newPage();
					writeHeader();
				}
				const available = Math.max(1, Math.floor((this.bottom - this.doc.y - padding * 2) / lineHeight));
				const take = Math.min(available, Math.max(...remaining.map((columnLines) => columnLines.length)));
				const sliceHeight = Math.max(fontSize + 6, take * lineHeight + padding * 2);
				const y = this.doc.y;
				if (rowIndex % 2 === 1) this.doc.rect(this.margin, y, totalWidth, sliceHeight).fill(COLORS.striped);
				let x = this.margin;
				columns.forEach((column, columnIndex) => {
					this.doc.font(fontFor(rowIndex, columnIndex)).fontSize(fontSize).fillColor(COLORS.slate);
					remaining[columnIndex].slice(0, take).forEach((line, lineIndex) => {
						this.doc.text(line, x + padding, y + padding + lineIndex * lineHeight, {
							width: column.width - padding * 2,
							lineBreak: false,
						});
					});
					const value = safeText(row[columnIndex] ?? "", 1000);
					if ((column.linkColumn || options.linkColumn === columnIndex) && isReportUrl(value)) {
						this.doc.link(x + padding, y + padding, column.width - padding * 2, sliceHeight - padding, value);
					}
					remaining[columnIndex] = remaining[columnIndex].slice(take);
					x += column.width;
				});
				this.doc
					.moveTo(this.margin, y + sliceHeight)
					.lineTo(this.margin + totalWidth, y + sliceHeight)
					.strokeColor(COLORS.line)
					.lineWidth(0.5)
					.stroke();
				this.doc.y = y + sliceHeight;
				if (remaining.some((columnLines) => columnLines.length > 0)) {
					this.newPage();
					writeHeader();
				}
			}
		};

		this.ensureSpace(headerHeight + rowHeightFor(cellLines(rows[0], 0)));
		writeHeader();
		rows.forEach((row, rowIndex) => {
			const lines = cellLines(row, rowIndex);
			const rowHeight = rowHeightFor(lines);
			if (rowHeight > this.bottom - this.top - headerHeight) {
				drawSlice(row, rowIndex, lines);
				return;
			}
			if (this.doc.y + rowHeight > this.bottom) {
				this.newPage();
				writeHeader();
			}
			const y = this.doc.y;
			if (rowIndex % 2 === 1) this.doc.rect(this.margin, y, totalWidth, rowHeight).fill(COLORS.striped);
			let x = this.margin;
			columns.forEach((column, columnIndex) => {
				this.doc.font(fontFor(rowIndex, columnIndex)).fontSize(fontSize).fillColor(COLORS.slate);
				lines[columnIndex].forEach((line, lineIndex) => {
					this.doc.text(line, x + padding, y + padding + lineIndex * lineHeight, {
						width: column.width - padding * 2,
						lineBreak: false,
					});
				});
				const value = safeText(row[columnIndex] ?? "", 1000);
				if ((column.linkColumn || options.linkColumn === columnIndex) && isReportUrl(value)) {
					this.doc.link(x + padding, y + padding, column.width - padding * 2, rowHeight - padding, value);
				}
				x += column.width;
			});
			this.doc
				.moveTo(this.margin, y + rowHeight)
				.lineTo(this.margin + totalWidth, y + rowHeight)
				.strokeColor(COLORS.line)
				.lineWidth(0.5)
				.stroke();
			this.doc.y = y + rowHeight;
		});
		this.doc.y += 4;
	}

	private barChart(items: readonly { label: string; value: number | null; valueLabel: string }[]): void {
		const usable = items.filter((item) => item.value !== null);
		if (items.length === 0 || usable.length === 0) {
			this.paragraph("No reliable values were available for this chart.", {
				fontSize: MIN_FONT_SIZE,
				color: COLORS.muted,
			});
			return;
		}
		const labelWidth = 138;
		const valueWidth = 74;
		const barWidth = this.contentWidth - labelWidth - valueWidth - 8;
		const max = Math.max(100, ...usable.map((item) => item.value as number));
		for (const item of items) {
			this.ensureSpace(18);
			const y = this.doc.y;
			this.doc
				.font(FONTS.regular)
				.fontSize(MIN_FONT_SIZE)
				.fillColor(COLORS.navy)
				.text(safeText(item.label, 80), this.margin, y + 3, { width: labelWidth - 8, lineBreak: false });
			const x = this.margin + labelWidth;
			this.doc.roundedRect(x, y + 3, barWidth, 8, 4).fill(COLORS.line);
			if (item.value !== null) {
				this.doc.roundedRect(x, y + 3, Math.max(2, (item.value / max) * barWidth), 8, 4).fill(COLORS.purple);
			}
			this.doc
				.font(FONTS.bold)
				.fontSize(MIN_FONT_SIZE)
				.fillColor(COLORS.slate)
				.text(safeText(item.valueLabel, 30), x + barWidth + 5, y + 3, { width: valueWidth, lineBreak: false });
			this.doc.y = y + 18;
		}
		this.doc.y += 4;
	}

	private shareOfVoiceVisual(): void {
		const metric = findShareOfVoiceMetric(this.data.score.metrics);
		this.subheading("Share of voice", 3);
		if (!metric) {
			this.paragraph("No share-of-voice metric was recorded in the scoring data.", {
				fontSize: MIN_FONT_SIZE,
				color: COLORS.muted,
			});
			return;
		}
		if (metric.score === null) {
			this.paragraph(`${metric.label}: Not available. ${metric.evidence}`, {
				fontSize: MIN_FONT_SIZE,
				color: COLORS.muted,
			});
			return;
		}
		this.barChart([
			{
				label: metric.label,
				value: metric.score,
				valueLabel: `${metric.score.toFixed(1)} / 100`,
			},
		]);
		this.paragraph(metric.evidence, { fontSize: MIN_FONT_SIZE, color: COLORS.muted, after: 3 });
	}

	private drawTitleAndMetadata(): void {
		const doc = this.doc;
		const { meta } = this.data;
		doc.rect(this.margin, this.top, 4, 54).fill(COLORS.purple);
		doc
			.font(FONTS.regular)
			.fontSize(MIN_FONT_SIZE)
			.fillColor(COLORS.purple)
			.text("PREPARED BY ROAS DIGITAL", this.margin + 12, this.top, { width: 320, lineBreak: false });
		doc
			.font(FONTS.bold)
			.fontSize(20)
			.fillColor(COLORS.navy)
			.text(safeText(meta.brandName, 120), this.margin + 12, this.top + 13, {
				width: this.contentWidth - 12,
				lineBreak: false,
			});
		doc
			.font(FONTS.regular)
			.fontSize(11)
			.fillColor(COLORS.slate)
			.text(safeText(meta.title, 120), this.margin + 12, this.top + 38, {
				width: this.contentWidth - 12,
				lineBreak: false,
			});
		doc
			.font(FONTS.italic)
			.fontSize(MIN_FONT_SIZE)
			.fillColor(COLORS.muted)
			.text(
				`${safeText(meta.brandWebsite, 200)} | ${meta.reportDate} | ${meta.reportingPeriodStart} to ${meta.reportingPeriodEnd}`,
				this.margin + 12,
				this.top + 54,
				{ width: this.contentWidth - 12, lineBreak: false },
			);
		if (isReportUrl(meta.brandWebsite)) {
			doc.link(this.margin + 12, this.top + 50, this.contentWidth - 12, 14, meta.brandWebsite);
		}
		doc.y = this.top + 74;

		const profileParts = [
			meta.brandProfile.description,
			meta.brandProfile.products.length ? `Products: ${meta.brandProfile.products.join(", ")}` : "",
			meta.brandProfile.services.length ? `Services: ${meta.brandProfile.services.join(", ")}` : "",
		].filter(Boolean);
		this.table(
			[
				{ header: "Report metadata", width: 118 },
				{ header: "Detail", width: this.contentWidth - 118 },
			],
			[
				[
					"Audit scope",
					`${meta.prompts.length} prompt(s), ${meta.platforms.length} platform(s), ${meta.successfulRuns} of ${meta.expectedRuns} run(s) recorded | ${meta.targetCountry} | ${meta.category}`,
				],
				["Detected brand profile", profileParts.join(" | ") || "Not provided"],
				[
					"Comparison set",
					`Competitors: ${meta.competitors.join(", ") || "none"} | Platforms: ${meta.platforms.join(", ") || "none"} | Coverage: ${meta.coverage}`,
				],
			],
			{ compact: true },
		);
	}

	private holdingBackItems(): string[] {
		const items = [...this.data.executive.weaknesses];
		for (const gap of this.data.gaps.slice(0, 2)) {
			items.push(`${gap.title}: ${safeText(gap.evidence, 110)}`);
		}
		return items.length ? items : ["No material weakness was detected in the recorded audit sample."];
	}

	private promptSnapshotRows(): string[][] {
		const { meta, citations, overview } = this.data;
		const share =
			overview.find((item) => /citation share/i.test(item.label))?.value ?? formatPercent(citations.brandShare);
		return [
			["Configured prompts", String(meta.prompts.length), `${meta.platforms.length} platform(s) in scope`],
			[
				"Runs recorded",
				`${meta.successfulRuns} succeeded / ${meta.failedRuns} failed / ${meta.missingRuns} missing`,
				`${meta.expectedRuns} expected`,
			],
			["Execution coverage", meta.coverage, "Persisted execution progress"],
			["Brand citation share", share, `${citations.brandCount} of ${citations.total} citation occurrences`],
		];
	}

	private drawPageOne(): void {
		this.drawTitleAndMetadata();
		this.sectionTitle(1, "Executive summary");
		const narrative = [...this.data.executive.summary, ...this.data.executive.strengths];
		if (narrative.length) this.paragraph(narrative.join(" "), { fontSize: MIN_FONT_SIZE, after: 4 });
		this.kpiCards(this.data.overview);
		this.shareOfVoiceVisual();

		this.subheading("What is holding visibility back");
		this.bullets(this.holdingBackItems());

		this.subheading("Recommended actions");
		this.table(
			[
				{ header: "Priority", width: 48 },
				{ header: "Recommended action", width: 150 },
				{ header: "Evidence", width: this.contentWidth - 198 },
			],
			this.data.recommendations
				.slice(0, 3)
				.map((recommendation) => [recommendation.priority, recommendation.title, recommendation.evidence]),
			{ compact: true },
		);

		this.subheading("Prompt performance snapshot");
		this.table(
			[
				{ header: "Measure", width: 122 },
				{ header: "Value", width: 150 },
				{ header: "Basis", width: this.contentWidth - 272 },
			],
			this.promptSnapshotRows(),
			{ compact: true },
		);
	}

	private whyCitedItems(): string[] {
		const { citations, platforms } = this.data;
		const observed: string[] = [];
		const topDomain = citations.domains[0];
		if (topDomain) {
			observed.push(
				`${topDomain.domain} is the most frequently cited domain (${topDomain.count} occurrence(s), ${formatPercent(topDomain.share)} share).`,
			);
		}
		if (citations.brandCount > 0) {
			observed.push(
				`${citations.brandCount} brand-owned occurrence(s) (${formatPercent(citations.brandShare)}) are direct references to the brand's own pages.`,
			);
		} else {
			observed.push("No brand-owned URL was recorded as cited in this audit.");
		}
		if (citations.competitorCount > 0) {
			observed.push(
				`${citations.competitorCount} competitor-owned occurrence(s) (${formatPercent(citations.competitorShare)}) show comparison sources appearing in answers.`,
			);
		}
		if (citations.thirdPartyCount > 0) {
			observed.push(
				`${citations.thirdPartyCount} third-party occurrence(s) (${formatPercent(citations.thirdPartyShare)}) indicate independent references worth verifying.`,
			);
		}
		for (const platform of platforms.filter((entry) => entry.status === "available")) {
			observed.push(
				`${platform.label}: ${formatPercent(platform.brandCitationShare)} brand citation share from ${platform.totalCitations ?? 0} recorded occurrence(s).`,
			);
		}
		return observed.length ? observed : ["No citation patterns were available in the recorded data."];
	}

	private drawPageTwo(): void {
		this.sectionTitle(2, "Cited URLs and citation evidence");
		this.paragraph(
			"Observed findings come from recorded citation URLs, domains, platform association and ownership classification. Page-content quality and crawl results are not part of the audit data.",
			{ fontSize: MIN_FONT_SIZE, color: COLORS.muted, after: 5 },
		);

		this.subheading("Cited URLs, counts and average positions");
		this.table(
			[
				{ header: "Cited URL", width: 214, linkColumn: true },
				{ header: "Domain", width: 100 },
				{ header: "Type", width: 64 },
				{ header: "Count", width: 42 },
				{ header: "Avg pos.", width: this.contentWidth - 420 },
			],
			this.data.citations.sources.map((source) => [
				source.url,
				source.domain,
				source.sourceType.replace("_", " "),
				String(source.count),
				positionLabel(averagePosition([source])),
			]),
			{ compact: true, allowRowSplit: true },
		);

		this.subheading("Top cited domains");
		this.table(
			[
				{ header: "Domain", width: 140 },
				{ header: "Occurrences", width: 64 },
				{ header: "Share", width: 52 },
				{ header: "Avg pos.", width: 58 },
				{ header: "Classification", width: this.contentWidth - 314 },
			],
			this.data.citations.domains.map((domain) => {
				const matching = this.data.citations.sources.filter((source) => source.domain === domain.domain);
				return [
					domain.domain,
					String(domain.count),
					formatPercent(domain.share),
					positionLabel(averagePosition(matching)),
					domain.classifications.join(", "),
				];
			}),
			{ compact: true },
		);

		this.subheading("Why cited pages are cited");
		this.bullets(this.whyCitedItems());

		this.subheading("Cited-page comparison");
		const groups = [
			{
				label: "Brand-owned",
				sources: this.data.citations.brandOwned,
				count: this.data.citations.brandCount,
				share: this.data.citations.brandShare,
			},
			{
				label: "Competitor-owned",
				sources: this.data.citations.competitorOwned,
				count: this.data.citations.competitorCount,
				share: this.data.citations.competitorShare,
			},
			{
				label: "Third-party",
				sources: this.data.citations.thirdParty,
				count: this.data.citations.thirdPartyCount,
				share: this.data.citations.thirdPartyShare,
			},
		];
		this.table(
			[
				{ header: "Category", width: 88 },
				{ header: "Occurrences", width: 58 },
				{ header: "Share", width: 50 },
				{ header: "Domains", width: 48 },
				{ header: "Avg pos.", width: 52 },
				{ header: "Example URLs", width: this.contentWidth - 296 },
			],
			groups.map((group) => [
				group.label,
				String(group.count),
				formatPercent(group.share),
				String(new Set(group.sources.map((source) => source.domain)).size),
				positionLabel(averagePosition(group.sources)),
				group.sources
					.slice(0, 2)
					.map((source) => source.url)
					.join("; ") || "None recorded",
			]),
			{ compact: true, allowRowSplit: true },
		);
	}

	private competitorRows(): string[][] {
		return this.data.competitors.map((competitor) => {
			const pages = this.data.competitorCitations.find((entry) => entry.name === competitor.name);
			const pageText = pages?.pages.length
				? pages.pages
						.slice(0, 3)
						.map((source) => `${source.domain} (${source.count})`)
						.join("; ")
				: "No competitor-owned page recorded";
			return [
				competitor.name,
				String(competitor.mentionCount),
				formatPercent(competitor.mentionRate),
				String(competitor.recommendedCount),
				String(competitor.citationCount),
				formatPercent(competitor.citationShare),
				pageText,
			];
		});
	}

	private contentGapItems(): string[] {
		const gaps = this.data.gaps.filter((gap) =>
			/content|keyword|prompt|mention|answer/i.test(`${gap.title} ${gap.evidence} ${gap.opportunity}`),
		);
		if (gaps.length) return gaps.map((gap) => `${gap.title}: ${safeText(gap.opportunity, 200)}`);
		const unmentioned = this.data.prompts.filter(
			(row) =>
				row.executionStatus === "succeeded" &&
				row.brandMentioned === false &&
				row.competitors.some((competitor) => competitor.mentioned === true),
		);
		return unmentioned.length
			? [`${unmentioned.length} successful prompt result(s) mention a competitor without mentioning the brand.`]
			: ["No content or keyword gap was recorded in the available prompt results."];
	}

	private drawPageThree(): void {
		this.sectionTitle(3, "Competitor and gap analysis");

		this.subheading("Competitor and page comparison");
		this.table(
			[
				{ header: "Competitor", width: 88 },
				{ header: "Mentions", width: 46 },
				{ header: "Mention rate", width: 58 },
				{ header: "Recs", width: 36 },
				{ header: "Citations", width: 48 },
				{ header: "Share", width: 48 },
				{ header: "Cited pages", width: this.contentWidth - 324 },
			],
			this.competitorRows(),
			{ compact: true, allowRowSplit: true },
		);

		this.subheading("Content and keyword gaps");
		this.bullets(this.contentGapItems());

		this.subheading("Citation evidence by platform");
		this.table(
			[
				{ header: "Platform", width: 92 },
				{ header: "Analyzed", width: 48 },
				{ header: "Mention rate", width: 60 },
				{ header: "Citations", width: 52 },
				{ header: "Brand share", width: 58 },
				{ header: "Observation", width: this.contentWidth - 310 },
			],
			this.data.platforms.map((platform) => [
				platform.label,
				String(platform.analyzedRuns),
				formatPercent(platform.mentionRate),
				platform.totalCitations === null ? "Not available" : String(platform.totalCitations),
				formatPercent(platform.brandCitationShare),
				platform.visibilityObservation,
			]),
			{ compact: true, allowRowSplit: true },
		);

		this.subheading("Prompt-level citation evidence");
		this.table(
			[
				{ header: "Prompt", width: 128 },
				{ header: "Platform", width: 58 },
				{ header: "Brand", width: 44 },
				{ header: "Citations", width: 42 },
				{ header: "Answer excerpt", width: 110 },
				{ header: "Observation", width: this.contentWidth - 382 },
			],
			this.data.prompts.map((row) => [
				row.promptText,
				row.platformLabel,
				row.brandMentioned === null ? "Unknown" : row.brandMentioned ? "Mentioned" : "Not mentioned",
				row.citationCount === null ? "Not available" : String(row.citationCount),
				row.answerExcerpt ? safeText(row.answerExcerpt, 90) : "No excerpt recorded",
				promptObservationSummary(row),
			]),
			{ compact: true, allowRowSplit: true },
		);

		this.subheading("Gaps and opportunities");
		this.table(
			[
				{ header: "Gap", width: 116 },
				{ header: "Evidence", width: 150 },
				{ header: "Opportunity", width: this.contentWidth - 266 },
			],
			this.data.gaps.map((gap, index) => [`${index + 1}. ${gap.title}`, gap.evidence, gap.opportunity]),
			{ compact: true, allowRowSplit: true },
		);
	}

	private recommendationTable(recommendations: readonly ReportRecommendation[]): void {
		this.table(
			[
				{ header: "Priority", width: 42 },
				{ header: "Recommendation", width: 112 },
				{ header: "Evidence", width: 128 },
				{ header: "Action", width: 140 },
				{ header: "Impact", width: this.contentWidth - 422 },
			],
			recommendations.map((recommendation) => [
				recommendation.priority,
				recommendation.title,
				recommendation.evidence,
				recommendation.action,
				recommendation.impact,
			]),
			{ compact: true, allowRowSplit: true },
		);
	}

	private drawPageFour(): void {
		this.sectionTitle(4, "Recommendations");
		const buckets: Record<RecommendationBucket, ReportRecommendation[]> = { onPage: [], technical: [], offSite: [] };
		for (const recommendation of this.data.recommendations)
			buckets[recommendationBucket(recommendation)].push(recommendation);

		this.subheading("On-page and content recommendations");
		if (buckets.onPage.length) this.recommendationTable(buckets.onPage);
		else
			this.paragraph("No on-page recommendation was recorded for this audit.", {
				fontSize: MIN_FONT_SIZE,
				color: COLORS.muted,
			});

		this.subheading("Technical and site recommendations");
		if (buckets.technical.length) this.recommendationTable(buckets.technical);
		else
			this.paragraph("No technical recommendation was recorded for this audit.", {
				fontSize: MIN_FONT_SIZE,
				color: COLORS.muted,
			});

		this.subheading("Off-site citation plan");
		if (buckets.offSite.length) this.recommendationTable(buckets.offSite);
		else
			this.paragraph("No off-site citation recommendation was recorded for this audit.", {
				fontSize: MIN_FONT_SIZE,
				color: COLORS.muted,
			});

		this.insight(
			"Evidence boundary",
			"Recommendations are proposed actions based on recorded mentions, citations and execution status. No claim is made that a website page was crawled or technically audited.",
			"warning",
		);
	}

	private drawPageFive(): void {
		this.sectionTitle(5, "Next steps and KPIs");

		this.subheading("Next steps and timeline");
		this.table(
			[
				{ header: "Window", width: 58 },
				{ header: "Action", width: 178 },
				{ header: "Owner", width: 116 },
				{ header: "Evidence", width: this.contentWidth - 352 },
			],
			this.data.roadmap.map((item) => [item.window, item.action, item.owner, item.evidence]),
			{ compact: true, allowRowSplit: true },
		);

		this.subheading("KPI baseline and targets");
		this.table(
			[
				{ header: "KPI", width: 128 },
				{ header: "Baseline", width: 88 },
				{ header: "Proposed target", width: 132 },
				{ header: "Note", width: this.contentWidth - 348 },
			],
			this.data.kpis.map((kpi) => [kpi.name, kpi.baseline, kpi.proposedTarget, kpi.note]),
			{ compact: true, allowRowSplit: true },
		);

		this.subheading("Measurement recommendations");
		this.bullets(this.data.methodology.notes);
		this.bullets(this.data.methodology.limitations, "Measurement limitations");

		this.subheading("Sources");
		this.bullets(this.data.methodology.sources);
	}
}

export async function generateReportPdf(data: ReportData): Promise<Buffer> {
	return new ReportPdfRenderer(data).render();
}

export { formatDate, formatPercent };
