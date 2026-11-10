import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { expirySchema } from "@/lib/share/expiry";

export type { ClientLinkSummary, ClientsPageData, IssuedClientLink } from "@/lib/share/types";

/**
 * Handlers import the implementation on demand, so the client bundle never loads
 * the database or the session helpers. Every one of them is administrator-only
 * and takes its authority from the signed-in session, not from the request.
 */

const organizationId = z.string().min(1);
const clientId = z.uuid();
const brandIds = z.array(z.string().min(1)).max(500);

export const listClientLinksFn = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId }))
	.handler(async ({ data }) => {
		const { loadClientsPage } = await import("@/server/clients.server");
		return loadClientsPage(data.organizationId);
	});

export const createClientLinkFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId, name: z.string().max(500), brandIds, expiry: expirySchema.optional() }))
	.handler(async ({ data }) => {
		const { createClientLink } = await import("@/server/clients.server");
		return createClientLink(data);
	});

export const regenerateClientLinkFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId, clientId, expiry: expirySchema.optional() }))
	.handler(async ({ data }) => {
		const { regenerateClientLink } = await import("@/server/clients.server");
		return regenerateClientLink(data);
	});

export const revokeClientLinkFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId, clientId }))
	.handler(async ({ data }) => {
		const { revokeClientLink } = await import("@/server/clients.server");
		return revokeClientLink(data);
	});

export const updateClientLinkExpiryFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId, clientId, expiry: expirySchema }))
	.handler(async ({ data }) => {
		const { updateClientLinkExpiry } = await import("@/server/clients.server");
		return updateClientLinkExpiry(data);
	});

export const setClientBrandsFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId, clientId, brandIds }))
	.handler(async ({ data }) => {
		const { setClientBrands } = await import("@/server/clients.server");
		return setClientBrands(data);
	});
