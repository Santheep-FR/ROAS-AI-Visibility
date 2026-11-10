import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { ClientPortalData } from "@/lib/share/types";
import { readShareAccess } from "@/server/share-access.server";

/**
 * What the portal shell needs to draw itself. Every answer other than "ready" is
 * the same to the caller, so a stale, revoked or never-valid link cannot be told apart.
 */
export async function loadClientPortal(): Promise<ClientPortalData> {
	const access = await readShareAccess();
	if (!access) return { status: "denied" };

	const assigned = await db
		.select({ id: brands.id, name: brands.name, website: brands.website })
		.from(brands)
		.where(and(inArray(brands.id, access.brandIds), eq(brands.organizationId, access.organizationId)))
		.orderBy(asc(brands.name));

	if (assigned.length === 0) return { status: "no-brands", clientName: access.clientName };
	return { status: "ready", clientName: access.clientName, brands: assigned };
}
