
/** Opens a branded, print-ready report. Save it as PDF through the browser print dialog. */
export function openPrintReport(title: string, body: string): void {
	const printWindow = window.open("", "_blank");

	if (!printWindow) {
		throw new Error("The report window was blocked. Allow pop-ups for this site and try again.");
	}

	printWindow.opener = null;

	printWindow.document.open();
	printWindow.document.write(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>

<style>
	:root {
		--navy: #101b33;
		--navy-light: #1d2d4d;
		--blue: #2563eb;
		--ink: #182338;
		--muted: #64748b;
		--line: #e2e8f0;
		--surface: #f8fafc;
	}

	* {
		box-sizing: border-box;
	}

	html {
		background: #eef2f7;
	}

	body {
		margin: 0;
		color: var(--ink);
		background: white;
		font: 10px/1.55 Arial, Helvetica, sans-serif;
		-webkit-print-color-adjust: exact;
		print-color-adjust: exact;
	}

	h1, h2, h3, p {
		margin-top: 0;
	}

	h1 {
		font-size: 28px;
		line-height: 1.15;
		letter-spacing: -0.7px;
	}

	h2 {
		font-size: 15px;
		margin-bottom: 10px;
	}

	h3 {
		font-size: 13px;
		margin-bottom: 4px;
	}

	p {
		margin-bottom: 8px;
	}

	.cover-page {
		position: relative;
		min-height: 180mm;
		padding: 22mm 20mm 18mm;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		overflow: hidden;
		color: white;
		background:
			radial-gradient(ellipse at 85% 20%, rgba(37,99,235,.32), transparent 38%),
			linear-gradient(135deg, #0b1428 0%, #142443 60%, #1b3158 100%);
		page-break-after: always;
		break-after: page;
	}

	.cover-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
	}

	.cover-logo {
		font-size: 15px;
		font-weight: 800;
		letter-spacing: 2px;
	}

	.cover-logo span {
		color: #60a5fa;
	}

	.cover-classification {
		color: #cbd5e1;
		font-size: 8px;
		letter-spacing: 2px;
	}

	.cover-main {
		margin: 25mm 0;
		max-width: 145mm;
	}

	.cover-eyebrow,
	.section-kicker {
		color: #3b82f6;
		font-size: 9px;
		font-weight: 700;
		letter-spacing: 2px;
		margin-bottom: 12px;
	}

	.cover-main h1 {
		font-size: 43px;
		line-height: 1.08;
		letter-spacing: -1.6px;
		margin-bottom: 24px;
	}

	.cover-rule {
		width: 55px;
		height: 4px;
		background: #60a5fa;
		margin-bottom: 22px;
	}

	.cover-main h2 {
		font-size: 19px;
		margin-bottom: 4px;
	}

	.cover-main p {
		color: #cbd5e1;
		font-size: 12px;
	}

	.cover-meta {
		display: grid;
		grid-template-columns: repeat(5, 1fr);
		gap: 12px;
		border-top: 1px solid rgba(255,255,255,.24);
		padding-top: 15px;
	}

	.cover-meta div {
		min-width: 0;
	}

	.cover-meta span {
		display: block;
		color: #aebdd2;
		font-size: 7px;
		letter-spacing: 1px;
		margin-bottom: 5px;
	}

	.cover-meta strong {
		display: block;
		color: white;
		font-size: 9px;
		overflow-wrap: anywhere;
	}

	.cover-footer {
		color: #aebdd2;
		font-size: 8px;
		letter-spacing: 1px;
		margin-top: 16px;
	}

	.report-section {
		padding: 3mm 0 5mm;
		page-break-after: always;
		break-after: page;
	}

	.report-section:last-child {
		page-break-after: auto;
		break-after: auto;
	}

	.section-kicker {
		color: var(--blue);
		margin-bottom: 8px;
	}

	.page-title {
		color: var(--navy);
		margin-bottom: 8px;
	}

	.lead {
		max-width: 720px;
		color: var(--muted);
		font-size: 11px;
		margin-bottom: 20px;
	}

	.kpi-grid {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 10px;
		margin: 18px 0;
	}

	.kpi-card {
		padding: 15px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: white;
		min-height: 88px;
	}

	.kpi-label {
		color: var(--muted);
		font-size: 9px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: .6px;
	}

	.kpi-value {
		color: var(--navy);
		font-size: 25px;
		font-weight: 800;
		margin: 5px 0 2px;
		font-variant-numeric: tabular-nums;
	}

	.kpi-change {
		color: var(--muted);
		font-size: 8px;
	}

	.stat-strip {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 10px;
		padding: 14px;
		border-radius: 8px;
		background: var(--surface);
		margin: 18px 0;
	}

	.stat-strip span {
		display: block;
		color: var(--muted);
		font-size: 8px;
	}

	.stat-strip strong {
		display: block;
		color: var(--navy);
		font-size: 18px;
		margin-top: 3px;
	}

	.insight-panel {
		padding: 14px 16px;
		border-left: 3px solid var(--blue);
		background: #eff6ff;
		margin-top: 18px;
		border-radius: 0 6px 6px 0;
	}

	.insight-label {
		color: #1d4ed8;
		font-size: 8px;
		font-weight: 700;
		letter-spacing: 1px;
		margin-bottom: 6px;
	}

	.insight-panel p {
		color: #334155;
		font-size: 9px;
		margin-bottom: 5px;
	}

	.chart-card {
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 14px 16px;
		margin: 12px 0;
		break-inside: avoid;
		page-break-inside: avoid;
	}

	.chart-card h2 {
		color: var(--navy);
		margin-bottom: 3px;
	}

	.section-note {
		color: var(--muted);
		font-size: 8px;
		margin-bottom: 12px;
	}

	.bar-row {
		display: grid;
		grid-template-columns: 125px 1fr 55px;
		align-items: center;
		gap: 10px;
		margin: 10px 0;
	}

	.bar-label {
		font-size: 9px;
		color: var(--ink);
		overflow-wrap: anywhere;
	}

	.bar-track {
		height: 10px;
		background: #edf2f7;
		border-radius: 20px;
		overflow: hidden;
	}

	.bar-fill {
		height: 100%;
		border-radius: 20px;
		background: #7c9ee8;
	}

	.bar-brand {
		background: #2563eb;
	}

	.bar-value {
		font-size: 9px;
		font-weight: 700;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	.subheading {
		color: var(--navy);
		margin: 20px 0 8px;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		margin: 8px 0 15px;
		font-size: 8px;
	}

	thead {
		display: table-header-group;
	}

	th {
		background: #edf2f8;
		color: #334155;
		font-weight: 700;
		text-align: left;
	}

	th, td {
		padding: 7px 8px;
		border-bottom: 1px solid var(--line);
		vertical-align: middle;
	}

	tr {
		break-inside: avoid;
		page-break-inside: avoid;
	}

	.number {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.brand-row {
		background: #eff6ff;
	}

	.brand-row td {
		font-weight: 600;
	}

	.you-tag {
		display: inline-block;
		margin-left: 5px;
		padding: 2px 5px;
		border-radius: 3px;
		background: #dbeafe;
		color: #1d4ed8;
		font-size: 6px;
		font-weight: 700;
		vertical-align: middle;
	}

	.muted {
		color: var(--muted);
		font-size: 7px;
	}

	.trend-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}

	.trend-card {
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 12px;
		break-inside: avoid;
		page-break-inside: avoid;
	}

	.trend-heading {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 8px;
		margin-bottom: 8px;
	}

	.trend-heading h3 {
		color: var(--navy);
	}

	.trend-heading p {
		color: var(--muted);
		font-size: 7px;
		margin: 0;
	}

	.trend-heading strong {
		color: var(--navy);
		font-size: 15px;
		white-space: nowrap;
	}

	.chart-wrap svg {
		display: block;
		width: 100%;
		height: auto;
	}

	.chart-grid {
		stroke: #e2e8f0;
		stroke-width: 1;
	}

	.axis-label {
		fill: #64748b;
		font-size: 10px;
	}

	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 5px 10px;
		margin-top: 8px;
	}

	.legend-item {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: #475569;
		font-size: 7px;
	}

	.legend-dot {
		display: inline-block;
		width: 7px;
		height: 7px;
		border-radius: 50%;
	}

	.empty-chart {
		padding: 35px 10px;
		text-align: center;
		color: var(--muted);
		background: var(--surface);
	}

	.appendix-table {
		font-size: 7px;
	}

	.appendix-table th,
	.appendix-table td {
		padding: 5px 7px;
	}

	.methodology {
		padding: 12px 14px;
		background: var(--surface);
		border-radius: 6px;
		margin-top: 15px;
		break-inside: avoid;
	}

	.methodology strong {
		font-size: 9px;
	}

	.methodology p {
		color: var(--muted);
		font-size: 8px;
		margin: 5px 0 0;
	}

	@media screen {
		body {
			max-width: 1120px;
			margin: 24px auto;
			padding: 24px;
			box-shadow: 0 5px 35px rgba(15, 23, 42, .12);
		}

		.cover-page {
			min-height: 700px;
		}

		.report-section {
			padding: 35px 0;
		}
	}

	@page {
		size: A4 landscape;
		margin: 12mm 13mm 14mm;
	}

	@page :first {
		margin: 0;
	}

	@media print {
		html, body {
			background: white;
			box-shadow: none;
		}

		body {
			padding: 0;
			margin: 0;
			max-width: none;
		}

		.cover-page {
			height: 210mm;
			min-height: 210mm;
			width: 297mm;
			margin: 0;
		}

		.report-section {
			padding-top: 2mm;
		}

		.chart-card,
		.trend-card,
		.insight-panel {
			break-inside: avoid;
			page-break-inside: avoid;
		}

		.cover-page,
		.kpi-card,
		.insight-panel,
		.bar-track,
		th {
			-webkit-print-color-adjust: exact;
			print-color-adjust: exact;
		}
	}
</style>
</head>

<body>
${body}
<script>
	window.addEventListener("load", () => {
		window.focus();
		window.print();
	});
</script>
</body>
</html>`);

	printWindow.document.close();
}

export function escapeHtml(value: unknown): string {
	return String(value ?? "").replace(/[&<>"']/g, (character) => {
		const entities: Record<string, string> = {
			"&": "&amp;",
			"<": "&lt;",
			">": "&gt;",
			'"': "&quot;",
			"'": "&#39;",
		};

		return entities[character] ?? character;
	});
}
