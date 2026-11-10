import { useNavigate } from "@tanstack/react-router";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { switchPortalBrand } from "@/lib/share/portal-search";
import type { ClientPortalBrand } from "@/lib/share/types";

/**
 * Lists only the brands the link grants. The choice rides in the URL for
 * convenience, but it is only ever a request: every data call is checked against
 * the link again on the server.
 */
export function BrandSelector({ brands, brandId }: { brands: ClientPortalBrand[]; brandId: string }) {
	const navigate = useNavigate();
	const items = Object.fromEntries(brands.map((brand) => [brand.id, brand.name]));

	if (brands.length < 2) {
		return <span className="truncate text-sm font-medium">{items[brandId]}</span>;
	}

	return (
		<Select
			items={items}
			value={brandId}
			onValueChange={(next) => {
				if (next && next !== brandId) navigate({ to: ".", search: switchPortalBrand(next) });
			}}
		>
			<SelectTrigger aria-label="Brand" className="h-9 w-48 max-w-full sm:w-56">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{brands.map((brand) => (
					<SelectItem key={brand.id} value={brand.id}>
						{brand.name}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
