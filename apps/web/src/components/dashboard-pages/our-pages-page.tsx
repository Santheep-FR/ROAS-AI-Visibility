import {
	IconAlertTriangle,
	IconChartBar,
	IconChevronDown,
	IconChevronRight,
	IconDownload,
	IconExternalLink,
	IconEye,
	IconInfoCircle,
	IconLink,
	IconListCheck,
	IconSparkles,
	IconX,
} from "@tabler/icons-react";
import { labelForModelFilter } from "@workspace/config/model-filter";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@workspace/ui/components/collapsible";
import { Input } from "@workspace/ui/components/input";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@workspace/ui/components/tooltip";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { ALL_MODELS_VALUE } from "@/components/filter-bar";
import { FilteredListShell } from "@/components/filtered-list-shell";
import { useBrandId } from "@/hooks/use-brand-id";
import { useBrand } from "@/hooks/use-brands";
import { useListFilters } from "@/hooks/use-list-filters";
import { useOurPageAnalysis, useOurPages, useOurPagesMatrix } from "@/hooks/use-our-pages";
import type { TrackedTarget } from "@/lib/model-filter";
import {
	type OurPageAnalysis,
	type OurPageAnswer,
	type OurPageCell,
	type OurPageMatrixRow,
	type OurPageStatus,
	shortenUrl,
} from "@/lib/our-pages-analysis";
import { exportOurPagesExcel } from "@/lib/our-pages-export";
import { countryName } from "@/lib/target-countries";

type PageAnalysis = NonNullable<ReturnType<typeof useOurPageAnalysis>["data"]>;
type MatrixData = NonNullable<ReturnType<typeof useOurPagesMatrix>["data"]>;
type OwnedPageItem = NonNullable<ReturnType<typeof useOurPages>["data"]>["items"][number];
type OwnedPagesResult = ReturnType<typeof useOurPages>;
type MatrixView = "all" | "gaps" | "named" | "limited";
type MatrixSort = "priority" | "az" | "coverage";

const STATUS_LABEL: Record<OurPageStatus, string> = {
	linked: "Linked",
	named_no_link: "Named, no link",
	not_named: "Not named",
	unknown: "Unknown",
	no_answer: "No data",
};

const STATUS_STYLE: Record<OurPageStatus, string> = {
	linked: "border-emerald-200 bg-emerald-50 text-emerald-700",
	named_no_link: "border-amber-200 bg-amber-50 text-amber-700",
	not_named: "border-border bg-muted/50 text-muted-foreground",
	unknown: "border-border bg-muted/50 text-muted-foreground",
	no_answer: "border-dashed border-border bg-muted/30 text-muted-foreground/70",
};

const STATUS_DOT: Record<OurPageStatus, string> = {
	linked: "bg-emerald-500",
	named_no_link: "bg-amber-500",
	not_named: "bg-zinc-400",
	unknown: "bg-zinc-400",
	no_answer: "bg-zinc-300",
};

const VIEW_OPTIONS: { value: MatrixView; label: string }[] = [
	{ value: "all", label: "All" },
	{ value: "gaps", label: "Gaps" },
	{ value: "named", label: "Named, no link" },
	{ value: "limited", label: "Limited coverage" },
];

function formatTimestamp(value: Date | string): string {
	return new Date(value).toLocaleString();
}

function formatDateRange(from: Date | string, to: Date | string): string {
	const options: Intl.DateTimeFormatOptions = { day: "2-digit", month: "short", year: "numeric" };
	return `${new Date(from).toLocaleDateString("en-GB", options)} to ${new Date(to).toLocaleDateString("en-GB", options)}`;
}

function compactDomain(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return url.replace(/^https?:\/\//, "").split("/")[0] || url;
	}
}

function formatPageType(value: string): string {
	if (!value) return "—";
	return value.replace(/[-_]/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function uniqueStrings(values: readonly string[]): string[] {
	return [...new Set(values)];
}

function percent(value: number, total: number): number {
	return total === 0 ? 0 : Math.round((value / total) * 100);
}

function countAnswersByModel(answers: readonly OurPageAnswer[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const answer of answers) counts.set(answer.model, (counts.get(answer.model) ?? 0) + 1);
	return counts;
}

function configuredModelsFor(targets: readonly TrackedTarget[]): string[] {
	return uniqueStrings(targets.map((target) => target.model));
}

function orderedModelsFor(analysis: MatrixData | undefined, targets: readonly TrackedTarget[]): string[] {
	if (!analysis) return [];
	const configured = configuredModelsFor(targets);
	const withData = new Set(analysis.models);
	return [
		...configured.filter((model) => withData.has(model)),
		...analysis.models.filter((model) => !configured.includes(model)),
	];
}

function filterRows(
	analysis: MatrixData | undefined,
	options: { search: string; view: MatrixView; sort: MatrixSort; modelCount: number },
): MatrixData["rows"] {
	if (!analysis) return [];
	const query = options.search.trim().toLowerCase();
	const rows = analysis.rows.filter((row) => {
		if (options.view === "gaps" && !row.isGap) return false;
		if (options.view === "named" && !analysis.models.some((model) => row.cells[model].status === "named_no_link")) {
			return false;
		}
		if (options.view === "limited" && row.answerCount >= options.modelCount) return false;
		return !query || row.question.toLowerCase().includes(query);
	});

	if (options.sort === "az") return rows.sort((a, b) => a.question.localeCompare(b.question));
	if (options.sort === "coverage") {
		return rows.sort((a, b) => a.answerCount - b.answerCount || a.question.localeCompare(b.question));
	}
	return rows;
}

function groupAnswersByQuestion(answers: readonly OurPageAnswer[]): [string, OurPageAnswer[]][] {
	const groups = new Map<string, OurPageAnswer[]>();
	for (const answer of answers) {
		const group = groups.get(answer.question) ?? [];
		group.push(answer);
		groups.set(answer.question, group);
	}
	return [...groups.entries()];
}

function exportInputFor({
	brandName,
	analysis,
	filters,
	citationFilters,
	pages,
	range,
}: {
	brandName: string;
	analysis: MatrixData;
	filters: ReturnType<typeof useListFilters>;
	citationFilters: { model?: string };
	pages: OwnedPageItem[];
	range: { from: string | null; to: string | null; days: number };
}) {
	return {
		brandName,
		analysis,
		range,
		lookback: filters.lookback,
		model: citationFilters.model,
		tags: filters.tags,
		country: filters.country,
		market: filters.market,
		ownedPages: pages.map((page) => ({
			url: page.url,
			domain: page.domain,
			title: page.title ?? null,
			pageType: page.pageType,
			count: page.count,
			promptCount: page.promptCount,
		})),
	};
}

function StatusPill({ status }: { status: OurPageStatus }) {
	return (
		<span
			className={`inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${STATUS_STYLE[status]}`}
		>
			<span className={`size-1.5 rounded-full ${STATUS_DOT[status]}`} />
			{STATUS_LABEL[status]}
		</span>
	);
}

function MiniBar({ value, total, tone }: { value: number; total: number; tone: string }) {
	return (
		<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
			<div className={`h-full rounded-full ${tone}`} style={{ width: `${percent(value, total)}%` }} />
		</div>
	);
}

function OurPagesInfo() {
	return (
		<>
			<p className="mb-2">
				Every week the tool asks each question to each AI tool and stores the answer with the links it shows. This page
				takes the latest answer for each question and AI tool in the chosen period.
			</p>
			<p>
				A link counts as an owned page when its domain is the brand website or one of its configured additional domains,
				including subdomains. “Named” means the answer text names the brand, with or without a link. The Excel file has
				the same numbers, the competitors named, and the other websites each AI tool linked to.
			</p>
		</>
	);
}

function OurPagesHeader({
	analysis,
	brandName,
	countryLabel,
}: {
	analysis: MatrixData | undefined;
	brandName: string;
	countryLabel: string;
}) {
	return (
		<header className="relative overflow-hidden rounded-xl border bg-gradient-to-br from-card via-card to-blue-50/60 px-4 py-3 shadow-sm">
			<div className="pointer-events-none absolute -right-8 -top-14 size-40 rounded-full bg-blue-100/40 blur-2xl" />
			<div className="relative space-y-1">
				<div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
					<span>{brandName}</span>
					<span>/</span>
					<span>Our Pages</span>
					<span>/</span>
					<span>{countryLabel}</span>
				</div>
				<div className="flex items-start gap-2">
					<h1 className="text-xl font-semibold tracking-tight md:text-2xl">
						{analysis
							? `${brandName} pages appear in ${analysis.summary.answersLinkingOwnedPages} of ${analysis.summary.totalAnswers} AI answers`
							: "Our Pages"}
					</h1>
					<Tooltip>
						<TooltipTrigger
							render={<IconInfoCircle className="mt-0.5 size-4 shrink-0 cursor-help text-muted-foreground" />}
						/>
						<TooltipContent className="max-w-sm text-sm font-normal">
							<OurPagesInfo />
						</TooltipContent>
					</Tooltip>
				</div>
				<p className="text-sm text-muted-foreground">
					Latest answer for each question and AI tool
					{analysis?.range ? ` · ${formatDateRange(analysis.range.from, analysis.range.to)}` : ""}. New answers arrive
					every week.
				</p>
			</div>
		</header>
	);
}

function CoverageChip({ model, count, active }: { model: string; count: number; active: boolean }) {
	return (
		<span
			className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
				active ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-border bg-muted/40 text-muted-foreground"
			}`}
			title={active ? `${count} answer${count === 1 ? "" : "s"} in this scope` : "No successful runs in this scope"}
		>
			<span className={`size-1.5 rounded-full ${active ? "bg-emerald-500" : "bg-zinc-300"}`} />
			{labelForModelFilter(model)}
			<span className="font-medium tabular-nums">{active ? count : "—"}</span>
		</span>
	);
}

function CoverageStrip({ targets, analysis }: { targets: readonly TrackedTarget[]; analysis: MatrixData }) {
	const counts = useMemo(() => countAnswersByModel(analysis.answers), [analysis.answers]);
	const items = useMemo(() => {
		const models = configuredModelsFor(targets);
		for (const model of analysis.models) if (!models.includes(model)) models.push(model);
		return models.map((model) => ({ model, count: counts.get(model) ?? 0 }));
	}, [targets, analysis.models, counts]);
	const missing = items.filter((item) => item.count === 0);

	return (
		<section className="rounded-lg border bg-card px-4 py-3 shadow-sm">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<IconSparkles className="size-4 text-primary" />
					<h2 className="text-sm font-semibold">Platform coverage</h2>
					<Badge variant="outline" className="text-[10px]">
						{items.length - missing.length} of {items.length} with data
					</Badge>
				</div>
				<p className="text-[11px] text-muted-foreground">
					Only platforms with successful answers appear as matrix columns.
				</p>
			</div>
			<div className="mt-2 flex flex-wrap gap-2">
				{items.map((item) => (
					<CoverageChip key={item.model} model={item.model} count={item.count} active={item.count > 0} />
				))}
			</div>
			{missing.length > 0 && (
				<div className="mt-2.5 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs text-amber-800">
					<IconAlertTriangle className="mt-0.5 size-3.5 shrink-0" />
					<span>
						No successful runs were recorded for {missing.map((item) => labelForModelFilter(item.model)).join(", ")} in
						this scope. These are collection gaps, not zero results, so no values are shown for them.
					</span>
				</div>
			)}
		</section>
	);
}

function SummaryCards({ analysis }: { analysis: OurPageAnalysis }) {
	const { summary } = analysis;
	const cards = [
		{
			title: "AI answers analyzed",
			value: summary.totalAnswers,
			total: summary.totalAnswers,
			hint: "Latest answer for each question and platform.",
			tone: "bg-blue-500",
			icon: IconChartBar,
			accent: false,
		},
		{
			title: "Answers linking to owned pages",
			value: summary.answersLinkingOwnedPages,
			total: summary.totalAnswers,
			hint: "Cited a page on a tracked brand domain.",
			tone: "bg-emerald-500",
			icon: IconLink,
			accent: false,
		},
		{
			title: "Brand mentions",
			value: summary.answersNamingBrand,
			total: summary.totalAnswers,
			hint: "Named with or without an owned link.",
			tone: "bg-blue-500",
			icon: IconEye,
			accent: false,
		},
		{
			title: "Questions with no owned citation",
			value: summary.questionsWithoutOwnedCitations,
			total: summary.totalQuestions,
			hint: "No platform linked to one of our pages.",
			tone: "bg-amber-500",
			icon: IconAlertTriangle,
			accent: true,
		},
	];

	return (
		<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
			{cards.map((card) => (
				<Card
					key={card.title}
					className={`gap-0 py-0 shadow-sm ${card.accent ? "border-amber-200 bg-amber-50/40" : ""}`}
				>
					<CardHeader className="px-4 pb-1 pt-3">
						<div className="flex items-start justify-between gap-2">
							<CardTitle className="text-xs font-medium text-muted-foreground">{card.title}</CardTitle>
							<card.icon className={`size-4 shrink-0 ${card.accent ? "text-amber-600" : "text-muted-foreground"}`} />
						</div>
					</CardHeader>
					<CardContent className="px-4 pb-3 pt-0">
						<div className="flex items-end justify-between gap-2">
							<div className="text-2xl font-semibold tabular-nums">
								{card.value} <span className="text-sm font-normal text-muted-foreground">of {card.total}</span>
							</div>
							<span
								className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
									card.accent ? "bg-amber-100 text-amber-800" : "bg-muted text-muted-foreground"
								}`}
							>
								{percent(card.value, card.total)}%
							</span>
						</div>
						<MiniBar value={card.value} total={card.total} tone={card.tone} />
						<p className="mt-1.5 text-[11px] text-muted-foreground">{card.hint}</p>
					</CardContent>
				</Card>
			))}
		</div>
	);
}

function MatrixControls({
	analysis,
	search,
	view,
	sort,
	onSearchChange,
	onViewChange,
	onSortChange,
	onExport,
}: {
	analysis: MatrixData;
	search: string;
	view: MatrixView;
	sort: MatrixSort;
	onSearchChange: (value: string) => void;
	onViewChange: (value: MatrixView) => void;
	onSortChange: (value: MatrixSort) => void;
	onExport: () => void;
}) {
	return (
		<div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
			<Input
				placeholder="Search questions..."
				value={search}
				onChange={(event) => onSearchChange(event.target.value)}
				className="h-8 w-[220px] text-sm"
				aria-label="Search questions"
			/>
			<div className="flex h-8 items-center rounded-md border bg-muted/40 p-0.5">
				{VIEW_OPTIONS.map((option) => (
					<button
						key={option.value}
						type="button"
						onClick={() => onViewChange(option.value)}
						className={`h-7 rounded px-2 text-[11px] font-medium transition-colors ${
							view === option.value
								? "bg-background text-foreground shadow-sm"
								: "text-muted-foreground hover:text-foreground"
						}`}
						aria-pressed={view === option.value}
					>
						{option.label}
						{option.value === "gaps" && (
							<span className="ml-1 text-[10px] tabular-nums">{analysis.summary.questionsWithoutOwnedCitations}</span>
						)}
					</button>
				))}
			</div>
			<div className="relative">
				<select
					value={sort}
					onChange={(event) => onSortChange(event.target.value as MatrixSort)}
					className="h-8 appearance-none rounded-md border bg-background pl-2.5 pr-7 text-xs text-muted-foreground"
					aria-label="Sort questions"
				>
					<option value="priority">Priority</option>
					<option value="az">Question A–Z</option>
					<option value="coverage">Least coverage</option>
				</select>
				<IconChevronDown className="pointer-events-none absolute right-2 top-2 size-3.5 text-muted-foreground" />
			</div>
			<Button variant="outline" size="sm" onClick={onExport} className="ml-auto h-8">
				<IconDownload className="mr-1.5 size-3.5" />
				Download Excel
			</Button>
		</div>
	);
}

function CellContent({ cell, selected, onSelect }: { cell: OurPageCell; selected: boolean; onSelect: () => void }) {
	return (
		<button
			type="button"
			onClick={(event) => {
				event.stopPropagation();
				onSelect();
			}}
			className={`w-full rounded-md border px-2 py-1.5 text-left transition-all hover:border-primary/40 hover:shadow-sm ${
				selected ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "border-transparent"
			}`}
			title={cell.ownedUrls[0] ?? STATUS_LABEL[cell.status]}
		>
			<StatusPill status={cell.status} />
			{cell.ownedUrls[0] && (
				<span className="mt-1 block max-w-full truncate text-[11px] text-primary hover:underline">
					{shortenUrl(cell.ownedUrls[0], 30)}
				</span>
			)}
			{cell.ownedUrls.length > 1 && (
				<span className="text-[10px] text-muted-foreground">+{cell.ownedUrls.length - 1} more</span>
			)}
		</button>
	);
}

function OwnedUrlLinks({ urls, max = 3 }: { urls: string[]; max?: number }) {
	if (urls.length === 0) return null;
	const shown = urls.slice(0, max);
	return (
		<span className="mt-1 flex flex-col gap-0.5">
			{shown.map((url) => (
				<a
					key={url}
					href={url}
					target="_blank"
					rel="noopener noreferrer"
					className="block max-w-full truncate text-xs text-primary hover:underline"
					title={url}
				>
					{shortenUrl(url)}
				</a>
			))}
			{urls.length > shown.length && (
				<span className="text-[10px] text-muted-foreground">+{urls.length - shown.length} more</span>
			)}
		</span>
	);
}

function ExpandableAnswerText({ text }: { text: string | null }) {
	const [showFull, setShowFull] = useState(false);
	const answer = text ?? "";
	const preview = answer.length > 600 ? `${answer.slice(0, 600)}…` : answer;

	return (
		<div className="space-y-1">
			<pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2.5 text-xs">
				{showFull
					? answer || "No answer text recorded for this run."
					: preview || "No answer text recorded for this run."}
			</pre>
			{answer.length > 600 && (
				<button
					type="button"
					onClick={() => setShowFull((value) => !value)}
					className="text-[11px] font-medium text-primary hover:underline"
				>
					{showFull ? "Show less" : "Show full response"}
				</button>
			)}
		</div>
	);
}

function OtherLinks({ urls }: { urls: string[] }) {
	return (
		<div className="space-y-0.5">
			<p className="text-xs font-medium">Other links</p>
			{urls.slice(0, 3).map((url) => (
				<a
					key={url}
					href={url}
					target="_blank"
					rel="noopener noreferrer"
					className="block max-w-full truncate text-xs text-muted-foreground hover:text-primary hover:underline"
					title={url}
				>
					{shortenUrl(url)}
				</a>
			))}
			{urls.length > 3 && <span className="text-xs text-muted-foreground">+{urls.length - 3} more</span>}
		</div>
	);
}

function EvidenceItem({
	model,
	question,
	cell,
	highlighted,
}: {
	model: string;
	question: string;
	cell: OurPageCell;
	highlighted: boolean;
}) {
	return (
		<div className={`space-y-2 rounded-md border p-3 ${highlighted ? "border-primary/40 bg-primary/5" : "bg-card"}`}>
			<div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
				<Badge variant="outline">{labelForModelFilter(model)}</Badge>
				{cell.provider && <Badge variant="outline">{cell.provider}</Badge>}
				<StatusPill status={cell.status} />
				{cell.createdAt && <span>Answered {formatTimestamp(cell.createdAt)}</span>}
			</div>
			<p className="text-sm font-medium">{question}</p>
			<p className="text-xs text-muted-foreground">
				Brand mentioned: {cell.brandMentioned == null ? "Not assessed" : cell.brandMentioned ? "Yes" : "No"}
			</p>
			{cell.ownedUrls.length > 0 && (
				<div className="space-y-0.5">
					<p className="text-xs font-medium">Owned-page links</p>
					<OwnedUrlLinks urls={cell.ownedUrls} />
				</div>
			)}
			{cell.otherUrls.length > 0 && <OtherLinks urls={cell.otherUrls} />}
			{cell.competitorsMentioned.length > 0 && (
				<p className="text-xs text-muted-foreground">Competitors named: {cell.competitorsMentioned.join(", ")}</p>
			)}
			<ExpandableAnswerText text={cell.answerText} />
		</div>
	);
}

function ExpandedEvidence({
	row,
	models,
	selectedModel,
}: {
	row: OurPageMatrixRow;
	models: readonly string[];
	selectedModel: string | null;
}) {
	const withAnswers = models.filter((model) => row.cells[model]?.status !== "no_answer");
	return (
		<tr className="border-b bg-muted/20">
			<td colSpan={models.length + 1} className="px-3 py-3">
				<div className="space-y-2">
					<div className="flex items-center justify-between">
						<p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Answer evidence</p>
						<span className="text-[11px] text-muted-foreground">{withAnswers.length} platform responses</span>
					</div>
					<div className="grid gap-2 lg:grid-cols-2 xl:grid-cols-3">
						{withAnswers.map((model) => (
							<EvidenceItem
								key={model}
								model={model}
								question={row.question}
								cell={row.cells[model]}
								highlighted={selectedModel === model}
							/>
						))}
					</div>
				</div>
			</td>
		</tr>
	);
}

function MatrixRow({
	row,
	models,
	expanded,
	selectedModel,
	onToggle,
	onSelectCell,
}: {
	row: OurPageMatrixRow;
	models: readonly string[];
	expanded: boolean;
	selectedModel: string | null;
	onToggle: () => void;
	onSelectCell: (model: string) => void;
}) {
	return (
		<Fragment>
			<tr
				className={`cursor-pointer border-b last:border-0 ${
					row.isGap ? "bg-blue-50/60 hover:bg-blue-100/60" : "hover:bg-muted/40"
				}`}
				onClick={onToggle}
				aria-expanded={expanded}
			>
				<td className="sticky left-0 z-10 w-[300px] min-w-[280px] bg-inherit px-3 py-2 align-top">
					<div className="flex items-start gap-1.5">
						<IconChevronRight
							className={`mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform ${
								expanded ? "rotate-90" : ""
							}`}
						/>
						<div className="min-w-0">
							<span className="block text-sm font-medium leading-snug">{row.question}</span>
							<div className="mt-1 flex flex-wrap items-center gap-1.5">
								<span className="text-[10px] text-muted-foreground">
									{row.answerCount} of {models.length} platforms
								</span>
								{row.isGap && (
									<Badge variant={row.allModelsFailed ? "destructive" : "secondary"} className="text-[10px]">
										{row.allModelsFailed ? "All models failed to link" : "Content gap"}
									</Badge>
								)}
							</div>
						</div>
					</div>
				</td>
				{models.map((model) => (
					<td key={model} className="min-w-[165px] px-2 py-2 align-top">
						<CellContent
							cell={row.cells[model]}
							selected={expanded && selectedModel === model}
							onSelect={() => onSelectCell(model)}
						/>
					</td>
				))}
			</tr>
			{expanded && <ExpandedEvidence row={row} models={models} selectedModel={selectedModel} />}
		</Fragment>
	);
}

function QuestionMatrix({
	analysis,
	rows,
	models,
	search,
	view,
	sort,
	expandedQuestion,
	selectedModel,
	onSearchChange,
	onViewChange,
	onSortChange,
	onToggleQuestion,
	onSelectCell,
	onExport,
}: {
	analysis: MatrixData;
	rows: MatrixData["rows"];
	models: readonly string[];
	search: string;
	view: MatrixView;
	sort: MatrixSort;
	expandedQuestion: string | null;
	selectedModel: string | null;
	onSearchChange: (value: string) => void;
	onViewChange: (value: MatrixView) => void;
	onSortChange: (value: MatrixSort) => void;
	onToggleQuestion: (promptId: string) => void;
	onSelectCell: (promptId: string, model: string) => void;
	onExport: () => void;
}) {
	return (
		<section className="overflow-hidden rounded-lg border bg-card shadow-sm">
			<div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
				<div>
					<h2 className="text-sm font-semibold">Question × platform matrix</h2>
					<p className="text-xs text-muted-foreground">
						Blue rows are content gaps. Select a question or cell to inspect its evidence.
					</p>
				</div>
				<Badge variant="outline" className="text-[10px]">
					{rows.length} of {analysis.summary.totalQuestions} questions
				</Badge>
			</div>
			<MatrixControls
				analysis={analysis}
				search={search}
				view={view}
				sort={sort}
				onSearchChange={onSearchChange}
				onViewChange={onViewChange}
				onSortChange={onSortChange}
				onExport={onExport}
			/>
			<div className="flex flex-wrap items-center gap-3 border-b bg-muted/20 px-4 py-1.5 text-[11px] text-muted-foreground">
				<span>Status:</span>
				{(["linked", "named_no_link", "not_named", "no_answer"] as const).map((status) => (
					<StatusPill key={status} status={status} />
				))}
			</div>
			{rows.length === 0 ? (
				<div className="py-10 text-center text-sm text-muted-foreground">No questions match the current view.</div>
			) : (
				<div className="max-h-[560px] overflow-auto [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border">
					<table className="w-full min-w-[1100px] border-collapse text-sm">
						<thead>
							<tr className="border-b text-left">
								<th className="sticky left-0 top-0 z-30 w-[300px] min-w-[280px] bg-card px-3 py-2 font-medium shadow-sm">
									Question
								</th>
								{models.map((model) => (
									<th
										key={model}
										className="sticky top-0 z-20 min-w-[165px] bg-card px-3 py-2 font-medium shadow-sm"
										title={model}
									>
										{labelForModelFilter(model)}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{rows.map((row) => (
								<MatrixRow
									key={row.promptId}
									row={row}
									models={models}
									expanded={expandedQuestion === row.promptId}
									selectedModel={selectedModel}
									onToggle={() => onToggleQuestion(row.promptId)}
									onSelectCell={(model) => onSelectCell(row.promptId, model)}
								/>
							))}
						</tbody>
					</table>
				</div>
			)}
		</section>
	);
}

interface Opportunity {
	kind: string;
	title: string;
	reason: string;
	platforms: string;
	tone: "amber" | "blue";
	competitors: string[];
}

function opportunityFor(row: OurPageMatrixRow, models: readonly string[]): Opportunity {
	const competitors = uniqueStrings(
		models.flatMap((model) => [
			...row.cells[model].otherUrls.map(compactDomain),
			...row.cells[model].competitorsMentioned,
		]),
	);
	const namedCount = models.filter((model) => row.cells[model].status === "named_no_link").length;
	const noDataCount = models.filter((model) => row.cells[model].status === "no_answer").length;
	const affected = models.length - (row.isGap ? 0 : 1);

	if (row.isGap && competitors.length > 0) {
		return {
			kind: "Competitors cited instead",
			title: "Third-party sources are taking this question",
			reason: `No platform linked an owned page${competitors.length > 0 ? `; ${competitors.slice(0, 3).join(", ")} appeared instead` : ""}.`,
			platforms: `${affected} of ${models.length} platforms`,
			tone: "amber",
			competitors: competitors.slice(0, 3),
		};
	}
	if (row.isGap && namedCount > 0) {
		return {
			kind: "Brand named, no link",
			title: "The brand is discussed without a source link",
			reason: `${namedCount} platform${namedCount === 1 ? "" : "s"} named the brand but did not link to an owned page.`,
			platforms: `${namedCount} of ${models.length} platforms`,
			tone: "amber",
			competitors,
		};
	}
	if (noDataCount > 0) {
		return {
			kind: "Limited coverage",
			title: "Not every platform returned an answer",
			reason: `${noDataCount} platform${noDataCount === 1 ? "" : "s"} had no successful answer in this scope.`,
			platforms: `${noDataCount} of ${models.length} platforms`,
			tone: "blue",
			competitors,
		};
	}
	return {
		kind: "No owned citation",
		title: "Owned pages are missing from this answer",
		reason: "At least one platform answered, but none linked to a tracked page.",
		platforms: `${affected} of ${models.length} platforms`,
		tone: "blue",
		competitors,
	};
}

function OpportunityCard({ row, opportunity }: { row: OurPageMatrixRow; opportunity: Opportunity }) {
	return (
		<div className="rounded-md border p-3">
			<div className="flex flex-wrap items-start justify-between gap-2">
				<p className="min-w-0 flex-1 text-sm font-medium">{row.question}</p>
				<Badge
					variant="outline"
					className={`text-[10px] ${
						opportunity.tone === "amber"
							? "border-amber-200 bg-amber-50 text-amber-700"
							: "border-blue-200 bg-blue-50 text-blue-700"
					}`}
				>
					{opportunity.kind}
				</Badge>
			</div>
			<p className="mt-1 text-xs text-muted-foreground">{opportunity.reason}</p>
			<div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
				<span>{opportunity.platforms} affected</span>
				{opportunity.competitors.length > 0 && (
					<span className="truncate">Instead: {opportunity.competitors.slice(0, 2).join(", ")}</span>
				)}
			</div>
		</div>
	);
}

function ContentGapsCard({ analysis }: { analysis: MatrixData }) {
	return (
		<Card className="gap-0 py-0 shadow-sm">
			<CardHeader className="flex flex-row items-center justify-between gap-2 px-4 py-2.5">
				<div>
					<CardTitle className="text-sm font-semibold">Content opportunities</CardTitle>
					<p className="text-xs text-muted-foreground">
						Questions where owned pages are missing or AI coverage is thin.
					</p>
				</div>
				<Badge variant="outline">{analysis.gaps.length}</Badge>
			</CardHeader>
			<CardContent className="px-4 pb-4 pt-0">
				{analysis.gaps.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						Every question has at least one platform linking to an owned page.
					</p>
				) : (
					<div className="grid gap-2 lg:grid-cols-2">
						{analysis.gaps.map((row) => (
							<OpportunityCard key={row.promptId} row={row} opportunity={opportunityFor(row, analysis.models)} />
						))}
					</div>
				)}
			</CardContent>
		</Card>
	);
}

function AnswerEvidenceRows({ answer, models }: { answer: MatrixData["answers"][number]; models: string[] }) {
	const [showFull, setShowFull] = useState(false);
	const answerText = answer.answerText ?? "";
	const preview = answerText.length > 600 ? `${answerText.slice(0, 600)}…` : answerText;

	return (
		<div className="space-y-2 rounded-md border p-3">
			<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
				<Badge variant="outline">{labelForModelFilter(answer.model)}</Badge>
				{answer.provider && <Badge variant="outline">{answer.provider}</Badge>}
				<span>{formatTimestamp(answer.createdAt)}</span>
			</div>
			<p className="text-sm font-medium">{answer.question}</p>
			<div className="grid gap-3 sm:grid-cols-2">
				<div className="space-y-1">
					<p className="text-xs font-medium">Owned-page links</p>
					{answer.ownedUrls.length > 0 ? (
						<OwnedUrlLinks urls={answer.ownedUrls} />
					) : (
						<p className="text-xs text-muted-foreground">None</p>
					)}
				</div>
				<div className="space-y-1">
					<p className="text-xs font-medium">All cited URLs</p>
					{answer.citations.slice(0, 5).map((citation) => (
						<a
							key={citation.id}
							href={citation.url}
							target="_blank"
							rel="noopener noreferrer"
							className="block max-w-full truncate text-xs text-muted-foreground hover:text-primary hover:underline"
							title={citation.url}
						>
							{citation.owned ? "[owned] " : ""}
							{shortenUrl(citation.url)}
						</a>
					))}
					{answer.citations.length > 5 && (
						<span className="text-xs text-muted-foreground">+{answer.citations.length - 5} more</span>
					)}
					{answer.citations.length === 0 && <p className="text-xs text-muted-foreground">No citations recorded</p>}
				</div>
			</div>
			<pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2.5 text-xs">
				{showFull
					? answerText || "No answer text recorded for this run."
					: preview || "No answer text recorded for this run."}
			</pre>
			{answerText.length > 600 && (
				<button
					type="button"
					onClick={() => setShowFull((value) => !value)}
					className="text-[11px] font-medium text-primary hover:underline"
				>
					{showFull ? "Show less" : "Show full response"}
				</button>
			)}
			<p className="text-[11px] text-muted-foreground">
				Model columns: {models.map(labelForModelFilter).join(", ") || "none"}
			</p>
		</div>
	);
}

function EvidenceQuestionGroup({
	question,
	answers,
	models,
}: {
	question: string;
	answers: MatrixData["answers"];
	models: string[];
}) {
	const [open, setOpen] = useState(false);
	const [expandedAnswer, setExpandedAnswer] = useState<string | null>(null);

	return (
		<Collapsible open={open} onOpenChange={setOpen}>
			<CollapsibleTrigger className="group flex w-full flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/50">
				<IconChevronRight className="size-3.5 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
				<span className="min-w-0 flex-1 truncate">{question}</span>
				<Badge variant="outline" className="text-[10px]">
					{answers.length} answers
				</Badge>
			</CollapsibleTrigger>
			<CollapsibleContent className="space-y-2 pt-2">
				{answers.map((answer) => (
					<div key={answer.runId} className="rounded-md border">
						<button
							type="button"
							className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
							onClick={() => setExpandedAnswer((current) => (current === answer.runId ? null : answer.runId))}
							aria-expanded={expandedAnswer === answer.runId}
						>
							<span className="min-w-0 flex-1 truncate">{labelForModelFilter(answer.model)}</span>
							<span className="text-xs text-muted-foreground">
								{answer.ownedUrls.length === 0
									? "No owned links"
									: `${answer.ownedUrls.length} owned ${answer.ownedUrls.length === 1 ? "link" : "links"}`}
							</span>
						</button>
						{expandedAnswer === answer.runId && (
							<div className="border-t p-3">
								<AnswerEvidenceRows answer={answer} models={models} />
							</div>
						)}
					</div>
				))}
			</CollapsibleContent>
		</Collapsible>
	);
}

function AnswerEvidenceCard({ answers, models }: { answers: MatrixData["answers"]; models: string[] }) {
	const [open, setOpen] = useState(false);
	const groups = useMemo(() => groupAnswersByQuestion(answers), [answers]);

	return (
		<Card className="gap-0 py-0 shadow-sm">
			<CardHeader className="flex flex-row items-center justify-between gap-2 px-4 py-2.5">
				<div>
					<CardTitle className="text-sm font-semibold">Answer evidence</CardTitle>
					<p className="text-xs text-muted-foreground">Original AI responses behind the matrix and metrics.</p>
				</div>
				<Badge variant="outline">{answers.length}</Badge>
			</CardHeader>
			<CardContent className="px-4 pb-4 pt-0">
				<Collapsible open={open} onOpenChange={setOpen}>
					<CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/50">
						<IconChevronRight className="size-3.5 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
						<span>View answer evidence</span>
						<span className="ml-auto text-xs text-muted-foreground">Collapsed by default</span>
					</CollapsibleTrigger>
					<CollapsibleContent className="space-y-2 pt-2">
						{groups.length === 0 ? (
							<p className="py-4 text-center text-sm text-muted-foreground">No answers to display.</p>
						) : (
							groups.map(([question, questionAnswers]) => (
								<EvidenceQuestionGroup key={question} question={question} answers={questionAnswers} models={models} />
							))
						)}
						{answers.length > 50 && (
							<p className="text-xs text-muted-foreground">
								Showing the 50 most recent answers. Export the Excel file for the full dataset.
							</p>
						)}
					</CollapsibleContent>
				</Collapsible>
			</CardContent>
		</Card>
	);
}

function OwnedPagesCard({
	pages,
	result,
	pageSearch,
	onPageSearchChange,
	selectedPage,
	onSelectPage,
}: {
	pages: OwnedPageItem[];
	result: OwnedPagesResult;
	pageSearch: string;
	onPageSearchChange: (value: string) => void;
	selectedPage: string | undefined;
	onSelectPage: (url: string) => void;
}) {
	const maxCount = Math.max(1, ...pages.map((page) => page.count));

	return (
		<Card className="gap-0 py-0 shadow-sm">
			<CardHeader className="flex flex-row items-center justify-between gap-2 px-4 py-2.5">
				<div>
					<CardTitle className="text-sm font-semibold">Owned Pages Cited</CardTitle>
					<p className="text-xs text-muted-foreground">Pages linked by AI answers in the selected period.</p>
				</div>
				<Badge variant="outline">{pages.length}</Badge>
			</CardHeader>
			<CardContent className="space-y-2 px-4 pb-4 pt-0">
				<Input
					placeholder="Search pages or domains..."
					value={pageSearch}
					onChange={(event) => onPageSearchChange(event.target.value)}
					className="h-8 max-w-[260px] text-sm"
					aria-label="Search owned pages"
				/>
				{result.isLoading && (
					<div className="space-y-2">
						<Skeleton className="h-8 w-full" />
						<Skeleton className="h-8 w-full" />
					</div>
				)}
				{result.error && (
					<div className="rounded-md bg-destructive/5 p-3 text-sm text-destructive">
						Failed to load owned pages. Please refresh and try again.
					</div>
				)}
				{!result.isLoading && !result.error && pages.length === 0 && (
					<div className="py-6 text-center text-sm text-muted-foreground">
						{pageSearch ? "No pages match your search." : "No owned-page citations found for the selected period."}
					</div>
				)}
				{!result.isLoading && !result.error && pages.length > 0 && (
					<div className="overflow-x-auto rounded-md border">
						<table className="w-full text-xs">
							<thead className="bg-muted/40 text-left">
								<tr className="border-b">
									<th className="px-3 py-2 font-medium">Page</th>
									<th className="px-3 py-2 font-medium">Domain</th>
									<th className="px-3 py-2 font-medium">Page Type</th>
									<th className="px-3 py-2 text-right font-medium">Citations</th>
									<th className="px-3 py-2 text-right font-medium">Questions</th>
								</tr>
							</thead>
							<tbody>
								{pages.map((page) => (
									<tr
										key={page.url}
										className={`cursor-pointer border-b last:border-0 hover:bg-muted/40 ${
											selectedPage === page.url ? "bg-muted/60" : ""
										}`}
										onClick={() => onSelectPage(page.url)}
									>
										<td className="max-w-[280px] px-3 py-2">
											<div className="flex items-center gap-2">
												<button
													type="button"
													className="min-w-0 truncate text-left text-primary hover:underline"
													title={page.url}
													onClick={(event) => {
														event.stopPropagation();
														onSelectPage(page.url);
													}}
												>
													{page.title || shortenUrl(page.url, 38)}
												</button>
												<a
													href={page.url}
													target="_blank"
													rel="noopener noreferrer"
													aria-label={`Open ${page.title || page.url} in a new tab`}
													className="shrink-0 text-muted-foreground hover:text-foreground"
													onClick={(event) => event.stopPropagation()}
												>
													<IconExternalLink className="size-3.5" />
												</a>
											</div>
										</td>
										<td className="px-3 py-2 text-muted-foreground">{page.domain}</td>
										<td className="px-3 py-2 text-muted-foreground">{formatPageType(page.pageType)}</td>
										<td className="px-3 py-2 text-right">
											<div className="font-medium tabular-nums">{page.count}</div>
											<div className="ml-auto mt-1 h-1 w-12 overflow-hidden rounded-full bg-muted">
												<div
													className="h-full rounded-full bg-emerald-500"
													style={{ width: `${(page.count / maxCount) * 100}%` }}
												/>
											</div>
										</td>
										<td className="px-3 py-2 text-right tabular-nums">{page.promptCount}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</CardContent>
		</Card>
	);
}

function PageAnalysisDetail({
	url,
	analysis,
	isLoading,
	error,
	onClose,
}: {
	url: string;
	analysis: PageAnalysis | undefined;
	isLoading: boolean;
	error: Error | null;
	onClose: () => void;
}) {
	const current = analysis?.url === url ? analysis : undefined;

	return (
		<Card className="gap-0 py-0 shadow-sm">
			<CardHeader className="flex flex-row items-center justify-between gap-4 px-4 py-3">
				<div className="min-w-0 space-y-0.5">
					<CardTitle className="text-base">Page Analysis</CardTitle>
					<p className="truncate text-xs text-muted-foreground" title={url}>
						{url}
					</p>
				</div>
				<Button variant="ghost" size="icon" onClick={onClose} aria-label="Close page analysis">
					<IconX className="size-4" />
				</Button>
			</CardHeader>
			<CardContent className="space-y-4 px-4 pb-4 pt-0">
				{isLoading && (
					<div className="space-y-3">
						<div className="grid gap-2 sm:grid-cols-3">
							<Skeleton className="h-14 w-full" />
							<Skeleton className="h-14 w-full" />
							<Skeleton className="h-14 w-full" />
						</div>
						<Skeleton className="h-32 w-full" />
					</div>
				)}
				{error && (
					<div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
						Failed to load page analysis. Please try again.
					</div>
				)}
				{!isLoading && !error && !current && (
					<div className="py-6 text-center text-sm text-muted-foreground">No analysis is available for this page.</div>
				)}
				{!isLoading && !error && current && (
					<>
						<div className="grid gap-2 sm:grid-cols-3">
							<div className="rounded-md border px-3 py-2">
								<p className="text-[11px] uppercase tracking-wide text-muted-foreground">Citations</p>
								<p className="text-lg font-semibold tabular-nums">{current.totalCitations}</p>
							</div>
							<div className="rounded-md border px-3 py-2">
								<p className="text-[11px] uppercase tracking-wide text-muted-foreground">Questions</p>
								<p className="text-lg font-semibold tabular-nums">{current.totalQuestions}</p>
							</div>
							<div className="rounded-md border px-3 py-2">
								<p className="text-[11px] uppercase tracking-wide text-muted-foreground">Models Citing</p>
								<p className="text-lg font-semibold tabular-nums">{current.models.length}</p>
							</div>
						</div>
						<div className="space-y-2">
							<div className="flex items-center justify-between">
								<h3 className="text-sm font-medium">Question Evidence</h3>
								<span className="text-xs text-muted-foreground">{current.evidence.length} items</span>
							</div>
							{current.evidence.length === 0 ? (
								<p className="text-sm text-muted-foreground">No citation evidence for the selected filters.</p>
							) : (
								<div className="space-y-2">
									{current.evidence.slice(0, 20).map((item) => (
										<Collapsible key={item.citationId}>
											<CollapsibleTrigger className="group flex w-full flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/50">
												<IconChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
												<span className="min-w-0 flex-1 truncate">{item.question}</span>
												<Badge variant="outline">{labelForModelFilter(item.model)}</Badge>
												<span className="text-xs text-muted-foreground">#{item.citationIndex + 1}</span>
											</CollapsibleTrigger>
											<CollapsibleContent className="rounded-b-md border border-t-0 px-3 py-2">
												<a
													href={item.url}
													target="_blank"
													rel="noopener noreferrer"
													className="block truncate text-xs text-primary hover:underline"
													title={item.title ?? item.url}
												>
													{item.title || item.url}
												</a>
												<pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2 text-xs">
													{item.responseText ?? "No response text recorded for this citation."}
												</pre>
											</CollapsibleContent>
										</Collapsible>
									))}
								</div>
							)}
						</div>
					</>
				)}
			</CardContent>
		</Card>
	);
}

function HowWeKnow() {
	return (
		<Collapsible>
			<CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-lg border bg-muted/30 px-4 py-2.5 text-left text-sm hover:bg-muted/50">
				<IconChevronRight className="size-3.5 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
				<span className="font-medium">How we know this</span>
				<span className="ml-auto text-xs text-muted-foreground">Method and definitions</span>
			</CollapsibleTrigger>
			<CollapsibleContent className="rounded-b-lg border border-t-0 bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
				<OurPagesInfo />
			</CollapsibleContent>
		</Collapsible>
	);
}

function LoadingState(): ReactNode {
	return (
		<Card className="gap-0 py-0 shadow-sm">
			<CardContent className="space-y-3 px-4 py-5">
				<Skeleton className="h-20 w-full" />
				<Skeleton className="h-10 w-full" />
				<Skeleton className="h-64 w-full" />
			</CardContent>
		</Card>
	);
}

function ErrorState(): ReactNode {
	return (
		<Card className="gap-0 py-0 shadow-sm">
			<CardContent className="px-4 py-5">
				<div className="rounded-md bg-destructive/5 p-3 text-sm text-destructive">
					Failed to load the question analysis. Please refresh and try again.
				</div>
			</CardContent>
		</Card>
	);
}

export function OurPagesPage() {
	const brandId = useBrandId();
	const filters = useListFilters();
	const { data: brand } = useBrand(brandId);
	const [questionSearch, setQuestionSearch] = useState("");
	const [matrixView, setMatrixView] = useState<MatrixView>("all");
	const [matrixSort, setMatrixSort] = useState<MatrixSort>("priority");
	const [expandedQuestion, setExpandedQuestion] = useState<string | null>(null);
	const [selectedModel, setSelectedModel] = useState<string | null>(null);
	const [selectedPage, setSelectedPage] = useState<string | undefined>();
	const [pageSearch, setPageSearch] = useState("");

	const citationFilters = useMemo(
		() => ({
			lookback: filters.lookback,
			tags: filters.tags.length > 0 ? filters.tags : undefined,
			model: filters.model === ALL_MODELS_VALUE ? undefined : filters.model,
		}),
		[filters.lookback, filters.tags, filters.model],
	);

	const matrix = useOurPagesMatrix(brandId, citationFilters);
	const analysis = matrix.data;
	const targets = brand?.trackedTargets ?? [];
	const pageResult = useOurPages(brandId, citationFilters, {
		search: pageSearch,
		pageType: "all",
		page: 0,
		pageSize: 50,
	});
	const pageAnalysis = useOurPageAnalysis(brandId, selectedPage, citationFilters);

	const pages = pageResult.data?.items ?? [];
	const brandName = brand?.name ?? "Brand";
	const countryLabel = filters.market ?? (filters.country ? countryName(filters.country) : "All countries");
	const models = useMemo(() => orderedModelsFor(analysis, targets), [analysis, targets]);
	const rows = useMemo(
		() =>
			filterRows(analysis, { search: questionSearch, view: matrixView, sort: matrixSort, modelCount: models.length }),
		[analysis, questionSearch, matrixView, matrixSort, models.length],
	);
	const visibleAnswers = useMemo(() => {
		if (!analysis) return [];
		const query = questionSearch.trim().toLowerCase();
		return query
			? analysis.answers.filter((answer) => answer.question.toLowerCase().includes(query)).slice(0, 50)
			: analysis.answers.slice(0, 50);
	}, [analysis, questionSearch]);

	const handleExport = () => {
		if (!analysis) return;
		void exportOurPagesExcel(
			exportInputFor({
				brandName,
				analysis,
				filters,
				citationFilters,
				pages,
				range: analysis.range
					? { from: String(analysis.range.from), to: String(analysis.range.to), days: analysis.range.days }
					: { from: null, to: null, days: 30 },
			}),
		);
	};

	return (
		<div className="space-y-4">
			<OurPagesHeader analysis={analysis} brandName={brandName} countryLabel={countryLabel} />
			<FilteredListShell
				filters={filters}
				availableTags={analysis?.availableTags ?? []}
				trackedTargets={targets}
				showModelSelector
				isLoading={matrix.isLoading}
				loadingState={<LoadingState />}
				isError={Boolean(matrix.error)}
				errorState={<ErrorState />}
				totalCount={analysis?.summary.totalAnswers}
				noMatchesTitle="No answers match the selected filters."
				noMatchesDescription="Try a wider date range or clear the filters."
				emptyState={
					<Card className="gap-0 py-0 shadow-sm">
						<CardContent className="py-10 text-center text-sm text-muted-foreground">
							No AI answers are available for the selected period.
						</CardContent>
					</Card>
				}
			>
				{analysis && (
					<div className="space-y-4">
						<SummaryCards analysis={analysis} />
						<CoverageStrip targets={targets} analysis={analysis} />
						<QuestionMatrix
							analysis={analysis}
							rows={rows}
							models={models}
							search={questionSearch}
							view={matrixView}
							sort={matrixSort}
							expandedQuestion={expandedQuestion}
							selectedModel={selectedModel}
							onSearchChange={setQuestionSearch}
							onViewChange={setMatrixView}
							onSortChange={setMatrixSort}
							onToggleQuestion={(promptId) => {
								setSelectedModel(null);
								setExpandedQuestion((current) => (current === promptId ? null : promptId));
							}}
							onSelectCell={(promptId, model) => {
								setSelectedModel(model);
								setExpandedQuestion(promptId);
							}}
							onExport={handleExport}
						/>
						<ContentGapsCard analysis={analysis} />
						<AnswerEvidenceCard answers={visibleAnswers} models={models} />
						<OwnedPagesCard
							pages={pages}
							result={pageResult}
							pageSearch={pageSearch}
							onPageSearchChange={setPageSearch}
							selectedPage={selectedPage}
							onSelectPage={setSelectedPage}
						/>
						{selectedPage && (
							<PageAnalysisDetail
								url={selectedPage}
								analysis={pageAnalysis.data}
								isLoading={pageAnalysis.isLoading}
								error={pageAnalysis.error}
								onClose={() => setSelectedPage(undefined)}
							/>
						)}
						<HowWeKnow />
					</div>
				)}
			</FilteredListShell>
		</div>
	);
}
