import {
	Combobox,
	ComboboxChip,
	ComboboxChips,
	ComboboxChipsInput,
	ComboboxContent,
	ComboboxEmpty,
	ComboboxItem,
	ComboboxList,
	ComboboxValue,
	useComboboxAnchor,
} from "@workspace/ui/components/combobox";
import { Label } from "@workspace/ui/components/label";

/** Only the organization's own brands are offered; the server checks the same thing again. */
export function BrandPicker({
	id,
	brands,
	selected,
	onSelected,
	error,
}: {
	id: string;
	brands: { id: string; name: string }[];
	selected: string[];
	onSelected: (brandIds: string[]) => void;
	error?: string;
}) {
	const anchor = useComboboxAnchor();
	const brandIds = brands.map((brand) => brand.id);
	const names = new Map(brands.map((brand) => [brand.id, brand.name]));
	const nameOf = (brandId: string) => names.get(brandId) ?? brandId;

	return (
		<div className="space-y-2">
			<Label htmlFor={id}>Brands</Label>
			{brands.length === 0 ? (
				<p className="text-sm text-muted-foreground">This organization has no brands to share yet.</p>
			) : (
				<Combobox
					multiple
					autoHighlight
					items={brandIds}
					value={selected}
					onValueChange={onSelected}
					itemToStringLabel={nameOf}
				>
					<ComboboxChips ref={anchor}>
						<ComboboxValue>
							{(ids: string[]) => (
								<>
									{ids.map((brandId) => (
										<ComboboxChip key={brandId}>{nameOf(brandId)}</ComboboxChip>
									))}
									<ComboboxChipsInput id={id} placeholder={ids.length === 0 ? "Search brands…" : undefined} />
								</>
							)}
						</ComboboxValue>
					</ComboboxChips>
					<ComboboxContent anchor={anchor}>
						<ComboboxEmpty>No brands found.</ComboboxEmpty>
						<ComboboxList>
							{(brandId: string) => (
								<ComboboxItem key={brandId} value={brandId}>
									{nameOf(brandId)}
								</ComboboxItem>
							)}
						</ComboboxList>
					</ComboboxContent>
				</Combobox>
			)}
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
		</div>
	);
}
