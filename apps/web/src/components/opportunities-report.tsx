import type { ReactNode } from "react";
/**
 * ROAS AI Visibility — Opportunities Dashboard
 *
 * Redesigned using the Codebasics Opportunities layout as inspiration.
 * Preserves existing prompts, citations and competitor evidence.
 */
import { useState } from "react";
import { BrandPromptLink } from "@/components/brand-prompt-link";
import { ExportDialog } from "@/components/export-dialog";
import { exportOpportunitiesCsv, exportOpportunitiesExcel, exportOpportunitiesPdf } from "@/lib/opportunities-export";
import type { CitedPage, OpportunitiesReport as OpportunitiesReportData, ReportPrompt } from "@/server/opportunities";

const CATEGORY_META = [
	{
		key: "social",
		label: "Join community conversations",
		desc: "Participate in Reddit, YouTube and forum discussions that AI tools use as sources.",
		banner:
			"border-purple-200 bg-purple-50 text-purple-900 dark:border-purple-900 dark:bg-purple-950/30 dark:text-purple-200",
	},
	{
		key: "outreach",
		label: "Get listed on other websites",
		desc: "Earn mentions on independent review websites, directories and editorial roundups.",
		banner: "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-200",
	},
	{
		key: "creation",
		label: "Create new content",
		desc: "Publish useful guides, comparisons and resources to fill gaps in AI answers.",
		banner:
			"border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200",
	},
	{
		key: "existing-content",
		label: "Improve existing content",
		desc: "Strengthen existing content opportunities where your brand already has citation visibility.",
		banner:
			"border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200",
	},
] as const;

type Opportunity = OpportunitiesReportData["opportunities"][number];
type Tab = "prompts" | "your" | "comp";

const ROW = "block truncate rounded px-2 py-1.5 text-xs hover:bg-muted hover:text-foreground";

function BulletList({ items }: { items: string[] }) {
	return (
		<ul className="space-y-2">
			{items.map((item, index) => (
				<li key={`${index}-${item}`} className="flex gap-2 text-sm">
					<span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
					<span>{item}</span>
				</li>
			))}
		</ul>
	);
}

function PromptLink({ prompt }: { prompt: ReportPrompt }) {
	if (!prompt.promptId) {
		return <span className={`${ROW} text-muted-foreground`}>{prompt.text}</span>;
	}

	return (
		<BrandPromptLink promptId={prompt.promptId} className={ROW}>
			{prompt.text}
		</BrandPromptLink>
	);
}

function CiteLink({ page }: { page: CitedPage }) {
	return (
		<a href={page.url} target="_blank" rel="noopener noreferrer" className={ROW}>
			{page.title || page.domain}
			<span className="text-muted-foreground"> · {page.domain}</span>
		</a>
	);
}

function EvidencePanel({ children }: { children: ReactNode }) {
	return <div className="mt-2 rounded-lg border border-border bg-muted/30 p-2">{children}</div>;
}

function OpportunityCard({ o, fallbackPriority }: { o: Opportunity; fallbackPriority: number }) {
	const [open, setOpen] = useState<Tab | null>(null);

	// Older cached reports may not contain priority.
	const priority = Number.isInteger(o.priority) && o.priority >= 1 && o.priority <= 12 ? o.priority : fallbackPriority;

	const tabs: { key: Tab; label: string; count: number }[] = [
		{
			key: "prompts",
			label: "Questions",
			count: o.relatedPrompts.length,
		},
		{
			key: "your",
			label: "Your cited pages",
			count: o.yourCitations.length,
		},
		{
			key: "comp",
			label: "Competitor cited pages",
			count: o.competitorCitations.length,
		},
	];

	return (
		<article className="rounded-xl border border-border bg-card p-4 shadow-sm transition-shadow hover:shadow-md">
			<div className="flex flex-wrap items-start gap-2">
				<span className="inline-flex shrink-0 items-center rounded-md bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white dark:bg-slate-200 dark:text-slate-900">
					Priority {priority}
				</span>

				<h3 className="min-w-0 flex-1 text-sm font-semibold leading-6">{o.title}</h3>
			</div>

			<p className="mt-2 text-sm leading-relaxed text-muted-foreground">{o.why}</p>

			<div className="mt-3 flex flex-wrap gap-2 border-t border-border/60 pt-3">
				{tabs.map((tab) => (
					<button
						key={tab.key}
						type="button"
						aria-expanded={open === tab.key}
						onClick={() => setOpen(open === tab.key ? null : tab.key)}
						className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
							open === tab.key ? "border-primary/30 bg-primary/10 text-foreground" : "border-border hover:bg-muted"
						}`}
					>
						{tab.label}
						<span className="font-medium tabular-nums text-muted-foreground">({tab.count})</span>
						<span
							className={`text-muted-foreground transition-transform ${open === tab.key ? "rotate-180" : ""}`}
							aria-hidden
						>
							▾
						</span>
					</button>
				))}
			</div>

			{open !== null && (
				<EvidencePanel>
					{open === "prompts" &&
						(o.relatedPrompts.length === 0 ? (
							<p className="px-2 py-1 text-xs text-muted-foreground">
								No specific questions linked to this opportunity.
							</p>
						) : (
							<div>
								<p className="px-2 pb-1 text-xs font-medium text-muted-foreground">
									Questions this opportunity addresses
								</p>
								{o.relatedPrompts.map((prompt) => (
									<PromptLink key={prompt.text} prompt={prompt} />
								))}
							</div>
						))}

					{open === "your" &&
						(o.yourCitations.length === 0 ? (
							<p className="px-2 py-1 text-xs text-muted-foreground">
								Your website has no cited pages for these questions yet.
							</p>
						) : (
							<div>
								<p className="px-2 pb-1 text-xs font-medium text-muted-foreground">Your pages cited by AI tools</p>
								{o.yourCitations.map((page) => (
									<CiteLink key={page.url} page={page} />
								))}
							</div>
						))}

					{open === "comp" &&
						(o.competitorCitations.length === 0 ? (
							<p className="px-2 py-1 text-xs text-muted-foreground">No competitor pages cited for these questions.</p>
						) : (
							<div>
								<p className="px-2 pb-1 text-xs font-medium text-muted-foreground">
									Competitor pages cited by AI tools
								</p>
								{o.competitorCitations.map((page) => (
									<CiteLink key={page.url} page={page} />
								))}
							</div>
						))}
				</EvidencePanel>
			)}

			<div className="mt-3 rounded-md border border-border/70 bg-muted/20 px-3 py-2">
				<p className="text-[11px] font-medium text-muted-foreground">
					Proof: Open a question to see the AI responses and citations behind this opportunity.
				</p>

				{o.relatedPrompts.length > 0 && (
					<div className="mt-1">
						<PromptLink prompt={o.relatedPrompts[0]} />
					</div>
				)}
			</div>
		</article>
	);
}

export function OpportunitiesReport({ report }: { report: OpportunitiesReportData }) {
	// Preserve the backend's global priority order.
	const priorityByTitle = new Map(
		report.opportunities.map((opportunity, index) => [
			opportunity.title,
			Number.isInteger(opportunity.priority) && opportunity.priority >= 1 && opportunity.priority <= 12
				? opportunity.priority
				: index + 1,
		]),
	);

	return (
		<div className="space-y-6">
			{/* Summary */}
			{report.summary.length > 0 && (
				<section className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 dark:border-blue-900 dark:bg-blue-950/20 sm:p-5">
					<h2 className="flex items-center gap-2 text-sm font-semibold text-blue-950 dark:text-blue-200">
						<span aria-hidden>✦</span>
						Summary: what the AI answers show
					</h2>

					<div className="mt-3 text-blue-950/90 dark:text-blue-100/90">
						<BulletList items={report.summary} />
					</div>
				</section>
			)}

			{/* Opportunity categories */}
			{CATEGORY_META.map((category) => {
				const opportunities = report.opportunities
					.filter((opportunity) => opportunity.category === category.key)
					.sort((a, b) => {
						const priorityA = priorityByTitle.get(a.title) ?? Number.MAX_SAFE_INTEGER;

						const priorityB = priorityByTitle.get(b.title) ?? Number.MAX_SAFE_INTEGER;

						return priorityA - priorityB;
					});

				if (opportunities.length === 0) return null;

				return (
					<section key={category.key} className="space-y-3">
						<div className={`rounded-lg border px-4 py-3 ${category.banner}`}>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<h2 className="text-sm font-semibold">{category.label}</h2>

								<span className="rounded-full bg-white/70 px-2.5 py-1 text-xs font-medium dark:bg-black/20">
									{opportunities.length} suggestions
								</span>
							</div>

							<p className="mt-1 text-xs leading-relaxed opacity-80">{category.desc}</p>
						</div>

						<div className="space-y-3">
							{opportunities.map((opportunity) => (
								<OpportunityCard
									key={opportunity.title}
									o={opportunity}
									fallbackPriority={priorityByTitle.get(opportunity.title) ?? 1}
								/>
							))}
						</div>
					</section>
				);
			})}

			{/* Reality Check */}
			{report.risks.length > 0 && (
				<section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/20 sm:p-5">
					<h2 className="flex items-center gap-2 text-sm font-semibold text-amber-950 dark:text-amber-200">
						<span aria-hidden>⚠</span>
						Keep in mind
					</h2>

					<div className="mt-3 text-amber-950/90 dark:text-amber-100/90">
						<BulletList items={report.risks} />
					</div>
				</section>
			)}

			<p className="text-xs text-muted-foreground">
				Generated by AI from your tracked citation data. Suggestions are a starting point — apply your own judgment
				before acting.
			</p>
		</div>
	);
}
