import { Button } from "@workspace/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@workspace/ui/components/popover";
import { ChevronDown } from "lucide-react";
import type { MarketCoverageSummary } from "@/lib/market-coverage";
import { countryName } from "@/lib/target-countries";

export function MarketCoverageIndicator({ summary }: { summary: MarketCoverageSummary }) {
	return (
		<>
			<Popover>
				<PopoverTrigger
					render={
						<Button
							variant="outline"
							size="sm"
							type="button"
							className="h-8 shrink-0 cursor-pointer gap-1.5 font-normal"
						>
							<span
								className={`size-1.5 rounded-full ${summary.notice ? "bg-muted-foreground" : "bg-foreground"}`}
								aria-hidden
							/>
							<span className="whitespace-nowrap">{summary.indicator}</span>
							<ChevronDown className="size-3.5 text-muted-foreground" />
						</Button>
					}
				/>
				<PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] p-0">
					<MarketCoverageList summary={summary} />
				</PopoverContent>
			</Popover>
			{summary.notice ? (
				<p className="basis-full text-xs leading-snug text-muted-foreground">{summary.notice}</p>
			) : null}
		</>
	);
}

export function MarketCoverageList({ summary }: { summary: MarketCoverageSummary }) {
	return (
		<div>
			<div className="border-b px-3 py-2">
				<p className="text-sm font-medium">Country Coverage</p>
			</div>
			<ul className="max-h-64 overflow-y-auto py-1">
				{summary.countries.map((country) => (
					<li key={country.code} className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
						<span className="min-w-0 truncate">{countryName(country.code)}</span>
						<span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
							<span
								className={`size-1.5 rounded-full ${country.evaluated ? "bg-foreground" : "bg-border"}`}
								aria-hidden
							/>
							{country.evaluated ? "Evaluated" : "Pending"}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}
