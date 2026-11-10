import type { WriteDenialCode } from "@workspace/lib/entitlements";

interface OrganizationBrand {
	id: string;
	slug: string | null;
	name: string;
	website: string;
	onboarded: boolean;
}

export type BrandCreation =
	| { kind: "allowed" }
	| { kind: "denied"; code: WriteDenialCode; message: string }
	| { kind: "not-offered" };

export interface OrganizationSummary {
	id: string;
	slug: string;
	name: string;
	brands: OrganizationBrand[];
	brandCreation: BrandCreation;
	/** Whether the viewer administers this organization. Decides what is offered; the server functions decide what is allowed. */
	isOrgAdmin: boolean;
}

export interface OrganizationsView {
	signedIn: boolean;
	organizations: OrganizationSummary[];
}
