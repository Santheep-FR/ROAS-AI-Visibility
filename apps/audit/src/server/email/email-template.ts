import { formatDate } from "../reports/report-data";
import type { ReportData } from "../reports/types";

export type ReportEmailContent = {
	brandName: string;
	websiteUrl: string;
	targetCountry: string;
	completedDate: string;
	scoreText: string | null;
	platforms: string[];
	summary: string[];
};

export type RenderedReportEmail = {
	subject: string;
	html: string;
	text: string;
};

const REPORT_EMAIL_SUBJECT = "Your AI Visibility Audit Report is Ready";

function safeText(value: string, limit = 500): string {
	return value.replace(/\s+/g, " ").trim().slice(0, limit);
}

export function buildReportEmailContent(data: ReportData, completedAt?: Date | null): ReportEmailContent {
	return {
		brandName: safeText(data.meta.brandName, 120),
		websiteUrl: safeText(data.meta.brandWebsite, 300),
		targetCountry: safeText(data.meta.targetCountry, 120),
		completedDate: completedAt ? formatDate(completedAt) : safeText(data.meta.reportDate, 120),
		scoreText: data.score.overall === null ? null : `${data.score.overall.toFixed(1)} / 100`,
		platforms: data.meta.platforms.map((platform) => safeText(platform, 80)),
		summary: data.executive.summary.slice(0, 3).map((line) => safeText(line, 400)),
	};
}

export function buildReportEmailLink(appBaseUrl: string, accessToken: string): string {
	const url = new URL("/thank-you", appBaseUrl);
	const params = new URLSearchParams();
	params.set("report", accessToken);
	url.hash = params.toString();
	return url.toString();
}

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

export function renderReportEmail(content: ReportEmailContent, reportLink: string): RenderedReportEmail {
	const brand = escapeHtml(content.brandName);
	const website = escapeHtml(content.websiteUrl || "Not provided");
	const country = escapeHtml(content.targetCountry || "Not provided");
	const completed = escapeHtml(content.completedDate);
	const platforms = escapeHtml(content.platforms.join(", ") || "Not available");
	const link = escapeHtml(reportLink);
	const summaryRows = content.summary.map((line) => `<li style="margin:0 0 8px 0;">${escapeHtml(line)}</li>`).join("");
	const summaryHtml = summaryRows
		? `<ul style="margin:12px 0 0 0;padding-left:20px;color:#334155;font-size:15px;line-height:1.6;">${summaryRows}</ul>`
		: "";
	const scoreHtml =
		content.scoreText === null
			? ""
			: `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Overall visibility score</td><td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">${escapeHtml(content.scoreText)}</td></tr>`;

	const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <title>${REPORT_EMAIL_SUBJECT}</title>
  </head>
  <body style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;border-collapse:collapse;">
      <tr><td style="padding:0 0 18px 0;">
        <span style="display:inline-block;width:24px;height:4px;border-radius:2px;background:#7c3aed;vertical-align:middle;margin-right:10px;"></span>
        <span style="font-size:13px;font-weight:700;letter-spacing:0.08em;color:#0f172a;">ROAS DIGITAL</span>
      </td></tr>
      <tr><td style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;">
        <p style="margin:0 0 10px 0;font-size:13px;font-weight:700;letter-spacing:0.06em;color:#7c3aed;text-transform:uppercase;">Report ready</p>
        <h1 style="margin:0 0 14px 0;font-size:26px;line-height:1.25;color:#0f172a;">${REPORT_EMAIL_SUBJECT}</h1>
        <p style="margin:0 0 20px 0;font-size:16px;line-height:1.6;color:#334155;">Hello, the AI visibility audit for <strong>${brand}</strong> is ready. Your downloadable PDF includes the evidence, findings, source citations and practical recommendations from this audit.</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px 0;border-collapse:collapse;">
          <tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Website audited</td><td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">${website}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Target country</td><td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">${country}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Completion date</td><td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">${completed}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Platforms covered</td><td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">${platforms}</td></tr>
          ${scoreHtml}
        </table>
        ${summaryHtml ? `<p style="margin:0;font-size:14px;font-weight:700;color:#0f172a;">Executive summary</p>${summaryHtml}` : ""}
        <p style="margin:26px 0 12px 0;text-align:center;"><a href="${link}" style="display:inline-block;background:#7c3aed;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:13px 24px;border-radius:8px;">Download Your PDF Report</a></p>
        <p style="margin:0;font-size:13px;line-height:1.6;color:#64748b;">If the button does not work, copy this link into your browser: <a href="${link}" style="color:#6d28d9;word-break:break-all;">${link}</a></p>
        <p style="margin:20px 0 0 0;font-size:12px;line-height:1.6;color:#94a3b8;">This link is private and expires automatically. It does not start a new audit or use additional analysis credits.</p>
      </td></tr>
      <tr><td style="padding:18px 8px 0 8px;font-size:12px;color:#94a3b8;">ROAS Digital · AI visibility analysis</td></tr>
    </table>
  </body>
</html>`;

	const textLines = [
		REPORT_EMAIL_SUBJECT,
		"",
		`Hello, the AI visibility audit for ${content.brandName} is ready.`,
		`Website audited: ${content.websiteUrl || "Not provided"}`,
		`Target country: ${content.targetCountry || "Not provided"}`,
		`Completion date: ${content.completedDate}`,
		`Platforms covered: ${content.platforms.join(", ") || "Not available"}`,
	];
	if (content.scoreText !== null) textLines.push(`Overall visibility score: ${content.scoreText}`);
	if (content.summary.length > 0) {
		textLines.push("", "Executive summary:", ...content.summary.map((line) => `- ${line}`));
	}
	textLines.push(
		"",
		"The PDF includes the evidence, findings, source citations and practical recommendations from this audit.",
		`Download Your PDF Report: ${reportLink}`,
		"",
		"This link is private and expires automatically. It does not start a new audit or use additional analysis credits.",
		"",
		"ROAS Digital · AI visibility analysis",
	);

	return { subject: REPORT_EMAIL_SUBJECT, html, text: textLines.join("\n") };
}
