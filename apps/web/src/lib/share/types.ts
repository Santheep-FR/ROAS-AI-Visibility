import type { ShareLinkStatus } from "./status";

/** What the Clients page may know about a client. There is no token or hash here, by construction. */
export interface ClientLinkSummary {
	id: string;
	name: string;
	brandIds: string[];
	status: ShareLinkStatus;
	createdAt: string;
	expiresAt: string | null;
	revokedAt: string | null;
	lastUsedAt: string | null;
}

export interface ClientsPageData {
	organization: { id: string; name: string };
	canManage: boolean;
	clients: ClientLinkSummary[];
	brands: { id: string; name: string }[];
}

/** The one place the secret leaves the server, and only to the administrator who just made or replaced the link. */
export interface IssuedClientLink {
	clientId: string;
	shareUrl: string;
	expiresAt: string | null;
}

export type ClientPortalBrand = { id: string; name: string; website: string };

/** `no-brands` is kept apart from `denied` only for the person who holds a working link with nothing left to show. */
export type ClientPortalData =
	| { status: "denied" }
	| { status: "no-brands"; clientName: string }
	| { status: "ready"; clientName: string; brands: ClientPortalBrand[] };