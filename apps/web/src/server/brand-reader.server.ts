/**
 * Who may read a brand's dashboard data: a signed-in member of the brand's
 * organization, or a client whose share cookie is still valid for that brand.
 *
 * Only the read-only server functions the client portal shows call this. Anything
 * that changes data keeps `requireBrandSession`, which a share cookie can never
 * satisfy. The two are different on purpose: adding a server function here is
 * the decision to let clients read what it returns.
 */
import { getAuthSession, requireBrandAccess } from "@/lib/auth/helpers";
import { readShareAccess } from "@/server/share-access.server";

export type BrandReader = { kind: "member"; userId: string } | { kind: "client"; clientId: string };

export async function requireBrandReader(brandId: string): Promise<BrandReader> {
	const session = await getAuthSession();
	let refusal: Error | null = null;

	if (session) {
		try {
			await requireBrandAccess(session.user.id, brandId);
			return { kind: "member", userId: session.user.id };
		} catch (error) {
			refusal = error instanceof Error ? error : new Error("Forbidden: No access to this brand");
		}
	}

	// Reads the database on every call, so a revoked or expired link stops here, mid-session.
	const access = await readShareAccess();
	if (access?.brandIds.includes(brandId)) return { kind: "client", clientId: access.clientId };

	throw refusal ?? new Error(access ? "Forbidden: No access to this brand" : "Unauthorized: Authentication required");
}
