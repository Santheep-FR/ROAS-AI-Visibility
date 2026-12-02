import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AuditProgress } from "../components/audit-progress";
import { AuditStepLayout, StepFooter } from "../components/audit-step-layout";
import { SummaryRow, SummarySection } from "../components/audit-summary";
import {
	type AuditAccessResponse,
	AuditApiError,
	type AuditStatusResponse,
	auditErrorMessage,
	createIdempotencyKey,
	fetchAuditAccess,
	isValidReportAccessToken,
	type SubmitAuditResponse,
	submitAudit,
} from "../lib/audit-api";
import { isReportReady, readStoredSubmission, SUBMISSION_STORAGE_KEY, storeSubmission } from "../lib/audit-journey";
import { useAudit } from "../lib/audit-state";
import { applyAuditStatusPollResult, readAuditStatus } from "../lib/audit-status-client";
import type { AuditRoutePath, AuditState } from "../lib/audit-types";
import {
	validateBrandDetails,
	validateBrandProfile,
	validateCompetitors,
	validatePrompts,
} from "../lib/audit-validation";

export const Route = createFileRoute("/review")({
	component: ReviewRoute,
});

type MissingSection = {
	label: string;
	to: AuditRoutePath;
};

function errorMessage(error: unknown): string {
	return auditErrorMessage(error);
}

function getMissingSections(state: AuditState): MissingSection[] {
	const missing: MissingSection[] = [];

	if (
		Object.keys(validateBrandDetails(state.brandDetails)).length > 0 ||
		Object.keys(validateBrandProfile(state.brandProfile)).length > 0
	) {
		missing.push({ label: "Brand Details", to: "/brand-details" });
	}

	const competitorErrors = validateCompetitors(state.competitors);
	if (competitorErrors.form || Object.keys(competitorErrors.items).length > 0) {
		missing.push({ label: "Competitors", to: "/competitors" });
	}

	const promptErrors = validatePrompts(state.prompts);
	if (promptErrors.form || Object.keys(promptErrors.items).length > 0) {
		missing.push({ label: "Prompts", to: "/prompts" });
	}

	return missing;
}

function MissingSections({ sections }: { sections: MissingSection[] }) {
	return (
		<div className="notice">
			<p className="font-semibold text-ink">Complete the remaining steps first.</p>
			<ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
				{sections.map((section) => (
					<li key={section.to}>
						<Link className="text-link" to={section.to}>
							{section.label}
						</Link>
					</li>
				))}
			</ul>
		</div>
	);
}

function submittedCompetitorLabel(competitor: { name: string; websiteUrl: string }): string {
	if (competitor.name && competitor.websiteUrl) return `${competitor.name} · ${competitor.websiteUrl}`;
	return competitor.name || competitor.websiteUrl;
}

function SubmittedList({ items, title }: { items: string[]; title: string }) {
	return (
		<div>
			<h3 className="summary-section-title">{title}</h3>
			<ol className="mt-3 space-y-2 text-sm leading-6 text-muted">
				{items.length > 0 ? (
					items.map((item, index) => (
						<li key={`${index}-${item}`}>
							<span className="font-medium text-ink">{index + 1}.</span> {item}
						</li>
					))
				) : (
					<li>None</li>
				)}
			</ol>
		</div>
	);
}

function SubmittedDetails({
	details,
	loading,
	error,
}: {
	details: AuditAccessResponse | null;
	loading: boolean;
	error: string | null;
}) {
	const competitors = details?.competitors.map(submittedCompetitorLabel) ?? [];
	const platforms = details?.platforms.join(", ") || "None";

	return (
		<section className="card mt-6">
			<h2 className="summary-section-title">Submitted Details</h2>
			{loading ? <p className="mt-3 text-sm text-muted">Loading submitted details…</p> : null}
			{details ? (
				<div className="mt-4 space-y-5">
					<dl className="space-y-3">
						<SummaryRow label="Brand Name" value={details.brand.brandName || "Not provided"} />
						<SummaryRow label="Website URL" value={details.brand.websiteUrl || "Not provided"} />
						<SummaryRow label="Business Category" value={details.brand.category || "Not provided"} />
						<SummaryRow label="Target Country" value={details.brand.country || "Not provided"} />
						<SummaryRow label="Contact Email" value={details.brand.contactEmailMasked || "Not provided"} />
						<SummaryRow label="Description" value={details.brand.description || "Not provided"} />
					</dl>
					<SubmittedList items={competitors} title="Competitors" />
					<SubmittedList items={details.prompts} title="Prompts" />
					<p className="text-sm text-muted">Platforms: {platforms}</p>
				</div>
			) : null}
			{error && !loading ? (
				<p className="mt-3 text-sm text-danger" role="alert">
					{error}
				</p>
			) : null}
		</section>
	);
}

function ReviewSummary({ state }: { state: AuditState }) {
	return (
		<div className="space-y-5">
			<SummarySection editTo="/brand-details" title="Brand Details">
				<dl className="space-y-3">
					<SummaryRow label="Brand or business name" value={state.brandProfile?.name ?? ""} />
					<SummaryRow label="Website URL" value={state.brandDetails.websiteUrl} />
					<SummaryRow label="Business category or industry" value={state.brandProfile?.category ?? ""} />
					<SummaryRow label="Target country" value={state.brandDetails.country} />
					<SummaryRow label="Contact email" value={state.brandDetails.contactEmail} />
					<SummaryRow label="Business description" value={state.brandProfile?.description || "Not provided"} />
					<SummaryRow label="Detected products" value={state.brandProfile?.products.join(", ") || "Not provided"} />
					<SummaryRow label="Detected services" value={state.brandProfile?.services.join(", ") || "Not provided"} />
				</dl>
			</SummarySection>

			<SummarySection editTo="/competitors" title="Competitors">
				<ol className="space-y-2 text-sm text-muted">
					{state.competitors.map((competitor) => (
						<li key={competitor.id}>
							<span className="font-medium text-ink">{competitor.name || competitor.websiteUrl}</span>
							{competitor.name && competitor.websiteUrl ? (
								<span className="text-muted"> · {competitor.websiteUrl}</span>
							) : null}
						</li>
					))}
				</ol>
			</SummarySection>

			<SummarySection editTo="/prompts" title="Prompts">
				<p className="mb-3 text-sm font-medium text-ink">Total prompts: {state.prompts.length}</p>
				<ol className="space-y-2 text-sm leading-6 text-muted">
					{state.prompts.map((prompt, index) => (
						<li key={`${index}-${prompt}`}>
							<span className="font-medium text-ink">{index + 1}.</span> {prompt}
						</li>
					))}
				</ol>
			</SummarySection>
		</div>
	);
}

function SubmitButton({
	submission,
	submitting,
	onClick,
}: {
	submission: SubmitAuditResponse | null;
	submitting: boolean;
	onClick: () => void;
}) {
	const label = submission ? "Submitted" : submitting ? "Submitting…" : "Submit Audit";

	return (
		<button
			className="button button-primary"
			disabled={submitting || Boolean(submission)}
			onClick={onClick}
			type="button"
		>
			{label}
		</button>
	);
}

function ReviewRoute() {
	const { state } = useAudit();
	const navigate = useNavigate();
	const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
	const [submission, setSubmission] = useState<SubmitAuditResponse | null>(null);
	const [submitting, setSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [details, setDetails] = useState<AuditAccessResponse | null>(null);
	const [detailsError, setDetailsError] = useState<string | null>(null);
	const [detailsLoading, setDetailsLoading] = useState(false);
	const [auditStatus, setAuditStatus] = useState<AuditStatusResponse | null>(null);
	const [statusUnavailable, setStatusUnavailable] = useState(false);
	const [submissionError, setSubmissionError] = useState<string | null>(null);
	const redirectedToReportRef = useRef(false);

	useEffect(() => {
		const params = new URLSearchParams(window.location.hash.slice(1));
		const reportToken = params.get("report");
		if (window.location.hash) {
			window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
		}

		if (reportToken !== null) {
			if (!isValidReportAccessToken(reportToken)) {
				setSubmissionError("This report link is invalid or has expired.");
				return;
			}
			window.location.replace(`/thank-you#report=${encodeURIComponent(reportToken)}`);
			return;
		}

		const stored = readStoredSubmission(window.sessionStorage);
		if (!stored) {
			if (window.sessionStorage.getItem(SUBMISSION_STORAGE_KEY)) {
				window.sessionStorage.removeItem(SUBMISSION_STORAGE_KEY);
				setSubmissionError("The saved audit link is invalid. Submit the audit again to get a new link.");
			}
			return;
		}
		setSubmission(stored);
	}, []);

	useEffect(() => {
		if (!submission) return;

		const controller = new AbortController();
		setDetails(null);
		setDetailsError(null);
		setDetailsLoading(true);

		void fetchAuditAccess(submission.accessToken, controller.signal)
			.then((result) => {
				if (!controller.signal.aborted) setDetails(result);
			})
			.catch((error: unknown) => {
				if (controller.signal.aborted) return;
				if (error instanceof AuditApiError && error.code === "access_denied") {
					window.sessionStorage.removeItem(SUBMISSION_STORAGE_KEY);
					setSubmission(null);
					setSubmissionError("The saved audit link has expired. Submit the audit again to get a new link.");
					return;
				}
				setDetailsError(errorMessage(error));
			})
			.finally(() => {
				if (!controller.signal.aborted) setDetailsLoading(false);
			});

		return () => controller.abort();
	}, [submission?.accessToken]);

	useEffect(() => {
		if (!submission) return;

		const accessToken = submission.accessToken;
		const controller = new AbortController();
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let counters = { consecutiveFailures: 0, successfulPolls: 0 };

		setAuditStatus(null);
		setStatusUnavailable(false);

		async function poll() {
			const result = await readAuditStatus(accessToken, controller.signal, () => stopped);
			if (!result) return;
			if (result.accessDenied) {
				window.sessionStorage.removeItem(SUBMISSION_STORAGE_KEY);
				setSubmission(null);
				setSubmissionError("The saved audit link has expired. Submit the audit again to get a new link.");
				return;
			}

			const applied = applyAuditStatusPollResult(result, counters, false);
			counters = { consecutiveFailures: applied.consecutiveFailures, successfulPolls: applied.successfulPolls };
			if (applied.status !== undefined) setAuditStatus(applied.status);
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

	useEffect(() => {
		if (!submission || redirectedToReportRef.current || !isReportReady(auditStatus)) return;
		redirectedToReportRef.current = true;
		navigate({ to: "/thank-you" });
	}, [auditStatus, navigate, submission]);

	async function handleSubmit() {
		const key = idempotencyKey ?? createIdempotencyKey();
		setIdempotencyKey(key);
		setSubmitting(true);
		setSubmitError(null);

		try {
			const result = await submitAudit(state, key);
			storeSubmission(window.sessionStorage, result);
			redirectedToReportRef.current = false;
			setSubmission(result);
		} catch (error) {
			setSubmitError(errorMessage(error));
		} finally {
			setSubmitting(false);
		}
	}

	const missing = submission ? [] : getMissingSections(state);

	return (
		<AuditStepLayout
			currentStep={4}
			description={
				submission
					? "We're collecting answers from ChatGPT, Gemini and Google AI Mode. Your report will be emailed when it's ready."
					: "Check everything before submitting your free audit."
			}
			eyebrow={submission ? "Audit In Progress" : undefined}
			title={submission ? "We're analyzing your AI visibility." : "Review"}
		>
			{missing.length > 0 ? (
				<MissingSections sections={missing} />
			) : submission ? (
				<>
					<AuditProgress status={auditStatus} />
					{statusUnavailable ? (
						<p className="mt-3 text-sm text-danger" role="status">
							Status is temporarily unavailable. Check back shortly.
						</p>
					) : null}
					<SubmittedDetails details={details} error={detailsError} loading={detailsLoading} />
				</>
			) : (
				<>
					<ReviewSummary state={state} />
					{submitError ? (
						<p className="mt-6 text-sm text-danger" role="alert">
							{submitError}
						</p>
					) : null}
					<StepFooter backTo="/prompts" backLabel="Back to prompts">
						<SubmitButton submission={submission} submitting={submitting} onClick={handleSubmit} />
					</StepFooter>
				</>
			)}

			{submissionError ? (
				<p className="mt-6 text-sm text-danger" role="alert">
					{submissionError}
				</p>
			) : null}
		</AuditStepLayout>
	);
}
