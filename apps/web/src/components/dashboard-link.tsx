import { Link, useParams } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { BRAND_ROUTE_ID } from "@/lib/route-subject";
import { keepPortalFilters } from "@/lib/share/portal-search";

export type DashboardPage = "visibility" | "share-of-voice" | "sentiment" | "responses";

const ADMIN_PAGES = {
	visibility: "/app/org/$org/brand/$brand/visibility",
	"share-of-voice": "/app/org/$org/brand/$brand/share-of-voice",
	sentiment: "/app/org/$org/brand/$brand/sentiment",
	responses: "/app/org/$org/brand/$brand/responses",
} as const;

const PORTAL_PAGES = {
	visibility: "/client/visibility",
	"share-of-voice": "/client/share-of-voice",
	sentiment: "/client/sentiment",
	responses: "/client/responses",
} as const;

/** A link to another dashboard page that lands in the same place for an administrator and for a client. */
export function DashboardPageLink({
	page,
	search,
	className,
	"aria-label": ariaLabel,
	children,
}: {
	page: DashboardPage;
	search?: (previous: Record<string, unknown>) => Record<string, unknown>;
	className?: string;
	"aria-label"?: string;
	children: ReactNode;
}) {
	const adminParams = useParams({ from: BRAND_ROUTE_ID, shouldThrow: false });

	if (!adminParams) {
		return (
			<Link
				to={PORTAL_PAGES[page]}
				search={((previous: Record<string, unknown>) =>
					keepPortalFilters(
						previous,
						typeof previous.brand === "string" ? previous.brand : "",
						search?.(previous),
					)) as never}
				className={className}
				aria-label={ariaLabel}
			>
				{children}
			</Link>
		);
	}

	return (
		<Link
			to={ADMIN_PAGES[page]}
			params={adminParams}
			search={search as never}
			className={className}
			aria-label={ariaLabel}
		>
			{children}
		</Link>
	);
}
