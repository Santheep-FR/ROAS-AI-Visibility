import { MARKETS } from "@workspace/lib/markets";
import { Label } from "@workspace/ui/components/label";
import { TagsInput } from "@workspace/ui/components/tags-input";
import { useMemo } from "react";
import { targetCountryOptions } from "@/lib/target-countries";

interface TargetCountriesFieldProps {
	value: string[];
	onValueChange: (next: string[]) => void;
	disabled?: boolean;
}

export function TargetCountriesField({ value, onValueChange, disabled }: TargetCountriesFieldProps) {
	const options = useMemo(() => targetCountryOptions(), []);
	const groups = useMemo(() => MARKETS.map((market) => ({ label: market.label, values: [...market.countries] })), []);

	return (
		<div className="space-y-2">
			<Label>Target Countries</Label>
			<TagsInput
				value={value}
				onValueChange={onValueChange}
				options={options}
				groups={groups}
				allowCustomValues={false}
				placeholder="Select regions or countries..."
				searchPlaceholder="Search regions or countries..."
				emptyText="No matching country."
				disabled={disabled}
			/>
			<p className="text-xs text-muted-foreground">
				Select a region, such as Europe, or individual countries. Leave empty to keep this brand on one unscoped run,
				the same as a brand with no countries saved.
			</p>
		</div>
	);
}
