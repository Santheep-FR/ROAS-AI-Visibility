import { IconWorld } from "@tabler/icons-react";

/*import { IconScale, IconWorld } from "@tabler/icons-react";
import { useRouteContext } from "@tanstack/react-router";
import { isElmoHosted, LEGAL_DOCUMENTS, legalUrl, showsLegalLinks } from "@workspace/config/legal";
import type { ClientConfig } from "@workspace/config/types";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { openCookiePreferences } from "@workspace/ui/lib/cookie-consent";*/

export function NavAppInfo() {
	/*const context = useRouteContext({ strict: false }) as { clientConfig?: ClientConfig };
	const mode = context.clientConfig?.mode;

	if (!showsLegalLinks(mode)) return null;*/

	const linkClass =
		"text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md transition-colors";

	return (
		<div className="mx-2 mt-1 flex items-center gap-1 border-t border-sidebar-border/60 px-1 pt-2">
			<a
				href="https://roas.in/"
				target="_blank"
				rel="noopener noreferrer"
				className={linkClass}
				aria-label="ROAS Digital website"
				title="ROAS Digital website"
			>
				<IconWorld className="size-4" />
			</a>
			{/*<DropdownMenu>
				<DropdownMenuTrigger className={linkClass} aria-label="Legal" title="Legal">
					<IconScale className="size-4" />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" side="top" className="w-48">
					{LEGAL_DOCUMENTS.map((document) => (
						<DropdownMenuItem
							key={document.slug}
							render={<a href={legalUrl(document.slug)} target="_blank" rel="noreferrer" />}
						>
							{document.title}
						</DropdownMenuItem>
					))}
					 Only Elmo-hosted deployments gate anything on consent, so only they have a choice to revisit. 
					{isElmoHosted(mode) && (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuItem onClick={openCookiePreferences}>Cookie preferences</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>*/}
		</div>
	);
}
