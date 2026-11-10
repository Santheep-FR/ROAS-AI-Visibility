import { IconAlertTriangle, IconClock, IconLock, IconMoodEmpty } from "@tabler/icons-react";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import type { ComponentType, ReactNode } from "react";
import { Logo } from "@/components/logo";

function PortalMessage({
	icon: Icon,
	title,
	children,
	action,
	framed = true,
}: {
	icon: ComponentType<{ className?: string }>;
	title: string;
	children: ReactNode;
	action?: ReactNode;
	framed?: boolean;
}) {
	return (
		<div
			className={
				framed
					? "flex min-h-svh flex-col items-center justify-center gap-6 p-6 text-center"
					: "flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center"
			}
		>
			{framed && <Logo />}
			<div className="flex max-w-md flex-col items-center gap-3">
				<div className="rounded-full bg-muted p-4">
					<Icon className="size-8 text-muted-foreground" />
				</div>
				<h1 className="text-2xl font-bold">{title}</h1>
				<p className="text-balance text-muted-foreground">{children}</p>
				{action}
			</div>
		</div>
	);
}

/** The same screen for a link that never existed, one that expired and one that was revoked, so none of them can be told apart. */
export function AccessDenied({ rateLimited = false }: { rateLimited?: boolean }) {
	if (rateLimited) {
		return (
			<PortalMessage icon={IconClock} title="Too Many Attempts">
				Please wait a few minutes before trying your link again.
			</PortalMessage>
		);
	}
	return (
		<PortalMessage icon={IconLock} title="Access Unavailable">
			This link is not valid or is no longer active. Please ask the person who shared it with you for a new link.
		</PortalMessage>
	);
}

export function NoAssignedBrands() {
	return (
		<PortalMessage icon={IconMoodEmpty} title="Nothing to Show Yet">
			No brands are available on this link. Please contact the person who shared it with you.
		</PortalMessage>
	);
}

/** Inside the shell, for a brand that has not produced results yet. */
export function NoDashboardData() {
	return (
		<PortalMessage icon={IconClock} title="No Data Yet" framed={false}>
			Results for this brand will appear here once its first evaluations have finished. Please check back soon.
		</PortalMessage>
	);
}

export function PortalError({ onRetry }: { onRetry: () => void }) {
	return (
		<PortalMessage
			icon={IconAlertTriangle}
			title="Something Went Wrong"
			action={
				<Button variant="outline" onClick={onRetry}>
					Try Again
				</Button>
			}
		>
			We couldn't load the dashboard right now. Please try again in a moment.
		</PortalMessage>
	);
}

export function PortalSkeleton() {
	return (
		<div className="flex min-h-svh flex-col gap-6 p-6" aria-busy="true" aria-label="Loading">
			<Skeleton className="h-8 w-48" />
			<div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
				{[0, 1, 2, 3].map((index) => (
					<Skeleton key={index} className="h-40 rounded-xl" />
				))}
			</div>
			<Skeleton className="h-72 w-full rounded-xl" />
		</div>
	);
}
