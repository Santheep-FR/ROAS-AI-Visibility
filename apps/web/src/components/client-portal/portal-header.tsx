import { Separator } from "@workspace/ui/components/separator";
import { SidebarTrigger } from "@workspace/ui/components/sidebar";
import { BrandSelector } from "@/components/client-portal/brand-selector";
import type { ClientPortalBrand } from "@/lib/share/types";

export function ClientHeader({
	clientName,
	brands,
	brandId,
}: {
	clientName: string;
	brands: ClientPortalBrand[];
	brandId: string;
}) {
	return (
		<header className="bg-background sticky top-0 z-10 flex h-16 shrink-0 items-center gap-2 border-b">
			<div className="flex w-full min-w-0 items-center gap-2 px-4 lg:px-6">
				<SidebarTrigger className="-ml-1 cursor-pointer" />
				<Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-4" />
				<BrandSelector brands={brands} brandId={brandId} />
				<span className="ml-auto hidden truncate text-sm text-muted-foreground sm:block">{clientName}</span>
			</div>
		</header>
	);
}
