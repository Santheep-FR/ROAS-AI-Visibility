import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { SummaryRow } from "../components/audit-summary";
import {
	type AuditStatusResponse,
	auditErrorMessage,
	fetchAuditReportPdf,
	isValidReportAccessToken,
	type SubmitAuditResponse,
} from "../lib/audit-api";
import {
	emailDeliveryMessage,
	emailDeliveryStatusLabel,
	formatStatusLabel,
	isReportReady,
	markAutomaticDownload,
	readStoredSubmission,
	shouldAttemptAutomaticDownload,
	storeReportTokenSubmission,
} from "../lib/audit-journey";
import { applyAuditStatusPollResult, readAuditStatus } from "../lib/audit-status-client";
import { triggerBrowserDownload } from "../lib/report-download";

export const Route = createFileRoute("/thank-you")({
	component: ThankYouRoute,
});

function hasExecutionFailed(status: AuditStatusResponse): boolean {
	return status.status === "execution_failed" || status.job?.status === "failed";
}

function useThankYouSubmission() {
	const [submission, setSubmission] = useState<SubmitAuditResponse | null>(null);
	const [invalidLink, setInvalidLink] = useState(false);

	useEffect(() => {
		const params = new URLSearchParams(window.location.hash.slice(1));
		const reportToken = params.get("report");
		if (window.location.hash) {
			window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
		}

		if (reportToken !== null) {
			if (!isValidReportAccessToken(reportToken)) {
				setInvalidLink(true);
				return;
			}
			setSubmission(storeReportTokenSubmission(window.sessionStorage, reportToken));
			return;
		}

		const stored = readStoredSubmission(window.sessionStorage);
		if (!stored) {
			setInvalidLink(true);
			return;
		}
		setSubmission(stored);
	}, []);

	return { submission, invalidLink };
}

function useAuditStatusPolling(submission: SubmitAuditResponse | null) {
	const [status, setStatus] = useState<AuditStatusResponse | null>(null);
	const [statusUnavailable, setStatusUnavailable] = useState(false);
	const [accessDenied, setAccessDenied] = useState(false);

	useEffect(() => {
		if (!submission) return;

		const accessToken = submission.accessToken;
		const controller = new AbortController();
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let counters = { consecutiveFailures: 0, successfulPolls: 0 };

		setStatus(null);
		setStatusUnavailable(false);
		setAccessDenied(false);

		async function poll() {
			const result = await readAuditStatus(accessToken, controller.signal, () => stopped);
			if (!result) return;
			if (result.accessDenied) {
				setAccessDenied(true);
				return;
			}

			const applied = applyAuditStatusPollResult(result, counters, true);
			counters = { consecutiveFailures: applied.consecutiveFailures, successfulPolls: applied.successfulPolls };
			if (applied.status !== undefined) setStatus(applied.status);
			setStatusUnavailable(applied.statusUnavailable);
			if (applied.delay !== null) timer = setTimeout(() => void poll(), applied.delay);
		}

		void poll();

		return () => {
			stopped = true;
			controller.abort();
			if (timer !== undefined) clearTimeout(timer);
		};
	}, [submission?.accessToken]);

	return { status, statusUnavailable, accessDenied };
}

function useReportDownload(submission: SubmitAuditResponse | null, ready: boolean) {
	const [downloadError, setDownloadError] = useState<string | null>(null);
	const [downloading, setDownloading] = useState(false);
	const [automaticDownloadStarted, setAutomaticDownloadStarted] = useState(false);
	const cleanupRef = useRef<(() => void) | null>(null);
	const attemptedTokenRef = useRef<string | null>(null);

	useEffect(() => () => cleanupRef.current?.(), []);

	const downloadReport = useCallback(
		async (automatic = false) => {
			if (!submission) return;
			setDownloadError(null);
			setDownloading(true);

			try {
				const { blob, filename } = await fetchAuditReportPdf(submission.accessToken);
				cleanupRef.current?.();
				cleanupRef.current = triggerBrowserDownload(blob, filename).cleanup;
				if (automatic) {
					markAutomaticDownload(window.sessionStorage, submission.accessToken);
					setAutomaticDownloadStarted(true);
				}
			} catch (error) {
				setDownloadError(auditErrorMessage(error));
			} finally {
				setDownloading(false);
			}
		},
		[submission],
	);

	useEffect(() => {
		if (!ready || !submission) return;
		const accessToken = submission.accessToken;
		if (attemptedTokenRef.current === accessToken) return;
		if (!shouldAttemptAutomaticDownload(window.sessionStorage, accessToken)) return;

		attemptedTokenRef.current = accessToken;
		void downloadReport(true);
	}, [ready, submission, downloadReport]);

	return { downloadError, downloading, automaticDownloadStarted, downloadReport };
}

function InvalidReportLink() {
	return (
		<main className="app-main">
			<section className="card">
				<p className="eyebrow">Report Access</p>
				<h1 className="section-title">This Report Link Is Invalid</h1>
				<p className="section-copy">The link may have expired. Open the latest report email or return home.</p>
				<Link className="button button-primary mt-6" to="/">
					Return Home
				</Link>
			</section>
		</main>
	);
}

function ReportDetails({ status }: { status: AuditStatusResponse }) {
	return (
		<>
			<dl className="mt-6 grid gap-3 text-sm text-muted sm:grid-cols-2">
				<SummaryRow label="Brand Name" value={status.brand.brandName || "Not provided"} />
				<SummaryRow label="Audit Status" value={formatStatusLabel(status.status)} />
				<SummaryRow label="Registered Email" value={status.brand.contactEmailMasked || "Not provided"} />
				<SummaryRow label="Email Delivery" value={emailDeliveryStatusLabel(status.email.status)} />
				{status.reference ? <SummaryRow label="Audit Reference" value={status.reference} /> : null}
			</dl>
			<p className="notice mt-6" role="status">
				{emailDeliveryMessage(status.email.status, status.email.sentAt)}
			</p>
		</>
	);
}

type ReportActionsProps = {
	ready: boolean;
	status: AuditStatusResponse | null;
	statusUnavailable: boolean;
	downloading: boolean;
	downloadError: string | null;
	automaticDownloadStarted: boolean;
	onDownload: () => void;
};

function ReportActions({
	ready,
	status,
	statusUnavailable,
	downloading,
	downloadError,
	automaticDownloadStarted,
	onDownload,
}: ReportActionsProps) {
	if (ready) {
		return (
			<div className="mt-6">
				{automaticDownloadStarted ? (
					<p className="text-sm text-muted" role="status">
						We started a download. If your browser blocked it, use the button below.
					</p>
				) : null}
				<button className="button button-primary mt-4" disabled={downloading} onClick={onDownload} type="button">
					{downloading ? "Preparing PDF…" : "Download PDF"}
				</button>
				{downloadError ? (
					<p className="mt-3 text-sm text-danger" role="alert">
						{downloadError} Your report is still available through the button above.
					</p>
				) : null}
			</div>
		);
	}

	if (status && hasExecutionFailed(status)) {
		return (
			<p className="notice mt-6 text-danger" role="alert">
				The audit could not complete. No email was sent. Return to the audit page to check the failure details.
			</p>
		);
	}

	return (
		<p className="notice mt-6" role="status">
			{statusUnavailable
				? "Status is temporarily unavailable. Check back shortly."
				: "The report is not ready yet. Keep this page open; it will update automatically."}
		</p>
	);
}

function ThankYouRoute() {
	const { submission, invalidLink } = useThankYouSubmission();
	const { status, statusUnavailable, accessDenied } = useAuditStatusPolling(submission);
	const ready = isReportReady(status);
	const { downloadError, downloading, automaticDownloadStarted, downloadReport } = useReportDownload(submission, ready);

	if (invalidLink || accessDenied) return <InvalidReportLink />;

	return (
		<main className="app-main">
			<section className="card">
				<p className="eyebrow">{ready ? "Audit Complete" : "Audit Processing"}</p>
				<h1 className="section-title">{ready ? "Your AI Visibility Report is Ready!" : "Your Audit Is In Progress"}</h1>
				<p className="section-copy mt-3">
					{ready
						? "Your report is ready. A PDF copy is emailed only after the email provider accepts it."
						: "We are preparing your report. This page updates automatically when it is ready."}
				</p>

				{status ? <ReportDetails status={status} /> : null}
				<ReportActions
					ready={ready}
					status={status}
					statusUnavailable={statusUnavailable}
					downloading={downloading}
					downloadError={downloadError}
					automaticDownloadStarted={automaticDownloadStarted}
					onDownload={() => void downloadReport()}
				/>

				<div className="mt-8 flex flex-wrap gap-3">
					<Link className="button button-secondary" to="/review">
						View Audit Status
					</Link>
					<Link className="button button-secondary" to="/">
						Return Home
					</Link>
				</div>
			</section>
		</main>
	);
}
