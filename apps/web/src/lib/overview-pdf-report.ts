
import { METRIC_META } from "@/lib/overview-metrics";
import { LANDSCAPE_METRICS, type LandscapeMetric } from "@/lib/landscape";
import type { DashboardSummaryResponse } from "@/server/dashboard";
import { escapeHtml } from "@/lib/print-report";

const CHART_COLORS = [
	"#2563eb",
	"#0f766e",
	"#7c3aed",
	"#ea580c",
	"#0891b2",
	"#be123c",
	"#4f46e5",
	"#65a30d",
	"#9333ea",
	"#475569",
];

function metricValue(metric: LandscapeMetric, value: number | null | undefined): string {
	return value == null ? "—" : METRIC_META[metric].format(value);
}

function dateLabel(date: string): string {
	return new Date(`${date}T00:00:00`).toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		year: "numeric",
	});
}

function shortDate(date: string): string {
	return new Date(`${date}T00:00:00`).toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
	});
}

function lineChart(summary: DashboardSummaryResponse, metric: LandscapeMetric): string {
	const { companies, dates } = summary.landscape;
	const width = 900;
	const height = 300;
	const left = 48;
	const right = 20;
	const top = 20;
	const bottom = 42;
	const chartWidth = width - left - right;
	const chartHeight = height - top - bottom;

	const allValues = companies.flatMap((company) =>
		company.series[metric].filter((value): value is number => value != null),
	);

	if (dates.length === 0 || allValues.length === 0) {
		return `<div class="empty-chart">No historical data available for this metric.</div>`;
	}

	const min = Math.min(...allValues);
	const max = Math.max(...allValues);
	const range = max - min || 1;

	const x = (index: number) =>
		left + (dates.length <= 1 ? chartWidth / 2 : (index / (dates.length - 1)) * chartWidth);

	const y = (value: number) =>
		top + chartHeight - ((value - min) / range) * chartHeight;

	const grid = [0, 0.5, 1].map((fraction) => {
		const position = top + chartHeight * fraction;
		return `<line x1="${left}" y1="${position}" x2="${width - right}" y2="${position}" class="chart-grid"/>`;
	}).join("");

	const lines = companies.map((company, companyIndex) => {
		const points = company.series[metric]
			.map((value, index) => value == null ? null : `${x(index)},${y(value)}`)
			.filter((point): point is string => point !== null)
			.join(" ");

		if (!points) return "";

		return `<polyline points="${points}" fill="none" stroke="${CHART_COLORS[companyIndex % CHART_COLORS.length]}" stroke-width="${company.isBrand ? 4 : 2}" stroke-linecap="round" stroke-linejoin="round" opacity="${company.isBrand ? 1 : 0.72}"/>`;
	}).join("");

	const labels = companies.map((company, index) => `
		<span class="legend-item">
			<span class="legend-dot" style="background:${CHART_COLORS[index % CHART_COLORS.length]}"></span>
			${escapeHtml(company.name)}
		</span>
	`).join("");

	return `
		<div class="chart-wrap">
			<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(METRIC_META[metric].label)} historical trend">
				${grid}
				${lines}
				<text x="${left}" y="${height - 12}" class="axis-label">${escapeHtml(shortDate(dates[0]))}</text>
				<text x="${width - right}" y="${height - 12}" text-anchor="end" class="axis-label">${escapeHtml(shortDate(dates[dates.length - 1]))}</text>
				<text x="${left}" y="12" class="axis-label">${escapeHtml(metricValue(metric, max))}</text>
				<text x="${left}" y="${height - bottom + 12}" class="axis-label">${escapeHtml(metricValue(metric, min))}</text>
			</svg>
			<div class="legend">${labels}</div>
		</div>
	`;
}

function competitorBars(summary: DashboardSummaryResponse, metric: LandscapeMetric): string {
	const companies = [...summary.landscape.companies]
		.filter((company) => company.totals[metric] != null)
		.sort((a, b) => (b.totals[metric] ?? 0) - (a.totals[metric] ?? 0));

	const max = Math.max(1, ...companies.map((company) => company.totals[metric] ?? 0));

	return companies.map((company, index) => {
		const value = company.totals[metric] ?? 0;
		const width = Math.max(1, (value / max) * 100);

		return `
			<div class="bar-row">
				<div class="bar-label">${escapeHtml(company.name)}${company.isBrand ? " <strong>(You)</strong>" : ""}</div>
				<div class="bar-track">
					<div class="bar-fill ${company.isBrand ? "bar-brand" : ""}" style="width:${width}%"></div>
				</div>
				<div class="bar-value">${escapeHtml(metricValue(metric, value))}</div>
			</div>
		`;
	}).join("");
}

export function buildOverviewPdfReport({
    brandName,
    brandDomain,
    summary,
    lookback,
    model,
    country,
    market,
    includeRawData = false,
}: {
    brandName: string;
    brandDomain?: string | null;
    summary: DashboardSummaryResponse;
    lookback: string;
    model?: string;
    country?: string;
    market?: string;
    includeRawData?: boolean;
}): string {
	const companies = summary.landscape.companies;
	const brand =
		companies.find((company) => company.isBrand) ?? companies[0];

	const generatedAt = new Date().toLocaleString();
	const reportingCountry = country || "All configured locations";
	const reportingMarket = market || "All markets";
	const reportingModel = model || "All models";

	const kpis = LANDSCAPE_METRICS.map((metric) => {
		const card = summary.cards[metric];
		const value = card?.value ?? null;
		const change = card?.change ?? null;

		const changeText =
			change == null
				? "No period comparison"
				: `${change > 0 ? "+" : ""}${METRIC_META[metric].formatChange(change)} vs. period start`;

		return `
			<div class="kpi-card">
				<div class="kpi-label">${escapeHtml(METRIC_META[metric].label)}</div>
				<div class="kpi-value">${escapeHtml(metricValue(metric, value))}</div>
				<div class="kpi-change">${escapeHtml(changeText)}</div>
			</div>
		`;
	}).join("");

	const competitorRows = companies.map((company, index) => `
		<tr class="${company.isBrand ? "brand-row" : ""}">
			<td>${index + 1}</td>
			<td>
				<strong>${escapeHtml(company.name)}</strong>
				${company.isBrand ? '<span class="you-tag">YOUR BRAND</span>' : ""}
				<div class="muted">${escapeHtml(company.domain ?? "")}</div>
			</td>
			${LANDSCAPE_METRICS.map((metric) => `
				<td class="number">${escapeHtml(metricValue(metric, company.totals[metric]))}</td>
			`).join("")}
		</tr>
	`).join("");

	const modelRows = brand
		? summary.landscape.models.map((modelId) => {
			const values = brand.byModel[modelId];

			return `
				<tr>
					<td><strong>${escapeHtml(modelId)}</strong></td>
					${LANDSCAPE_METRICS.map((metric) => `
						<td class="number">${escapeHtml(metricValue(metric, values?.[metric] ?? null))}</td>
					`).join("")}
				</tr>
			`;
		}).join("")
		: "";

	const modelBars = brand
		? summary.landscape.models.map((modelId, index) => {
			const value = brand.byModel[modelId]?.visibility;
			const formatted = metricValue("visibility", value ?? null);
			const numericWidth = value == null ? 0 : Math.max(0, Math.min(100, value * 100));

			return `
				<div class="bar-row">
					<div class="bar-label">${escapeHtml(modelId)}</div>
					<div class="bar-track">
						<div class="bar-fill" style="width:${numericWidth}%;background:${CHART_COLORS[index % CHART_COLORS.length]}"></div>
					</div>
					<div class="bar-value">${escapeHtml(formatted)}</div>
				</div>
			`;
		}).join("")
		: "";

	const trendSections = LANDSCAPE_METRICS.map((metric) => `
		<div class="trend-card">
			<div class="trend-heading">
				<div>
					<h3>${escapeHtml(METRIC_META[metric].label)}</h3>
					<p>Daily performance across the selected reporting period</p>
				</div>
				<strong>${escapeHtml(metricValue(metric, brand?.totals[metric]))}</strong>
			</div>
			${lineChart(summary, metric)}
		</div>
	`).join("");

	// Preserve every available daily company/metric value in one compact appendix.
	const historyRows = summary.landscape.dates.flatMap((date, dateIndex) =>
		companies.map((company) => `
			<tr class="${company.isBrand ? "brand-row" : ""}">
				<td>${escapeHtml(dateLabel(date))}</td>
				<td>${escapeHtml(company.name)}</td>
				${LANDSCAPE_METRICS.map((metric) => `
					<td class="number">${escapeHtml(metricValue(metric, company.series[metric][dateIndex] ?? null))}</td>
				`).join("")}
			</tr>
		`),
	).join("");

	const brandNameSafe = escapeHtml(brandName);
	const brandDomainSafe = escapeHtml(brandDomain ?? "");
	const historyCount = summary.landscape.dates.length * companies.length;

	return `
		<section class="cover-page">
			<div class="cover-top">
				<div class="cover-logo">ROAS<span> / </span>AI VISIBILITY</div>
				<div class="cover-classification">CONFIDENTIAL BUSINESS REPORT</div>
			</div>

			<div class="cover-main">
				<div class="cover-eyebrow">AI VISIBILITY INTELLIGENCE</div>
				<h1>Executive<br/>Performance Report</h1>
				<div class="cover-rule"></div>
				<h2>${brandNameSafe}</h2>
				<p>${brandDomainSafe}</p>
			</div>

			<div class="cover-meta">
				<div><span>REPORTING PERIOD</span><strong>${escapeHtml(lookback)}</strong></div>
				<div><span>COUNTRY</span><strong>${escapeHtml(reportingCountry)}</strong></div>
				<div><span>MARKET</span><strong>${escapeHtml(reportingMarket)}</strong></div>
				<div><span>AI MODEL</span><strong>${escapeHtml(reportingModel)}</strong></div>
				<div><span>GENERATED</span><strong>${escapeHtml(generatedAt)}</strong></div>
			</div>
			<div class="cover-footer">ROAS AI Visibility Intelligence</div>
		</section>

		<section class="report-section">
			<div class="section-kicker">01 / EXECUTIVE SUMMARY</div>
			<h1 class="page-title">Performance at a glance</h1>
			<p class="lead">
				An executive view of how ${brandNameSafe} appears across AI-generated answers,
				compared with the tracked competitive landscape.
			</p>

			<div class="kpi-grid">${kpis}</div>

			<div class="stat-strip">
				<div><span>Prompts tracked</span><strong>${summary.totalPrompts.toLocaleString()}</strong></div>
				<div><span>Evaluations</span><strong>${summary.totalRuns.toLocaleString()}</strong></div>
				<div><span>Companies tracked</span><strong>${companies.length}</strong></div>
				<div><span>AI models</span><strong>${summary.landscape.models.length}</strong></div>
			</div>

			<div class="insight-panel">
				<div class="insight-label">REPORTING CONTEXT</div>
				<p>
					This report reflects the selected reporting period, AI model, country and market filters.
					Metric values are taken from the Overview dashboard response.
				</p>
				<p>
					The change shown on each KPI compares the first and last available points in the selected period.
				</p>
			</div>
		</section>

		<section class="report-section">
			<div class="section-kicker">02 / COMPETITIVE INTELLIGENCE</div>
			<h1 class="page-title">Where you stand</h1>
			<p class="lead">Compare the latest aggregate performance of your brand against tracked competitors.</p>

			<div class="chart-card">
				<h2>AI visibility comparison</h2>
				<p class="section-note">Higher values indicate greater visibility in AI-generated answers.</p>
				${competitorBars(summary, "visibility")}
			</div>

			<div class="chart-card">
				<h2>Share of voice comparison</h2>
				<p class="section-note">Relative share of tracked AI mentions.</p>
				${competitorBars(summary, "share")}
			</div>

			<h2 class="subheading">Competitive scorecard</h2>
			<table>
				<thead>
					<tr>
						<th>#</th>
						<th>Company</th>
						${LANDSCAPE_METRICS.map((metric) => `<th class="number">${escapeHtml(METRIC_META[metric].label)}</th>`).join("")}
					</tr>
				</thead>
				<tbody>${competitorRows || '<tr><td colspan="6">No company data available.</td></tr>'}</tbody>
			</table>
		</section>

		<section class="report-section">
			<div class="section-kicker">03 / AI MODEL INTELLIGENCE</div>
			<h1 class="page-title">Performance by AI model</h1>
			<p class="lead">
				See how your brand performs across the AI platforms included in this report.
			</p>

			<div class="chart-card">
				<h2>AI visibility by model</h2>
				${modelBars || '<p class="section-note">No model data available.</p>'}
			</div>

			<h2 class="subheading">Model performance scorecard</h2>
			<table>
				<thead>
					<tr>
						<th>AI model</th>
						${LANDSCAPE_METRICS.map((metric) => `<th class="number">${escapeHtml(METRIC_META[metric].label)}</th>`).join("")}
					</tr>
				</thead>
				<tbody>${modelRows || '<tr><td colspan="5">No model breakdown available.</td></tr>'}</tbody>
			</table>
		</section>

		<section class="report-section">
			<div class="section-kicker">04 / PERFORMANCE TRENDS</div>
			<h1 class="page-title">Performance over time</h1>
			<p class="lead">
				Track daily movement across the selected period. The charts include all companies
				returned by the Overview data source.
			</p>
			<div class="trend-grid">${trendSections}</div>
			${includeRawData ? `
		</section>

		<section class="report-section appendix">
			<div class="section-kicker">05 / DATA APPENDIX</div>
			<h1 class="page-title">Complete daily data</h1>
			<p class="lead">
				All available daily company values are retained below for detailed review.
				${historyCount.toLocaleString()} date/company records across ${summary.landscape.dates.length} dates.
			</p>

			<table class="appendix-table">
				<thead>
					<tr>
						<th>Date</th>
						<th>Company</th>
						${LANDSCAPE_METRICS.map((metric) => `<th class="number">${escapeHtml(METRIC_META[metric].label)}</th>`).join("")}
					</tr>
				</thead>
				<tbody>${historyRows || '<tr><td colspan="6">No historical data available.</td></tr>'}</tbody>
			</table>

			<div class="methodology">
				<strong>Data note</strong>
				<p>
					This appendix contains the historical values supplied by the Overview dashboard response.
					A repeated value is shown as returned; it is not interpolated or altered by the report generator.
				</p>
				<p>
					Brand: ${escapeHtml(brand?.name ?? brandName)}.
					${summary.landscape.dates.length} dates · ${companies.length} companies ·
					${summary.landscape.models.length} AI models.
					` : ""}
				</p>
			</div>
		</section>
	`;
}
