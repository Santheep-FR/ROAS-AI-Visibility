import {
	IconAlertTriangle,
	IconCircleCheck,
	IconCopy,
	IconDots,
	IconPlus,
	IconSearch,
	IconUserShare,
	IconX,
} from "@tabler/icons-react";
import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router";
import { orgLinkParams } from "@workspace/lib/app-urls";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card } from "@workspace/ui/components/card";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@workspace/ui/components/input-group";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@workspace/ui/components/tooltip";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import {
	AddClientDialog,
	BrandsDialog,
	ExpiryDialog,
	IssuedLinkDialog,
	type IssuedLinkNotice,
	RegenerateDialog,
	RevokeDialog,
} from "@/components/clients/client-dialogs";
import { formatDate } from "@/components/clients/format";
import { DemoModeAlert } from "@/components/demo-mode-alert";
import { useDeploymentFeatures } from "@/hooks/use-deployment-features";
import { useIsTruncated } from "@/hooks/use-is-truncated";
import { useOrganization } from "@/hooks/use-organizations";
import type { ShareLinkStatus } from "@/lib/share/status";
import type { ClientLinkSummary, ClientsPageData } from "@/server/clients";

interface Notice {
	kind: "success" | "error";
	message: string;
}

const STATUS_BADGES: Record<ShareLinkStatus, { label: string; className: string }> = {
	active: { label: "Active", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
	expired: { label: "Expired", className: "border-yellow-200 bg-yellow-50 text-yellow-800" },
	revoked: { label: "Revoked", className: "border-red-200 bg-red-50 text-red-700" },
};

export function ClientsPage({ data }: { data: ClientsPageData }) {
	const { organization, canManage: isAdmin, clients, brands } = data;
	const readOnly = useDeploymentFeatures()?.readOnly ?? false;
	const canManage = isAdmin && !readOnly;
	const linkParams = orgLinkParams(useOrganization());
	const router = useRouter();

	const [search, setSearch] = useState("");
	const [notice, setNotice] = useState<Notice | null>(null);
	const [adding, setAdding] = useState(false);
	/** Held only while its dialog is open: the raw link is never kept anywhere else. */
	const [issued, setIssued] = useState<IssuedLinkNotice | null>(null);
	const [revokeTarget, setRevokeTarget] = useState<ClientLinkSummary | null>(null);
	const [regenerateTarget, setRegenerateTarget] = useState<ClientLinkSummary | null>(null);
	const [expiryTarget, setExpiryTarget] = useState<ClientLinkSummary | null>(null);
	const [brandsTarget, setBrandsTarget] = useState<ClientLinkSummary | null>(null);

	const brandNames = new Map(brands.map((brand) => [brand.id, brand.name]));
	const query = search.trim().toLowerCase();
	const visible = query
		? clients.filter(
				(client) =>
					client.name.toLowerCase().includes(query) ||
					client.brandIds.some((id) => brandNames.get(id)?.toLowerCase().includes(query)),
			)
		: clients;

	async function refreshWith(next: Notice) {
		setNotice(next);
		await router.invalidate();
	}

	return (
		<div className="max-w-6xl space-y-8">
			<header className="space-y-1">
				<h1 className="text-3xl font-bold">Clients</h1>
				<p className="max-w-2xl text-muted-foreground">
					Give a client read-only access to selected brands through a secure link. Clients don't need an account.
				</p>
			</header>

			<DemoModeAlert>Client links can't be changed in demo mode.</DemoModeAlert>

			{!isAdmin && !readOnly && (
				<Alert className="border-yellow-200 bg-yellow-50 text-yellow-800">
					<IconAlertTriangle />
					<AlertTitle>Limited Access</AlertTitle>
					<AlertDescription className="text-yellow-700">Only organization admins can manage clients.</AlertDescription>
				</Alert>
			)}

			{notice && <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />}

			{isAdmin && (
				<section className="space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<InputGroup className="max-w-sm">
							<InputGroupAddon>
								<IconSearch className="size-4" />
							</InputGroupAddon>
							<InputGroupInput
								type="search"
								aria-label="Search clients"
								placeholder="Search clients or brands…"
								value={search}
								onChange={(event) => setSearch(event.target.value)}
							/>
						</InputGroup>
						{canManage && (
							<Button type="button" size="sm" disabled={brands.length === 0} onClick={() => setAdding(true)}>
								<IconPlus className="size-4" />
								Add Client
							</Button>
						)}
					</div>

					{clients.length === 0 ? (
						<EmptyClients
							canManage={canManage}
							readOnly={readOnly}
							hasBrands={brands.length > 0}
							brandsLink={
								<Link to="/app/org/$org/settings/brands" params={linkParams} className="underline underline-offset-4">
									Add a brand
								</Link>
							}
							onAdd={() => setAdding(true)}
						/>
					) : visible.length === 0 ? (
						<div className="rounded-md border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
							No clients match “{search.trim()}”.
						</div>
					) : (
						<ClientTable
							clients={visible}
							brandNames={brandNames}
							actions={
								canManage
									? {
											onEditBrands: setBrandsTarget,
											onUpdateExpiry: setExpiryTarget,
											onRegenerate: setRegenerateTarget,
											onRevoke: setRevokeTarget,
										}
									: undefined
							}
						/>
					)}

					{clients.length > 0 && (
						<p className="text-sm text-muted-foreground">
							Share links are shown only once. Copy Link regenerates the secret after you confirm, because the raw token
							is never stored.
						</p>
					)}
				</section>
			)}

			<AddClientDialog
				open={adding}
				organizationId={organization.id}
				brands={brands}
				onClose={() => setAdding(false)}
				onIssued={(clientName, link) => {
					setAdding(false);
					setNotice(null);
					setIssued({ clientName, link, regenerated: false });
					void router.invalidate();
				}}
			/>

			<IssuedLinkDialog notice={issued} onClose={() => setIssued(null)} />

			<RevokeDialog
				client={revokeTarget}
				organizationId={organization.id}
				onClose={() => setRevokeTarget(null)}
				onRevoked={(client) => {
					setRevokeTarget(null);
					void refreshWith({ kind: "success", message: `Revoked the link for ${client.name}.` });
				}}
			/>

			<RegenerateDialog
				client={regenerateTarget}
				organizationId={organization.id}
				onClose={() => setRegenerateTarget(null)}
				onRegenerated={(client, link) => {
					setRegenerateTarget(null);
					setNotice(null);
					setIssued({ clientName: client.name, link, regenerated: true });
					void router.invalidate();
				}}
			/>

			<ExpiryDialog
				client={expiryTarget}
				organizationId={organization.id}
				onClose={() => setExpiryTarget(null)}
				onUpdated={(client, expiresAt) => {
					setExpiryTarget(null);
					void refreshWith({
						kind: "success",
						message: expiresAt
							? `${client.name}'s link now expires ${formatDate(expiresAt)}.`
							: `${client.name}'s link no longer expires.`,
					});
				}}
			/>

			<BrandsDialog
				client={brandsTarget}
				organizationId={organization.id}
				brands={brands}
				onClose={() => setBrandsTarget(null)}
				onUpdated={(client) => {
					setBrandsTarget(null);
					void refreshWith({ kind: "success", message: `Updated the brands for ${client.name}.` });
				}}
			/>
		</div>
	);
}

function NoticeBanner({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
	const success = notice.kind === "success";
	return (
		<Alert
			role={success ? "status" : "alert"}
			variant={success ? "default" : "destructive"}
			className={cn("pr-12", success && "border-emerald-500/40 bg-emerald-50/60 text-emerald-700")}
		>
			{success ? <IconCircleCheck /> : <IconAlertTriangle />}
			<AlertDescription className={cn(success && "text-emerald-700")}>{notice.message}</AlertDescription>
			<Button
				type="button"
				variant="ghost"
				size="icon"
				className="absolute top-1.5 right-1.5 size-7"
				onClick={onDismiss}
			>
				<IconX className="size-4" />
				<span className="sr-only">Dismiss</span>
			</Button>
		</Alert>
	);
}

interface RowActions {
	onEditBrands: (client: ClientLinkSummary) => void;
	onUpdateExpiry: (client: ClientLinkSummary) => void;
	onRegenerate: (client: ClientLinkSummary) => void;
	onRevoke: (client: ClientLinkSummary) => void;
}

function ClientTable({
	clients,
	brandNames,
	actions,
}: {
	clients: ClientLinkSummary[];
	brandNames: Map<string, string>;
	actions?: RowActions;
}) {
	return (
		<Card className="gap-0 overflow-hidden py-0">
			<Table className="min-w-[64rem] table-fixed [&_td]:px-4 [&_th]:px-4">
				<TableHeader>
					<TableRow className="hover:bg-transparent">
						<TableHead className="w-[16%]">Client</TableHead>
						<TableHead className="w-[18%]">Brands</TableHead>
						<TableHead className="w-[10%]">Link Status</TableHead>
						<TableHead className="w-[14%]">Share Link</TableHead>
						<TableHead className="w-[11%]">Created</TableHead>
						<TableHead className="w-[11%]">Expires</TableHead>
						<TableHead className="w-[12%]">Last Accessed</TableHead>
						<TableHead className="w-[8%] text-right">
							<span className="sr-only">Actions</span>
						</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{clients.map((client) => (
						<TableRow key={client.id} className={cn(client.status !== "active" && "text-muted-foreground")}>
							<TableCell className={cn("truncate font-medium", client.status === "active" && "text-foreground")}>
								{client.name}
							</TableCell>
							<TableCell>
								<BrandsCell names={client.brandIds.map((id) => brandNames.get(id) ?? id)} />
							</TableCell>
							<TableCell>
								<StatusBadge status={client.status} />
							</TableCell>
							<TableCell>
								{actions ? (
									<ShareLinkCell client={client} onRegenerate={actions.onRegenerate} />
								) : (
									<span className="text-muted-foreground">—</span>
								)}
							</TableCell>
							<TableCell className="whitespace-nowrap">{formatDate(client.createdAt)}</TableCell>
							<TableCell className="whitespace-nowrap">{formatDate(client.expiresAt, "Never")}</TableCell>
							<TableCell className="whitespace-nowrap">{formatDate(client.lastUsedAt, "Never")}</TableCell>
							<TableCell className="text-right">{actions && <RowMenu client={client} actions={actions} />}</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</Card>
	);
}

function StatusBadge({ status }: { status: ShareLinkStatus }) {
	const { label, className } = STATUS_BADGES[status];
	return (
		<Badge variant="outline" className={className}>
			{label}
		</Badge>
	);
}

/**
 * Raw tokens are never listed: Copy Link / Regenerate & Copy open the existing
 * regenerate confirmation, then the one-time issued-link dialog.
 */
function ShareLinkCell({
	client,
	onRegenerate,
}: {
	client: ClientLinkSummary;
	onRegenerate: (client: ClientLinkSummary) => void;
}) {
	const active = client.status === "active";
	return (
		<Button
			type="button"
			variant="outline"
			size="sm"
			className="h-8"
			onClick={() => onRegenerate(client)}
		>
			<IconCopy className="size-3.5" />
			{active ? "Copy Link" : "Regenerate & Copy"}
		</Button>
	);
}

function BrandsCell({ names }: { names: string[] }) {
	const { ref, truncated } = useIsTruncated<HTMLSpanElement>();
	if (names.length === 0) return <span className="text-yellow-700">No brands assigned</span>;
	const label = [...names].sort((a, b) => a.localeCompare(b)).join(", ");

	return (
		<Tooltip disabled={!truncated}>
			<TooltipTrigger render={<span ref={ref} className="block truncate" />}>{label}</TooltipTrigger>
			<TooltipContent className="max-w-xs">{label}</TooltipContent>
		</Tooltip>
	);
}

function RowMenu({ client, actions }: { client: ClientLinkSummary; actions: RowActions }) {
	const active = client.status === "active";
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button type="button" variant="ghost" size="icon" className="text-muted-foreground">
						<IconDots className="size-4" />
						<span className="sr-only">Actions for {client.name}</span>
					</Button>
				}
			/>
			<DropdownMenuContent align="end">
				<DropdownMenuItem onClick={() => actions.onEditBrands(client)}>Edit Brands</DropdownMenuItem>
				<DropdownMenuItem disabled={!active} onClick={() => actions.onUpdateExpiry(client)}>
					Update Expiration
				</DropdownMenuItem>
				<DropdownMenuItem onClick={() => actions.onRegenerate(client)}>Regenerate Link</DropdownMenuItem>
				{active && (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem variant="destructive" onClick={() => actions.onRevoke(client)}>
							Revoke Link
						</DropdownMenuItem>
					</>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function EmptyClients({
	canManage,
	readOnly,
	hasBrands,
	brandsLink,
	onAdd,
}: {
	canManage: boolean;
	readOnly: boolean;
	hasBrands: boolean;
	brandsLink: React.ReactNode;
	onAdd: () => void;
}) {
	return (
		<div className="flex flex-col items-center gap-3 rounded-md border border-dashed px-6 py-12 text-center">
			<span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
				<IconUserShare className="size-5" />
			</span>
			<div className="space-y-1">
				<p className="font-medium">No clients yet</p>
				<p className="max-w-sm text-sm text-muted-foreground">
					{readOnly
						? "Client links can't be created in demo mode."
						: hasBrands
							? "Add a client to share a read-only dashboard with them."
							: "Clients are given access to brands. Create a brand first."}
				</p>
			</div>
			{canManage && hasBrands && (
				<Button type="button" onClick={onAdd}>
					<IconPlus className="size-4" />
					Add Your First Client
				</Button>
			)}
			{canManage && !hasBrands && <p className="text-sm">{brandsLink}</p>}
		</div>
	);
}

export function ClientsPageSkeleton() {
	return (
		<div className="max-w-6xl space-y-8" aria-busy="true">
			<header className="space-y-2">
				<Skeleton className="h-9 w-40" />
				<Skeleton className="h-5 w-96 max-w-full" />
			</header>
			<div className="space-y-3">
				<div className="flex items-center justify-between gap-3">
					<Skeleton className="h-9 w-full max-w-sm" />
					<Skeleton className="h-8 w-28" />
				</div>
				<Card className="gap-0 overflow-hidden py-0">
					{Array.from({ length: 4 }, (_, row) => (
						<div key={row} className="flex items-center gap-4 border-b px-4 py-4 last:border-b-0">
							<Skeleton className="h-5 w-1/4" />
							<Skeleton className="h-5 w-1/4" />
							<Skeleton className="h-5 w-16" />
							<Skeleton className="h-5 w-20" />
						</div>
					))}
				</Card>
			</div>
		</div>
	);
}

export function ClientsLoadError({ error }: ErrorComponentProps) {
	const router = useRouter();
	return (
		<div className="max-w-6xl space-y-8">
			<header className="space-y-1">
				<h1 className="text-3xl font-bold">Clients</h1>
			</header>
			<Alert variant="destructive">
				<IconAlertTriangle />
				<AlertTitle>Couldn't Load Clients</AlertTitle>
				<AlertDescription>
					{(error instanceof Error && error.message) || "Something went wrong. Try again."}
				</AlertDescription>
			</Alert>
			<Button type="button" variant="outline" onClick={() => void router.invalidate()}>
				Try Again
			</Button>
		</div>
	);
}
