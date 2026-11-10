import { Link, useParams } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { SentimentSearch } from "@/hooks/use-sentiment-search";
import type { PromptDetailTab } from "@/lib/prompt-detail-tabs";
import { BRAND_ROUTE_ID } from "@/lib/route-subject";

export type PromptDetailSearch = { tab: PromptDetailTab } & SentimentSearch;

export function BrandPromptLink({
	promptId,
	search,
	className,
	children,
}: {
	promptId: string;
	search?: PromptDetailSearch;
	className?: string;
	children: ReactNode;
}) {
	const params = useParams({ from: BRAND_ROUTE_ID, shouldThrow: false });

	// The prompt page belongs to the administrator's dashboard; a client reads the prompt as text.
	if (!params) return <span className={className?.replace(/\S*hover:\S*/g, "").trim()}>{children}</span>;

	return (
		<Link
			to="/app/org/$org/brand/$brand/prompts/$promptId"
			params={{ ...params, promptId }}
			search={search}
			className={className}
		>
			{children}
		</Link>
	);
}
