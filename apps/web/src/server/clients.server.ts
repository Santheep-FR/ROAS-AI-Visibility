/**
 * Administrator operations on client share links. Each one proves the caller is
 * a signed-in administrator of the organization it names before anything else,
 * and then acts only inside that organization.
 *
 * The proof is the Better Auth session alone. A share cookie is never read here,
 * so holding a client link, however valid, authorizes none of this.
 */
import { getRequest } from "@tanstack/react-start/server";
import { isOrgAdminRole } from "@workspace/config/roles";
import { getDeployment } from "@workspace/deployment";
import { requireAuthSession, requireOrganization } from "@/lib/auth/helpers";
import type { ExpiryOption } from "@/lib/share/expiry";
import type { ClientLink } from "@/lib/share/service";
import type { ClientLinkSummary, ClientsPageData, IssuedClientLink } from "@/lib/share/types";
import { buildShareUrl } from "@/lib/share/url";
import { shareService } from "@/server/share-service.server";

async function requireClientAdmin(organizationId: string): Promise<string> {
	const session = await requireAuthSession();
	const org = await requireOrganization(session.user.id, organizationId);
	if (!isOrgAdminRole(org.role)) throw new Error("Only organization admins can manage client links");
	if (getDeployment().features.readOnly) throw new Error("Client links cannot be changed in this deployment");
	return org.id;
}

/** The address a client opens: the configured app URL, as sign-in uses, else the one this request came in on. */
function shareBaseUrl(): string {
	return process.env.APP_URL || process.env.VITE_APP_URL || new URL(getRequest().url).origin;
}

const iso = (date: Date | null) => (date ? date.toISOString() : null);

function toSummary(link: ClientLink): ClientLinkSummary {
	return {
		id: link.id,
		name: link.name,
		brandIds: link.brandIds,
		status: link.status,
		createdAt: link.createdAt.toISOString(),
		expiresAt: iso(link.expiresAt),
		revokedAt: iso(link.revokedAt),
		lastUsedAt: iso(link.lastUsedAt),
	};
}

function toIssued(link: { clientId: string; token: string; expiresAt: Date | null }): IssuedClientLink {
	return {
		clientId: link.clientId,
		shareUrl: buildShareUrl(shareBaseUrl(), link.token),
		expiresAt: iso(link.expiresAt),
	};
}

/**
 * For the page. A member who is not an administrator learns only that they may
 * not manage clients: no client names, no brands.
 */
export async function loadClientsPage(organizationId: string): Promise<ClientsPageData> {
	const session = await requireAuthSession();
	const org = await requireOrganization(session.user.id, organizationId);
	const organization = { id: org.id, name: org.name };
	if (!isOrgAdminRole(org.role)) return { organization, canManage: false, clients: [], brands: [] };

	const [links, brands] = await Promise.all([shareService.listLinks(org.id), shareService.listShareableBrands(org.id)]);
	return { organization, canManage: true, clients: links.map(toSummary), brands };
}

export async function createClientLink(input: {
	organizationId: string;
	name: string;
	brandIds: string[];
	expiry?: ExpiryOption;
}): Promise<IssuedClientLink> {
	const organizationId = await requireClientAdmin(input.organizationId);
	return toIssued(await shareService.createLink({ ...input, organizationId }));
}

export async function regenerateClientLink(input: {
	organizationId: string;
	clientId: string;
	expiry?: ExpiryOption;
}): Promise<IssuedClientLink> {
	const organizationId = await requireClientAdmin(input.organizationId);
	return toIssued(await shareService.regenerateLink({ ...input, organizationId }));
}

export async function revokeClientLink(input: {
	organizationId: string;
	clientId: string;
}): Promise<{ revoked: true }> {
	const organizationId = await requireClientAdmin(input.organizationId);
	await shareService.revokeLink({ ...input, organizationId });
	return { revoked: true };
}

export async function updateClientLinkExpiry(input: {
	organizationId: string;
	clientId: string;
	expiry: ExpiryOption;
}): Promise<{ expiresAt: string | null }> {
	const organizationId = await requireClientAdmin(input.organizationId);
	const { expiresAt } = await shareService.updateExpiry({ ...input, organizationId });
	return { expiresAt: iso(expiresAt) };
}

export async function setClientBrands(input: {
	organizationId: string;
	clientId: string;
	brandIds: string[];
}): Promise<{ updated: true }> {
	const organizationId = await requireClientAdmin(input.organizationId);
	await shareService.setBrands({ ...input, organizationId });
	return { updated: true };
}
