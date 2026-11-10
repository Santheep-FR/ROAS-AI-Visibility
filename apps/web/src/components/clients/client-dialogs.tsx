import { IconAlertTriangle, IconCheck, IconCopy } from "@tabler/icons-react";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Spinner } from "@workspace/ui/components/spinner";
import { type ReactNode, useRef, useState } from "react";
import { BrandPicker } from "@/components/clients/brand-picker";
import { ExpiryField } from "@/components/clients/expiry-field";
import { formatDate } from "@/components/clients/format";
import {
	CLIENT_NAME_MAX_LENGTH,
	type ClientFormErrors,
	checkExpiry,
	DEFAULT_EXPIRY_CHOICE,
	type ExpiryChoice,
	validateClientForm,
} from "@/lib/share/client-form";
import {
	type ClientLinkSummary,
	createClientLinkFn,
	type IssuedClientLink,
	regenerateClientLinkFn,
	revokeClientLinkFn,
	setClientBrandsFn,
	updateClientLinkExpiryFn,
} from "@/server/clients";

type Brand = { id: string; name: string };

/** A request in flight and the message it ended with, so every dialog disables and reports the same way. */
function useSubmit() {
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function run(action: () => Promise<void>) {
		setError(null);
		setPending(true);
		try {
			await action();
		} catch (err) {
			setError(err instanceof Error && err.message ? err.message : "Something went wrong. Try again.");
		} finally {
			setPending(false);
		}
	}

	return { pending, error, run };
}

function ErrorAlert({ message }: { message: string | null }) {
	if (!message) return null;
	return (
		<Alert variant="destructive">
			<IconAlertTriangle />
			<AlertDescription>{message}</AlertDescription>
		</Alert>
	);
}

function SubmitButton({
	pending,
	pendingLabel,
	children,
	variant,
}: {
	pending: boolean;
	pendingLabel: string;
	children: ReactNode;
	variant?: "destructive";
}) {
	return (
		<Button type="submit" variant={variant} disabled={pending}>
			{pending && <Spinner />}
			{pending ? pendingLabel : children}
		</Button>
	);
}

/** Closing mid-request would leave the outcome unseen, so it waits for the request. */
function guardedClose(pending: boolean, onClose: () => void) {
	return (open: boolean) => {
		if (!open && !pending) onClose();
	};
}

export function AddClientDialog({
	open,
	organizationId,
	brands,
	onClose,
	onIssued,
}: {
	open: boolean;
	organizationId: string;
	brands: Brand[];
	onClose: () => void;
	onIssued: (clientName: string, link: IssuedClientLink) => void;
}) {
	return (
		<Dialog open={open} onOpenChange={(next) => !next && onClose()}>
			<DialogContent className="flex max-h-[85vh] flex-col gap-4 sm:max-w-xl">
				<DialogHeader className="shrink-0">
					<DialogTitle>Add Client</DialogTitle>
					<DialogDescription>
						Give a client read-only access to the brands you choose. They open a link; no account or sign-in is needed.
					</DialogDescription>
				</DialogHeader>
				<AddClientForm organizationId={organizationId} brands={brands} onCancel={onClose} onIssued={onIssued} />
			</DialogContent>
		</Dialog>
	);
}

function AddClientForm({
	organizationId,
	brands,
	onCancel,
	onIssued,
}: {
	organizationId: string;
	brands: Brand[];
	onCancel: () => void;
	onIssued: (clientName: string, link: IssuedClientLink) => void;
}) {
	const [name, setName] = useState("");
	const [brandIds, setBrandIds] = useState<string[]>([]);
	const [expiryChoice, setExpiryChoice] = useState<ExpiryChoice>(DEFAULT_EXPIRY_CHOICE);
	const [customDate, setCustomDate] = useState("");
	const [errors, setErrors] = useState<ClientFormErrors>({});
	const { pending, error, run } = useSubmit();

	function handleSubmit(event: React.FormEvent) {
		event.preventDefault();
		const checked = validateClientForm({ name, brandIds, expiryChoice, customDate });
		if (!checked.ok) {
			setErrors(checked.errors);
			return;
		}
		setErrors({});
		void run(async () => {
			const link = await createClientLinkFn({ data: { organizationId, ...checked.data } });
			onIssued(checked.data.name, link);
		});
	}

	return (
		<form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col gap-4">
			<div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-1">
				<ErrorAlert message={error} />

				<div className="space-y-2">
					<Label htmlFor="client-name">Client Name</Label>
					<Input
						id="client-name"
						autoComplete="off"
						placeholder="Acme Corporation"
						maxLength={CLIENT_NAME_MAX_LENGTH + 20}
						value={name}
						disabled={pending}
						aria-invalid={errors.name ? true : undefined}
						onChange={(event) => setName(event.target.value)}
					/>
					{errors.name && (
						<p role="alert" className="text-sm text-destructive">
							{errors.name}
						</p>
					)}
				</div>

				<BrandPicker
					id="client-brands"
					brands={brands}
					selected={brandIds}
					onSelected={setBrandIds}
					error={errors.brands}
				/>

				<ExpiryField
					idPrefix="client"
					choice={expiryChoice}
					customDate={customDate}
					onChoice={setExpiryChoice}
					onCustomDate={setCustomDate}
					error={errors.expiry}
					disabled={pending}
				/>
			</div>

			<DialogFooter className="shrink-0 items-center border-t pt-4">
				<Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
					Cancel
				</Button>
				<SubmitButton pending={pending} pendingLabel="Creating…">
					Create Client
				</SubmitButton>
			</DialogFooter>
		</form>
	);
}

export interface IssuedLinkNotice {
	clientName: string;
	link: IssuedClientLink;
	regenerated: boolean;
}

/** The only place the secret is shown. It lives in this component's props and nowhere else, and is gone when the dialog closes. */
export function IssuedLinkDialog({ notice, onClose }: { notice: IssuedLinkNotice | null; onClose: () => void }) {
	return (
		<Dialog open={notice !== null} onOpenChange={(next) => !next && onClose()} disablePointerDismissal>
			<DialogContent className="sm:max-w-xl">
				{notice && <IssuedLinkBody notice={notice} onClose={onClose} />}
			</DialogContent>
		</Dialog>
	);
}

type CopyState = "idle" | "copied" | "failed";

function IssuedLinkBody({ notice, onClose }: { notice: IssuedLinkNotice; onClose: () => void }) {
	const { clientName, link, regenerated } = notice;
	const [copy, setCopy] = useState<CopyState>("idle");
	const input = useRef<HTMLInputElement>(null);

	async function copyLink() {
		try {
			if (!navigator.clipboard) throw new Error("Clipboard unavailable");
			await navigator.clipboard.writeText(link.shareUrl);
			setCopy("copied");
		} catch {
			// Insecure origins and denied permissions have no clipboard; leave the link selected to copy by hand.
			setCopy("failed");
			input.current?.focus();
			input.current?.select();
		}
	}

	return (
		<>
			<DialogHeader>
				<DialogTitle>{regenerated ? "New Share Link Generated" : "Share Link Created"}</DialogTitle>
				<DialogDescription>
					{regenerated
						? `The previous link for ${clientName} no longer works.`
						: `${clientName} can now open their dashboard with this link.`}
				</DialogDescription>
			</DialogHeader>

			<Alert className="border-yellow-200 bg-yellow-50 text-yellow-800">
				<IconAlertTriangle />
				<AlertTitle>Copy This Link Now</AlertTitle>
				<AlertDescription className="text-yellow-700">
					It is shown only once. For security it can't be shown again; if it is lost, regenerate the link.
				</AlertDescription>
			</Alert>

			<div className="space-y-2">
				<Label htmlFor="issued-share-link">Share Link</Label>
				<div className="flex gap-2">
					<Input
						id="issued-share-link"
						ref={input}
						readOnly
						autoComplete="off"
						spellCheck={false}
						value={link.shareUrl}
						className="font-mono text-xs"
						onFocus={(event) => event.currentTarget.select()}
					/>
					<Button type="button" variant="outline" onClick={copyLink}>
						{copy === "copied" ? <IconCheck className="size-4" /> : <IconCopy className="size-4" />}
						{copy === "copied" ? "Copied" : "Copy Link"}
					</Button>
				</div>
				<p aria-live="polite" className="min-h-5 text-sm text-muted-foreground">
					{copy === "copied" && "Link copied to your clipboard."}
					{copy === "failed" && "Couldn't copy automatically. The link is selected: copy it with your keyboard."}
				</p>
				<p className="text-sm text-muted-foreground">
					{link.expiresAt ? `Expires ${formatDate(link.expiresAt)}.` : "Never expires."} Anyone with this link can view{" "}
					{clientName}'s dashboard, so share it only with them.
				</p>
			</div>

			<DialogFooter>
				<Button type="button" onClick={onClose}>
					Done
				</Button>
			</DialogFooter>
		</>
	);
}

export function RevokeDialog({
	client,
	organizationId,
	onClose,
	onRevoked,
}: {
	client: ClientLinkSummary | null;
	organizationId: string;
	onClose: () => void;
	onRevoked: (client: ClientLinkSummary) => void;
}) {
	const { pending, error, run } = useSubmit();

	return (
		<Dialog open={client !== null} onOpenChange={guardedClose(pending, onClose)}>
			<DialogContent>
				{client && (
					<form
						className="contents"
						onSubmit={(event) => {
							event.preventDefault();
							void run(async () => {
								await revokeClientLinkFn({ data: { organizationId, clientId: client.id } });
								onRevoked(client);
							});
						}}
					>
						<DialogHeader>
							<DialogTitle>Revoke Link for {client.name}?</DialogTitle>
							<DialogDescription>
								The link stops working immediately and can't be restored. You can give {client.name} access again by
								regenerating the link, which issues a new one.
							</DialogDescription>
						</DialogHeader>
						<ErrorAlert message={error} />
						<DialogFooter>
							<Button type="button" variant="outline" disabled={pending} onClick={onClose}>
								Cancel
							</Button>
							<SubmitButton pending={pending} pendingLabel="Revoking…" variant="destructive">
								Revoke Link
							</SubmitButton>
						</DialogFooter>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}

export function RegenerateDialog({
	client,
	organizationId,
	onClose,
	onRegenerated,
}: {
	client: ClientLinkSummary | null;
	organizationId: string;
	onClose: () => void;
	onRegenerated: (client: ClientLinkSummary, link: IssuedClientLink) => void;
}) {
	const [choice, setChoice] = useState<ExpiryChoice>(DEFAULT_EXPIRY_CHOICE);
	const [customDate, setCustomDate] = useState("");
	const [expiryError, setExpiryError] = useState<string | undefined>();
	const { pending, error, run } = useSubmit();

	function close() {
		setChoice(DEFAULT_EXPIRY_CHOICE);
		setCustomDate("");
		setExpiryError(undefined);
		onClose();
	}

	return (
		<Dialog open={client !== null} onOpenChange={guardedClose(pending, close)}>
			<DialogContent>
				{client && (
					<form
						className="contents"
						noValidate
						onSubmit={(event) => {
							event.preventDefault();
							const checked = checkExpiry(choice, customDate);
							if (!checked.ok) {
								setExpiryError(checked.error);
								return;
							}
							setExpiryError(undefined);
							void run(async () => {
								const link = await regenerateClientLinkFn({
									data: { organizationId, clientId: client.id, expiry: checked.expiry },
								});
								onRegenerated(client, link);
								setChoice(DEFAULT_EXPIRY_CHOICE);
								setCustomDate("");
							});
						}}
					>
						<DialogHeader>
							<DialogTitle>Regenerate Link for {client.name}?</DialogTitle>
							<DialogDescription>
								This issues a brand-new link and immediately disables the current one, so anyone using the old link
								loses access. You will need to send the new link to {client.name}.
							</DialogDescription>
						</DialogHeader>
						<ErrorAlert message={error} />
						<ExpiryField
							idPrefix="regenerate"
							choice={choice}
							customDate={customDate}
							onChoice={setChoice}
							onCustomDate={setCustomDate}
							error={expiryError}
							disabled={pending}
						/>
						<DialogFooter>
							<Button type="button" variant="outline" disabled={pending} onClick={close}>
								Cancel
							</Button>
							<SubmitButton pending={pending} pendingLabel="Regenerating…">
								Regenerate Link
							</SubmitButton>
						</DialogFooter>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}

export function ExpiryDialog({
	client,
	organizationId,
	onClose,
	onUpdated,
}: {
	client: ClientLinkSummary | null;
	organizationId: string;
	onClose: () => void;
	onUpdated: (client: ClientLinkSummary, expiresAt: string | null) => void;
}) {
	const [choice, setChoice] = useState<ExpiryChoice>(DEFAULT_EXPIRY_CHOICE);
	const [customDate, setCustomDate] = useState("");
	const [expiryError, setExpiryError] = useState<string | undefined>();
	const { pending, error, run } = useSubmit();

	function close() {
		setChoice(DEFAULT_EXPIRY_CHOICE);
		setCustomDate("");
		setExpiryError(undefined);
		onClose();
	}

	return (
		<Dialog open={client !== null} onOpenChange={guardedClose(pending, close)}>
			<DialogContent>
				{client && (
					<form
						className="contents"
						noValidate
						onSubmit={(event) => {
							event.preventDefault();
							const checked = checkExpiry(choice, customDate);
							if (!checked.ok) {
								setExpiryError(checked.error);
								return;
							}
							setExpiryError(undefined);
							void run(async () => {
								const { expiresAt } = await updateClientLinkExpiryFn({
									data: { organizationId, clientId: client.id, expiry: checked.expiry },
								});
								onUpdated(client, expiresAt);
								setChoice(DEFAULT_EXPIRY_CHOICE);
								setCustomDate("");
							});
						}}
					>
						<DialogHeader>
							<DialogTitle>Update Expiration for {client.name}</DialogTitle>
							<DialogDescription>
								{client.expiresAt ? `Currently expires ${formatDate(client.expiresAt)}.` : "Currently never expires."}{" "}
								The new period counts from today and the link itself stays the same.
							</DialogDescription>
						</DialogHeader>
						<ErrorAlert message={error} />
						<ExpiryField
							idPrefix="update"
							choice={choice}
							customDate={customDate}
							onChoice={setChoice}
							onCustomDate={setCustomDate}
							error={expiryError}
							disabled={pending}
						/>
						<DialogFooter>
							<Button type="button" variant="outline" disabled={pending} onClick={close}>
								Cancel
							</Button>
							<SubmitButton pending={pending} pendingLabel="Saving…">
								Save Expiration
							</SubmitButton>
						</DialogFooter>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}

export function BrandsDialog({
	client,
	organizationId,
	brands,
	onClose,
	onUpdated,
}: {
	client: ClientLinkSummary | null;
	organizationId: string;
	brands: Brand[];
	onClose: () => void;
	onUpdated: (client: ClientLinkSummary) => void;
}) {
	return (
		<Dialog open={client !== null} onOpenChange={(next) => !next && onClose()}>
			<DialogContent className="sm:max-w-xl">
				{client && (
					<BrandsForm
						client={client}
						organizationId={organizationId}
						brands={brands}
						onClose={onClose}
						onUpdated={onUpdated}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function BrandsForm({
	client,
	organizationId,
	brands,
	onClose,
	onUpdated,
}: {
	client: ClientLinkSummary;
	organizationId: string;
	brands: Brand[];
	onClose: () => void;
	onUpdated: (client: ClientLinkSummary) => void;
}) {
	const known = new Set(brands.map((brand) => brand.id));
	const [brandIds, setBrandIds] = useState(() => client.brandIds.filter((id) => known.has(id)));
	const [brandError, setBrandError] = useState<string | undefined>();
	const { pending, error, run } = useSubmit();

	return (
		<form
			className="contents"
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				if (brandIds.length === 0) {
					setBrandError("Choose at least one brand");
					return;
				}
				setBrandError(undefined);
				void run(async () => {
					await setClientBrandsFn({ data: { organizationId, clientId: client.id, brandIds } });
					onUpdated(client);
				});
			}}
		>
			<DialogHeader>
				<DialogTitle>Edit Brands for {client.name}</DialogTitle>
				<DialogDescription>
					The client sees only these brands. Changes apply the next time they load the dashboard.
				</DialogDescription>
			</DialogHeader>
			<ErrorAlert message={error} />
			<BrandPicker
				id="edit-client-brands"
				brands={brands}
				selected={brandIds}
				onSelected={setBrandIds}
				error={brandError}
			/>
			<DialogFooter>
				<Button type="button" variant="outline" disabled={pending} onClick={onClose}>
					Cancel
				</Button>
				<SubmitButton pending={pending} pendingLabel="Saving…">
					Save Brands
				</SubmitButton>
			</DialogFooter>
		</form>
	);
}
