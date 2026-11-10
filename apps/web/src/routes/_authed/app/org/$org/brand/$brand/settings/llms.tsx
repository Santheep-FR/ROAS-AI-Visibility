/**
 * Which platforms a brand is tracked against, grouped by what each group tells
 * you: a scraped engine shows what a visitor sees, an ungrounded API call shows
 * what a model already believes, and a grounded one shows what it finds and
 * cites. Grounded calls cost roughly ten times an ungrounded one, so in cloud
 * they are metered per prompt instead of picked per brand.
 *
 * Picks are buffered and saved together from the bar at the bottom, matching the
 * prompts editor. The server functions hold the real limits; this page only
 * renders them.
 */

import { IconArrowUpRight } from "@tabler/icons-react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { getModelMeta } from "@workspace/config/models";
import { PREMIUM_MODELS, PREMIUM_RUNS_PER_DAY, premiumModelLabel } from "@workspace/config/plans";
import { ModelIcon } from "@workspace/ui/brand/model-icon";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { cn } from "@workspace/ui/lib/utils";
import { type ReactNode, useState } from "react";
import { PlatformList, PlatformPicker } from "@/components/platform-picker";
import { UnsavedChangesBar } from "@/components/unsaved-changes-bar";
import { useBrandId } from "@/hooks/use-brand-id";
import { useBrandParams, useOrganizationParams } from "@/hooks/use-route-params";
import { groupPlatformOptions, type PlatformGroup, platformGroupCopy } from "@/lib/platform-groups";
import { pageHead } from "@/lib/route-head";
import { useWriteErrorMessage } from "@/lib/write-errors";
import {
	getModelPickerStateFn,
	type ModelPickerState,
	type PlatformOption,
	updateEnabledModelsFn,
} from "@/server/platform-picks";
import { getPremiumPoolFn, type PremiumPool } from "@/server/premium-tracking";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/settings/llms")({
	staticData: { crumb: "LLMs" },
	loader: async ({ context }): Promise<{ picker: ModelPickerState; premium: PremiumPool }> => {
		const [picker, premium] = await Promise.all([
			getModelPickerStateFn({ data: { brandId: context.brandId } }),
			getPremiumPoolFn({ data: { brandId: context.brandId } }),
		]);
		return { picker, premium };
	},
	head: pageHead({ description: "Choose which AI models this brand is tracked against." }),
	component: LlmsSettingsPage,
});

function LlmsSettingsPage() {
	const { picker, premium } = Route.useLoaderData();

	return (
		<div className="max-w-6xl space-y-8">
			<div>
				<h1 className="text-3xl font-bold">LLMs</h1>
				<p className="text-muted-foreground">
					Your prompts are evaluated against these AI models to track how your brand appears across different types of
					AI search.
				</p>
			</div>

			{picker.editable ? <PlatformGroups picker={picker} /> : <TrackedPlatforms picker={picker} />}

			{premium.available && <PremiumApiPool premium={premium} />}
		</div>
	);
}

function NoPlatformsCard() {
	return (
		<Card>
			<CardHeader>
				<CardTitle>Tracked platforms</CardTitle>
			</CardHeader>
			<CardContent>
				<p className="text-sm text-muted-foreground">This brand is not tracked on any platform yet.</p>
			</CardContent>
		</Card>
	);
}

/** The tiers with no checkboxes, for when there is nothing to decide. */
function TrackedPlatforms({ picker }: { picker: ModelPickerState }) {
	const tracked = new Set(picker.enabledModels);
	const groups = groupPlatformOptions(picker.available.filter((option) => tracked.has(option.model)));

	return (
		<div className="space-y-4">
			{groups.length === 0 ? (
				<NoPlatformsCard />
			) : (
				<PlatformTierCard
					groups={groups}
					renderGroup={(group) => <PlatformList options={customerPlatforms(group.options)} />}
				/>
			)}
			{picker.upgradeOptions.length > 0 && <UpgradePanel options={picker.upgradeOptions} />}
		</div>
	);
}

function PlatformTierCard({
	groups,
	renderGroup,
}: {
	groups: PlatformGroup[];
	renderGroup: (group: PlatformGroup) => ReactNode;
}) {
	return (
		<Card className="gap-0 py-0">
			{groups.map((group, index) => (
				<div key={group.id} className={cn("flex flex-col gap-6 py-6", index > 0 && "border-t")}>
					<CardHeader>
						<CardTitle>{group.title}</CardTitle>
						<CardDescription>{group.description}</CardDescription>
					</CardHeader>
					<CardContent>{renderGroup(group)}</CardContent>
				</div>
			))}
		</Card>
	);
}

function PlatformGroups({ picker }: { picker: ModelPickerState }) {
	const brandId = useBrandId();
	const router = useRouter();
	const writeError = useWriteErrorMessage();

	const stored = new Set(picker.enabledModels);
	const [selected, setSelected] = useState<Set<string>>(stored);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const groups = groupPlatformOptions(customerPlatforms(picker.available));
	const limit = picker.planLimits?.platformPicks ?? null;
	const overLimit = limit !== null && selected.size > limit;
	const isDirty = selected.size !== stored.size || [...selected].some((m) => !stored.has(m));

	const save = async () => {
		setSaving(true);
		setError(null);
		try {
			await updateEnabledModelsFn({ data: { brandId, models: [...selected] } });
			await router.invalidate();
		} catch (err) {
			setError(writeError(err, "Could not save platform picks"));
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="space-y-4">
			{limit !== null && (
				<div className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-4 py-3">
					<p className="text-sm text-muted-foreground">
						Your plan tracks up to {limit} platform{limit === 1 ? "" : "s"} for this brand, in any combination below.
						Changes apply from the next sampling cycle.
					</p>
					<Badge variant={overLimit ? "destructive" : "secondary"}>
						{selected.size} / {limit} picks
					</Badge>
				</div>
			)}

			<PlatformTierCard
				groups={groups}
				renderGroup={(group) => (
					<PlatformPicker
						options={group.options}
						selected={selected}
						onSelectedChange={setSelected}
						limit={limit}
						disabled={saving}
					/>
				)}
			/>

			{picker.upgradeOptions.length > 0 && <UpgradePanel options={picker.upgradeOptions} />}

			{selected.size === 0 && (
				<Alert variant="destructive">
					<AlertDescription>Pick at least one platform — a brand with none is not tracked.</AlertDescription>
				</Alert>
			)}
			{overLimit && (
				<Alert variant="destructive">
					<AlertDescription>
						That is {selected.size - (limit ?? 0)} more than your plan allows. Clear some, or upgrade.
					</AlertDescription>
				</Alert>
			)}

			<UnsavedChangesBar
				isDirty={isDirty && selected.size > 0 && !overLimit}
				isSaving={saving}
				summary={summarizeSelection(selected.size)}
				error={error}
				onSave={save}
				onDiscard={() => {
					setSelected(stored);
					setError(null);
				}}
			/>
		</div>
	);
}

/** What the bar says: how many platforms the next save would keep. */
function summarizeSelection(count: number): string {
	return `${count} platform${count === 1 ? "" : "s"} selected`;
}

/** The customer page names platforms, not the vendor behind them or what a run costs. */
function customerPlatforms(options: PlatformOption[]): PlatformOption[] {
	return options.map(({ model, webSearch, access }) => ({ model, webSearch, access }));
}

/**
 * What a higher plan would add, in the same tiers as the cards above. A single
 * wrapped sentence of platform names was unreadable once a plan was missing more
 * than a couple, so each name is its own chip and each tier its own row.
 */
function UpgradePanel({ options }: { options: ModelPickerState["upgradeOptions"] }) {
	const organizationParams = useOrganizationParams();
	return (
		<div className="space-y-3 rounded-md border border-dashed p-4">
			<p className="text-sm font-medium">Upgrade to track more platforms</p>
			<div className="space-y-2.5">
				{groupPlatformOptions(options).map((group) => (
					<div key={group.id} className="space-y-1.5">
						<p className="text-xs text-muted-foreground">{group.title}</p>
						<div className="flex flex-wrap gap-1.5">
							{group.options.map((option) => (
								<span
									key={option.model}
									className="flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs text-muted-foreground"
								>
									<ModelIcon iconId={getModelMeta(option.model).iconId} className="size-3.5" />
									{getModelMeta(option.model).label}
								</span>
							))}
						</div>
					</div>
				))}
			</div>
			<Link
				to="/app/org/$org/settings/billing"
				params={organizationParams}
				className={buttonVariants({ variant: "outline", size: "sm" })}
			>
				Compare plans
				<IconArrowUpRight className="h-4 w-4" />
			</Link>
		</div>
	);
}

/**
 * The premium group in cloud: a grounded call is an allowance rather than a pick,
 * so this card reports the pool and points at the two places that change it —
 * billing for how many slots, the prompts editor for which prompts and models
 * spend them.
 */
function PremiumApiPool({ premium }: { premium: PremiumPool }) {
	const brandParams = useBrandParams();
	const organizationParams = useOrganizationParams();
	const copy = platformGroupCopy("premium");
	const remaining = Math.max(0, premium.total - premium.assigned);

	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center justify-between gap-3">
					<span>{copy.title}</span>
					<Badge variant={remaining === 0 ? "destructive" : "secondary"}>
						{premium.assigned} / {premium.total} pairings
					</Badge>
				</CardTitle>
				<CardDescription>{copy.description}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="space-y-2">
					{PREMIUM_MODELS.map((model) => (
						<div key={model} className="flex items-center gap-3 rounded-md border p-3">
							<ModelIcon iconId={getModelMeta(model).iconId} className="size-5" />
							<span className="flex-1 text-sm font-medium">{premiumModelLabel(model)}</span>
							<span className="font-mono text-[10px] text-muted-foreground tabular-nums">
								{PREMIUM_RUNS_PER_DAY}×/day
							</span>
						</div>
					))}
				</div>

				<p className="text-sm text-muted-foreground">
					{remaining > 0
						? `${remaining} of ${premium.total} pairings still available, shared across every brand in this organization. A prompt spends one for each model you track it on.`
						: `All ${premium.total} pairings are in use. Free one up or buy more to add another.`}
				</p>

				<div className="flex flex-wrap gap-2">
					<Link
						to="/app/org/$org/brand/$brand/settings/prompts"
						params={brandParams}
						className={buttonVariants({ variant: "outline", size: "sm" })}
					>
						Choose prompts
					</Link>
					<Link
						to="/app/org/$org/settings/billing"
						params={organizationParams}
						className={buttonVariants({ variant: "ghost", size: "sm" })}
					>
						Change how many
						<IconArrowUpRight className="h-4 w-4" />
					</Link>
				</div>
			</CardContent>
		</Card>
	);
}
