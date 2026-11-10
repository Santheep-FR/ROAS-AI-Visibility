import { Link } from "@tanstack/react-router";
import { PromptsDisplay } from "@/components/prompts-display";
import { useOptionalBrandParams } from "@/hooks/use-route-params";


export function VisibilityPage() {
	const params = useOptionalBrandParams();

	const infoContent = (
		<>
			Track how different LLMs respond to prompts related to your brand, products, and{" "}
			{params ? (
				<Link to="/app/org/$org/brand/$brand/settings/competitors" params={params} className="underline">
					competitors
				</Link>
			) : (
				"competitors"
			)}
			.
		</>
	);

	return (
		<PromptsDisplay
			pageTitle="Visibility"
			pageDescription="See how LLMs are evaluating prompts related to your brand."
			pageInfoContent={infoContent}
		/>
	);
}
