import type { AuditStatusResponse } from "../lib/audit-api";

type PlatformCounts = {
	total: number;
	succeeded: number;
	failed: number;
};

type PlatformEntry = {
	id: string;
	label: string;
	counts: PlatformCounts | null;
};

type JourneyState = "queued" | "processing" | "completed" | "partial" | "failed";

type PlatformState = "waiting" | "active" | "done" | "partial" | "unavailable";

const PLATFORM_LABELS: Record<string, string> = {
	chatgpt: "ChatGPT",
	gemini: "Gemini",
	"google-ai-mode": "Google AI Mode",
};

const PLATFORM_ORDER = ["chatgpt", "gemini", "google-ai-mode"];

const QUEUED_STATUSES = new Set([
	"draft",
	"pending",
	"queued",
	"pending_payment",
	"payment_failed",
	"processing_payment",
]);

const FAILED_STATUSES = new Set(["failed", "execution_failed", "cancelled"]);

function formatLabel(value: string): string {
	return value.replace(/[_-]+/g, " ").replace(/\b[a-z]/g, (character) => character.toUpperCase());
}

function platformLabel(id: string): string {
	return PLATFORM_LABELS[id] ?? formatLabel(id);
}

function platformCounts(value: unknown): PlatformCounts | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;

	const { total, succeeded, failed } = value as Record<string, unknown>;
	if (
		typeof total !== "number" ||
		!Number.isFinite(total) ||
		typeof succeeded !== "number" ||
		!Number.isFinite(succeeded) ||
		typeof failed !== "number" ||
		!Number.isFinite(failed)
	) {
		return null;
	}

	return { total: Math.max(0, total), succeeded: Math.max(0, succeeded), failed: Math.max(0, failed) };
}

function safeFailureReason(value: string | null | undefined): string | null {
	if (!value) return null;

	const line = value
		.split(/\r?\n/)
		.map((entry) => entry.trim())
		.find((entry) => entry.length > 0 && !/^at\s+/i.test(entry));
	if (!line) return null;

	return line
		.replace(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s"']+/gi, "[Database URL]")
		.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^/\s"']+:[^@\s"']+@[^\s"']+/gi, "[URL]")
		.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[Token]")
		.replace(
			/(\b(?:access[_-]?token|api[_-]?key|token|secret|password|credential)s?\b\s*[:=]\s*)([^\s,;]+)/gi,
			"$1[Redacted]",
		)
		.slice(0, 300);
}

export function journeyState(status: AuditStatusResponse | null): JourneyState {
	if (!status) return "queued";
	if (FAILED_STATUSES.has(status.status)) return "failed";
	if (status.status === "completed") return status.progress?.coverage === "partial" ? "partial" : "completed";
	if (QUEUED_STATUSES.has(status.status)) return "queued";
	return "processing";
}

function processingCopy(stage: string | undefined): string {
	const value = (stage ?? "").toLowerCase();
	if (value.includes("report") || value.includes("complet") || value.includes("final")) {
		return "We're assembling your report and preparing it for download.";
	}
	if (value.includes("analy") || value.includes("import") || value.includes("scor") || value.includes("settle")) {
		return "We're reviewing every answer for brand and competitor mentions.";
	}
	if (value.includes("deleg") || value.includes("init") || value.includes("queue") || value.includes("reattach")) {
		return "We're getting your prompts ready for all three AI platforms.";
	}
	return "We're collecting answers from ChatGPT, Gemini and Google AI Mode.";
}

function headlineFor(state: JourneyState, reportReady: boolean): { title: string; copy: string } {
	switch (state) {
		case "queued":
			return {
				title: "Your audit is queued.",
				copy: "We're preparing your prompts for all three AI platforms. This page updates as soon as the audit starts.",
			};
		case "completed":
			return reportReady
				? {
						title: "Your report is ready.",
						copy: "Every platform answered. We're sending your report to your inbox now.",
					}
				: {
						title: "Finalizing your report.",
						copy: "All answers are in. We're preparing your report and emailing it as soon as it's ready.",
					};
		case "partial":
			return {
				title: "Your report is ready.",
				copy: "A few responses could not be collected, so some findings rely on partial data. Your report is on its way.",
			};
		case "failed":
			return {
				title: "We couldn't complete this audit.",
				copy: "No report was generated and no email was sent. Please submit a new audit or contact us for help.",
			};
		default:
			return { title: "Collecting responses.", copy: "" };
	}
}

function platformState(counts: PlatformCounts | null, state: JourneyState): PlatformState {
	if (state === "failed") return "unavailable";
	if (!counts) return state === "queued" ? "waiting" : "active";
	const processed = counts.succeeded + counts.failed;
	if (counts.total > 0 && processed >= counts.total) return counts.failed > 0 ? "partial" : "done";
	return state === "queued" ? "waiting" : "active";
}

function platformMeta(counts: PlatformCounts | null, state: PlatformState): string {
	if (state === "waiting") return "Waiting to start";
	if (state === "unavailable") return "Unavailable";
	if (!counts) return "In progress";
	const processed = counts.succeeded + counts.failed;
	if (state === "done") return `${counts.succeeded} of ${counts.total} responses`;
	if (state === "partial") return `${counts.succeeded} of ${counts.total} responses · ${counts.failed} unavailable`;
	return processed > 0 ? `${processed} of ${counts.total} responses` : "In progress";
}

function platformStateLabel(state: PlatformState): string {
	switch (state) {
		case "waiting":
			return "Waiting";
		case "active":
			return "In Progress";
		case "done":
			return "Complete";
		case "partial":
			return "Partial";
		default:
			return "Unavailable";
	}
}

function platformFillWidth(counts: PlatformCounts | null): number {
	if (!counts || counts.total === 0) return 0;
	const processed = counts.succeeded + counts.failed;
	return Math.max(0, Math.min(100, Math.round((processed / counts.total) * 100)));
}

export function overallPercent(
	status: AuditStatusResponse | null,
	state: JourneyState,
	processed: number,
	totalResponses: number,
): number {
	if (state === "completed" || state === "partial") return 100;
	if (!status?.progress) return 0;
	if (totalResponses > 0 && processed > 0) {
		return Math.min(99, Math.round((processed / totalResponses) * 100));
	}
	const external = status.progress.platformProgressJson?.externalProgress;
	if (typeof external === "number" && Number.isFinite(external)) {
		return Math.max(0, Math.min(99, Math.round(external)));
	}
	const totalPrompts = Math.max(0, status.progress.totalPrompts);
	if (totalPrompts > 0) {
		return Math.max(0, Math.min(99, Math.round((status.progress.completedPrompts / totalPrompts) * 100)));
	}
	return 0;
}

export function platformEntriesFor(
	status: AuditStatusResponse | null,
	progress: AuditStatusResponse["progress"],
): PlatformEntry[] {
	const available = new Set<string>([
		...(status?.platforms ?? []),
		...Object.keys(progress?.platformProgressJson ?? {}),
	]);
	const known = PLATFORM_ORDER.filter((id) => available.size === 0 || available.has(id));
	const extras = [...available].filter((id) => !PLATFORM_ORDER.includes(id) && id !== "externalProgress").sort();
	return [...known, ...extras].map((id) => ({
		id,
		label: platformLabel(id),
		counts: platformCounts(progress?.platformProgressJson?.[id]),
	}));
}

export function totalsFor(entries: PlatformEntry[]): { processed: number; total: number; failed: number } {
	return entries.reduce(
		(accumulator, entry) => ({
			processed: accumulator.processed + (entry.counts ? entry.counts.succeeded + entry.counts.failed : 0),
			total: accumulator.total + (entry.counts?.total ?? 0),
			failed: accumulator.failed + (entry.counts?.failed ?? 0),
		}),
		{ processed: 0, total: 0, failed: 0 },
	);
}

function statusPillLabel(state: JourneyState, reportReady: boolean): string {
	switch (state) {
		case "queued":
			return "Queued";
		case "processing":
			return "In Progress";
		case "completed":
			return reportReady ? "Report Ready" : "Finalizing";
		case "partial":
			return "Report Ready";
		default:
			return "Needs Attention";
	}
}

function ProgressMeter({
	percent,
	processed,
	total,
	failed,
	state,
}: {
	percent: number;
	processed: number;
	total: number;
	failed: number;
	state: JourneyState;
}) {
	const countsVisible = total > 0 && (processed > 0 || state === "completed" || state === "partial");

	return (
		<div className="audit-live-meter">
			<div className="audit-live-meter-head">
				<span>Audit progress</span>
				<span className="audit-live-percent">{percent}%</span>
			</div>
			<div
				aria-label="Audit completion"
				aria-valuemax={100}
				aria-valuemin={0}
				aria-valuenow={percent}
				className="audit-live-track"
				role="progressbar"
			>
				<div className="audit-live-fill" style={{ width: `${percent}%` }} />
			</div>
			{countsVisible ? (
				<p className="audit-live-count">
					{processed} of {total} responses processed{failed > 0 ? ` · ${failed} unavailable` : ""}
				</p>
			) : state === "queued" ? (
				<p className="audit-live-count">Waiting for the first responses.</p>
			) : (
				<p className="audit-live-count">Collecting responses…</p>
			)}
		</div>
	);
}

function PlatformList({ entries, state }: { entries: PlatformEntry[]; state: JourneyState }) {
	return (
		<ul className="audit-live-platforms">
			{entries.map((entry) => {
				const platform = platformState(entry.counts, state);
				const fill = platformFillWidth(entry.counts);
				return (
					<li className="audit-live-platform" data-state={platform} key={entry.id}>
						<div className="audit-live-platform-head">
							<span className="audit-live-platform-name">
								<span aria-hidden="true" className="audit-live-dot" />
								{entry.label}
							</span>
							<span className="audit-live-platform-state">{platformStateLabel(platform)}</span>
						</div>
						<p className="audit-live-platform-meta">{platformMeta(entry.counts, platform)}</p>
						<div aria-hidden="true" className="audit-live-platform-bar" data-progress={fill === 0 ? "empty" : "known"}>
							<div className="audit-live-platform-fill" style={{ width: `${fill}%` }} />
						</div>
					</li>
				);
			})}
		</ul>
	);
}

export function AuditProgress({ status }: { status: AuditStatusResponse | null }) {
	const progress = status?.progress ?? null;
	const state = journeyState(status);
	const reportReady = status !== null && state === "completed" && status.report.ready && !status.execution.deferred;
	const entries = platformEntriesFor(status, progress);
	const totals = totalsFor(entries);
	const percent = overallPercent(status, state, totals.processed, totals.total);
	const failureReason = state === "failed" ? safeFailureReason(progress?.failureReason) : null;
	const headline = headlineFor(state, reportReady);
	const copy = state === "processing" ? processingCopy(progress?.stage) : headline.copy;
	const email = status?.brand.contactEmailMasked || "your email address";
	const emailCopy =
		status?.email.status === "sent"
			? `Your report was emailed to ${email}.`
			: `We'll email your report to ${email} as soon as it's ready.`;

	return (
		<section
			aria-label="Live audit progress"
			className="audit-live"
			data-active={state === "processing"}
			data-state={state}
		>
			<div className="audit-live-top">
				<span className="audit-live-pill">{statusPillLabel(state, reportReady)}</span>
				<span className="audit-live-pill-note">
					{totals.total > 0 ? `${totals.total} responses expected` : "Three AI platforms"}
				</span>
			</div>

			<h2 aria-live="polite" className="audit-live-title">
				{headline.title}
			</h2>
			<p className="audit-live-copy">{copy}</p>

			<ProgressMeter
				failed={totals.failed}
				percent={percent}
				processed={totals.processed}
				state={state}
				total={totals.total}
			/>
			<PlatformList entries={entries} state={state} />

			{state === "failed" && failureReason ? (
				<p className="audit-live-reason">
					<span>What happened:</span> {failureReason}
				</p>
			) : null}

			{state === "failed" ? null : <p className="audit-live-email">{emailCopy}</p>}
		</section>
	);
}
