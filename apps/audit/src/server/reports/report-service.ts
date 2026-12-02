import { eq } from "drizzle-orm";
import type { AuditDb } from "../db/client";
import { audits } from "../db/schema";
import { redeemAccessToken } from "../services/access";
import { AuditNotFoundError, ReportNotReadyError } from "../services/errors";
import { generateReportPdf, safeReportFilename } from "./pdf-renderer";
import { buildReportData, getReportReadiness } from "./report-data";
import type { ReportData } from "./types";

export type AuthorizedReport = {
	bytes: Buffer;
	filename: string;
	data: ReportData;
};

export async function getReportAvailability(
	db: AuditDb,
	auditId: string,
): Promise<{ ready: boolean; reasons: string[] }> {
	return getReportReadiness(db, auditId);
}

export function reportResponse(report: AuthorizedReport): Response {
	return new Response(new Uint8Array(report.bytes), {
		headers: {
			"Cache-Control": "no-store, private",
			"Content-Disposition": `attachment; filename="${report.filename}"`,
			"Content-Length": String(report.bytes.byteLength),
			"Content-Type": "application/pdf",
			"Referrer-Policy": "no-referrer",
			"X-Content-Type-Options": "nosniff",
		},
		status: 200,
	});
}

export async function generateAuthorizedReport(db: AuditDb, accessToken: string): Promise<AuthorizedReport> {
	const detail = await redeemAccessToken(db, accessToken);
	if (detail.status !== "completed") throw new ReportNotReadyError();

	const [audit] = await db.select({ id: audits.id }).from(audits).where(eq(audits.publicId, detail.reference)).limit(1);
	if (!audit) throw new AuditNotFoundError();

	const readiness = await getReportReadiness(db, audit.id);
	if (!readiness.ready) throw new ReportNotReadyError(readiness.reasons[0]);

	const data = await buildReportData(db, audit.id);
	const bytes = await generateReportPdf(data);
	return { bytes, filename: safeReportFilename(data), data };
}
